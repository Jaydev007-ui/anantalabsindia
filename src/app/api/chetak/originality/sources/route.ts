import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/chetakAuth";
import { extractDocxPreservedStructure } from "@/lib/chetakDocxPreserver";
import { embedTextsWithGemini } from "@/lib/originality/layer3Semantic";
import { originalityStore } from "@/lib/originality/pgVectorStore";
import {
  fetchPermittedUrlSource,
  searchOpenAcademicRepositories,
} from "@/lib/originality/sourceIngestion";
import { extractPdfTextPureNode } from "@/lib/chetakPdfExtractor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_SOURCE_TEXT_CHARS = 150_000;

export async function GET(req: NextRequest) {
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const [documents, backend, auditLogs] = await Promise.all([
      originalityStore.listUserDocuments(authUser.id),
      originalityStore.backendName(),
      originalityStore.getAuditLogsForUser(authUser.id, 30),
    ]);
    return NextResponse.json({ documents, backend, auditLogs });
  } catch (err) {
    console.error("[originality-sources-get]", err);
    return NextResponse.json({ error: "Failed to load source collection." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  try {
    const cType = (req.headers.get("content-type") || "").toLowerCase();

    // Multipart upload (.docx / .pdf / .txt / .md)
    if (cType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!file || !(file instanceof File)) {
        return NextResponse.json({ error: "File is required." }, { status: 400 });
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        return NextResponse.json({ error: "File exceeds 20 MB limit." }, { status: 413 });
      }
      const lower = file.name.toLowerCase();
      const buf = Buffer.from(await file.arrayBuffer());
      let extractedText = "";
      let sourceType: "docx" | "pdf" | "user_text" = "user_text";

      if (lower.endsWith(".docx")) {
        sourceType = "docx";
        extractedText = extractDocxPreservedStructure(buf).text;
      } else if (lower.endsWith(".pdf")) {
        sourceType = "pdf";
        extractedText = extractPdfTextPureNode(buf).text;
      } else {
        extractedText = buf.toString("utf8");
      }

      if (!extractedText.trim()) {
        return NextResponse.json({ error: "No readable text could be extracted." }, { status: 400 });
      }

      const title = String(form.get("title") || file.name).trim().slice(0, 240);
      const author = String(form.get("author") || "").trim() || undefined;
      const doi = String(form.get("doi") || "").trim() || undefined;
      const yearRaw = Number(form.get("year"));
      const year = Number.isInteger(yearRaw) && yearRaw >= 1800 && yearRaw <= 2100 ? yearRaw : undefined;

      const saved = await originalityStore.ingestDocument({
        userId: authUser.id,
        title,
        text: extractedText.slice(0, MAX_SOURCE_TEXT_CHARS),
        author,
        doi,
        year,
        sourceType,
        embedChunks: async (chunks) => (await embedTextsWithGemini(chunks, { maxTexts: 120 })).vectors,
      });

      return NextResponse.json(saved, { status: saved.deduplicated ? 200 : 201 });
    }

    const body = (await req.json()) as {
      action?: "ingest_text" | "ingest_url" | "search_repositories";
      title?: string;
      text?: string;
      author?: string;
      year?: number;
      doi?: string;
      url?: string;
      query?: string;
      maxResults?: number;
    };

    if (body.action === "search_repositories") {
      if (!body.query?.trim()) {
        return NextResponse.json({ error: "Search query is required." }, { status: 400 });
      }
      const results = await searchOpenAcademicRepositories(body.query, body.maxResults ?? 6);
      await originalityStore.recordAuditEvent({
        userId: authUser.id,
        eventType: "repository_search",
        metadata: { query: body.query.slice(0, 120), resultCount: results.length },
      });
      return NextResponse.json({ sources: results });
    }

    if (body.action === "ingest_url") {
      if (!body.url?.trim()) {
        return NextResponse.json({ error: "URL is required." }, { status: 400 });
      }
      const fetched = await fetchPermittedUrlSource(body.url, MAX_SOURCE_TEXT_CHARS);
      if (!fetched.source) {
        return NextResponse.json({ error: fetched.error || "Unable to fetch URL." }, { status: 400 });
      }
      const saved = await originalityStore.ingestDocument({
        userId: authUser.id,
        title: body.title?.trim() || fetched.source.title,
        text: fetched.source.text,
        author: body.author?.trim() || undefined,
        year: body.year,
        doi: body.doi?.trim() || undefined,
        url: fetched.source.url,
        sourceType: "web_url",
        retrievedAt: fetched.source.retrievedAt,
        embedChunks: async (chunks) => (await embedTextsWithGemini(chunks, { maxTexts: 120 })).vectors,
      });
      return NextResponse.json(saved, { status: saved.deduplicated ? 200 : 201 });
    }

    // Default: ingest plain text
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title || !text) {
      return NextResponse.json({ error: "Both title and text are required." }, { status: 400 });
    }
    if (text.length > MAX_SOURCE_TEXT_CHARS) {
      return NextResponse.json(
        { error: `Source text exceeds ${MAX_SOURCE_TEXT_CHARS.toLocaleString()} characters.` },
        { status: 400 }
      );
    }

    const saved = await originalityStore.ingestDocument({
      userId: authUser.id,
      title,
      text,
      author: body.author?.trim() || undefined,
      year: body.year,
      doi: body.doi?.trim() || undefined,
      url: body.url?.trim() || undefined,
      sourceType: "user_text",
      embedChunks: async (chunks) => (await embedTextsWithGemini(chunks, { maxTexts: 120 })).vectors,
    });

    return NextResponse.json(saved, { status: saved.deduplicated ? 200 : 201 });
  } catch (err) {
    console.error("[originality-sources-post]", err);
    return NextResponse.json({ error: "Source ingestion failed." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const id = req.nextUrl.searchParams.get("id")?.trim() || "";
  if (!id) {
    return NextResponse.json({ error: "Document id is required." }, { status: 400 });
  }
  try {
    const deleted = await originalityStore.deleteUserDocument(authUser.id, id);
    if (!deleted) {
      return NextResponse.json({ error: "Document not found." }, { status: 404 });
    }
    return NextResponse.json({ deleted: true, id });
  } catch (err) {
    console.error("[originality-sources-delete]", err);
    return NextResponse.json({ error: "Document deletion failed." }, { status: 500 });
  }
}
