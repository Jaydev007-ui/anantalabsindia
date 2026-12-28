import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/chetakAuth";
import { runOriginalityAnalysis } from "@/lib/originality/engine";
import { embedTextsWithGemini } from "@/lib/originality/layer3Semantic";
import { originalityStore } from "@/lib/originality/pgVectorStore";
import { searchOpenAcademicRepositories } from "@/lib/originality/sourceIngestion";
import type { SourceDocument } from "@/lib/originality/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;
const rateMap = new Map<string, number[]>();

function checkRate(userId: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const list = (rateMap.get(userId) || []).filter((ts) => ts > cutoff);
  if (list.length >= RATE_LIMIT_MAX) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil(((list[0] ?? now) + RATE_LIMIT_WINDOW_MS - now) / 1000)),
    };
  }
  list.push(now);
  rateMap.set(userId, list);
  return { allowed: true, retryAfterSec: 0 };
}

export async function POST(req: NextRequest) {
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const rl = checkRate(authUser.id);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many originality checks. Please wait a few seconds." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  try {
    const body = (await req.json()) as {
      title?: string;
      content?: string;
      sources?: Record<string, string>;
      includeUserCollection?: boolean;
      searchOpenRepos?: boolean;
      originalBeforeRewrite?: string;
      excludeBibliography?: boolean;
      excludeQuotes?: boolean;
    };

    const content = typeof body.content === "string" ? body.content : "";
    if (!content.trim()) {
      return NextResponse.json({ error: "Document content is required." }, { status: 400 });
    }
    if (content.length > 250_000) {
      return NextResponse.json({ error: "Document exceeds 250,000 character limit." }, { status: 400 });
    }

    const warnings: string[] = [];
    const sourceDocs: SourceDocument[] = [];
    const now = new Date().toISOString();

    // 1. User-supplied inline sources
    if (body.sources && typeof body.sources === "object" && !Array.isArray(body.sources)) {
      let count = 0;
      for (const [name, raw] of Object.entries(body.sources)) {
        if (count >= 25) {
          warnings.push("Only the first 25 inline sources were checked.");
          break;
        }
        const trimmed = typeof raw === "string" ? raw.trim() : "";
        if (!name.trim() || !trimmed) continue;
        if (trimmed.length > 60_000) {
          warnings.push(`Source "${name}" truncated from ${trimmed.length.toLocaleString()} to 60,000 characters.`);
        }
        sourceDocs.push({
          id: `inline_${count + 1}`,
          title: name.trim().slice(0, 120),
          sourceType: "user_text",
          retrievedAt: now,
          text: trimmed.slice(0, 60_000),
        });
        count += 1;
      }
    }

    // 2. Layer 4 user-isolated collection (PostgreSQL/pgvector or encrypted local fallback)
    let usedLayer4Index = false;
    if (body.includeUserCollection) {
      const userDocs = await originalityStore.getUserSourceDocuments(authUser.id, 25);
      if (userDocs.length > 0) {
        usedLayer4Index = true;
        sourceDocs.push(...userDocs);
      }
    }

    // 3. Optional open academic repository lookup (Crossref, OpenAlex, arXiv)
    if (body.searchOpenRepos) {
      const querySeed = (body.title && body.title !== "Manuscript" ? body.title : content.slice(0, 160)).trim();
      const repoDocs = await searchOpenAcademicRepositories(querySeed, 6);
      sourceDocs.push(...repoDocs);
    }

    const report = await runOriginalityAnalysis({
      title: body.title || "Manuscript",
      documentText: content,
      sources: sourceDocs,
      originalBeforeRewrite: body.originalBeforeRewrite,
      usedLayer4Index,
      extraWarnings: warnings,
      config: {
        excludeBibliography: body.excludeBibliography ?? true,
        excludeQuotes: body.excludeQuotes ?? true,
        embedder: async (texts) => {
          const emb = await embedTextsWithGemini(texts, { maxTexts: 360 });
          if (emb.truncated) {
            warnings.push("Combined sentence count exceeded 360; semantic check used offline concept vectors.");
          }
          return emb.vectors;
        },
      },
    });

    await originalityStore.recordAuditEvent({
      userId: authUser.id,
      eventType: "originality_check",
      resourceId: report.reportId,
      metadata: {
        sourcesChecked: sourceDocs.length,
        overallSimilarityPct: report.scores.overallSimilarityPct,
        usedLayer4Index,
        semanticMode: report.semanticMode,
      },
    });

    return NextResponse.json({ originalityReport: report });
  } catch (err) {
    console.error("[originality-check]", err);
    return NextResponse.json({ error: "Originality analysis failed. Please try again." }, { status: 500 });
  }
}
