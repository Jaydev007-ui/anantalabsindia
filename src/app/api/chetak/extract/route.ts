import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { getAuthenticatedUser } from "@/lib/chetakAuth";
import { extractDocxPreservedStructure } from "@/lib/chetakDocxPreserver";
import {
  countMarkdownTables,
  detectPdfPageCount,
  extractPdfImagesPureNode,
  extractPdfTextPureNode,
  injectPdfImagesIntoMarkdown,
} from "@/lib/chetakPdfExtractor";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

const CHETAK_API_URL = (process.env.CHETAK_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const CHETAK_API_KEY = process.env.ANANTA_API_KEY || "";

// Support full 100-page manuscripts & theses (~750,000 chars with tables & equations)
const MAX_EXTRACTED_CHARS = 750_000;
const MAX_EXTRACT_PAGES = 100;
const PDF_PAGE_CHUNK_SIZE = 12;
const MAX_SINGLE_IMAGE_BYTES = 1_800_000;
const MAX_GEMINI_FILES_PDF_BYTES = 50 * 1024 * 1024;
const GEMINI_PDF_MODELS = [
  "gemini-2.5-flash",
  "gemini-3-flash-preview",
  "gemini-2.0-flash",
  "gemini-3.1-flash-lite",
];

function getGeminiApiKey(): string {
  return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
}

function getSealKey(apiKey: string): Buffer {
  const secret = (process.env.CHETAK_AUTH_SECRET || apiKey || "chetak-seal").trim();
  return crypto.createHash("sha256").update(secret).digest();
}

function sealGeminiUploadUrl(uploadUrl: string, apiKey: string): string {
  const key = getSealKey(apiKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(uploadUrl, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64url");
}

function unsealGeminiUploadUrl(token: string, apiKey: string): string | null {
  try {
    const raw = Buffer.from(token, "base64url");
    if (raw.length < 29) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const enc = raw.subarray(28);
    const key = getSealKey(apiKey);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
    if (!plain.startsWith("https://generativelanguage.googleapis.com/")) return null;
    return plain;
  } catch {
    return null;
  }
}

async function pollGeminiFileActive(remoteName: string, apiKey: string): Promise<boolean> {
  let state = "PROCESSING";
  const pollStart = Date.now();
  while (state === "PROCESSING" && Date.now() - pollStart < 15000) {
    await new Promise((r) => setTimeout(r, 1500));
    try {
      const pollRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/${remoteName}?key=${apiKey}`,
        { method: "GET" }
      );
      if (!pollRes.ok) return true;
      const pollData = (await pollRes.json()) as { state?: string };
      state = String(pollData?.state || "").toUpperCase();
      if (state === "FAILED") return false;
      if (state === "ACTIVE") return true;
    } catch {
      return true;
    }
  }
  return state !== "FAILED";
}

/**
 * Resumable upload of a PDF (up to 50 MB / 100+ pages) to the Gemini Files API,
 * polling briefly until processing finishes (`state === "ACTIVE"`).
 */
async function uploadPdfToGeminiFiles(
  buf: Buffer,
  fileName: string,
  apiKey: string
): Promise<{ fileUri: string; fileName: string } | null> {
  if (!apiKey || buf.length === 0 || buf.length > MAX_GEMINI_FILES_PDF_BYTES) return null;

  try {
    // Step 1: Initiate resumable upload session
    const initController = new AbortController();
    const initTimer = setTimeout(() => initController.abort(), 20000);
    const initRes = await fetch(
      `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${apiKey}`,
      {
        method: "POST",
        signal: initController.signal,
        headers: {
          "X-Goog-Upload-Protocol": "resumable",
          "X-Goog-Upload-Command": "start",
          "X-Goog-Upload-Header-Content-Length": String(buf.length),
          "X-Goog-Upload-Header-Content-Type": "application/pdf",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          file: {
            display_name: fileName.slice(0, 120),
          },
        }),
      }
    );
    clearTimeout(initTimer);
    if (!initRes.ok) return null;

    const uploadUrl =
      initRes.headers.get("x-goog-upload-url") || initRes.headers.get("X-Goog-Upload-URL");
    if (!uploadUrl) return null;

    // Step 2: Upload raw PDF bytes and finalize
    const uploadController = new AbortController();
    const uploadTimer = setTimeout(() => uploadController.abort(), 60000);
    const uploadRes = await fetch(uploadUrl, {
      method: "POST",
      signal: uploadController.signal,
      headers: {
        "Content-Length": String(buf.length),
        "X-Goog-Upload-Offset": "0",
        "X-Goog-Upload-Command": "upload, finalize",
      },
      body: new Uint8Array(buf),
    });
    clearTimeout(uploadTimer);
    if (!uploadRes.ok) return null;

    const uploadData = (await uploadRes.json()) as {
      file?: { uri?: string; name?: string; state?: string };
    };
    const fileUri = String(uploadData?.file?.uri || "").trim();
    const remoteName = String(uploadData?.file?.name || "").trim();
    let state = String(uploadData?.file?.state || "ACTIVE").toUpperCase();
    if (!fileUri || !remoteName) return null;

    // Step 3: Poll briefly if Gemini is still processing the PDF (up to ~12s)
    const pollStart = Date.now();
    while (state === "PROCESSING" && Date.now() - pollStart < 12000) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        const pollRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/${remoteName}?key=${apiKey}`,
          { method: "GET" }
        );
        if (!pollRes.ok) break;
        const pollData = (await pollRes.json()) as { state?: string };
        state = String(pollData?.state || "").toUpperCase();
        if (state === "FAILED") return null;
      } catch {
        break;
      }
    }

    if (state === "FAILED") return null;
    return { fileUri, fileName: remoteName };
  } catch {
    return null;
  }
}

/**
 * Extracts a strict page range (`pageStart`..`pageEnd`) verbatim from an uploaded Gemini File URI.
 */
async function extractPdfPageRangeWithGeminiFile(
  fileUri: string,
  docName: string,
  pageStart: number,
  pageEnd: number,
  totalPages: number,
  apiKey: string
): Promise<string | null> {
  if (!apiKey || !fileUri) return null;

  const isFirstRange = pageStart === 1;
  const promptText = `You are extracting ONLY **pages ${pageStart} through ${pageEnd} (inclusive)** of the ${totalPages}-page PDF research paper "${docName}".
STRICT RULES:
1. Extract ONLY content appearing on physical PDF pages ${pageStart}–${pageEnd}. Do NOT repeat pages before ${pageStart} and do NOT include pages after ${pageEnd}.
2. Transcribe faithfully and completely with ZERO summarizing, paraphrasing, or omitting of ANY paragraph, bullet, table cell, equation, citation, or reference entry on those pages.
3. ${isFirstRange ? "Preserve exact title, authors, affiliations, abstract, keywords, and all section/subsection headings using Markdown (#, ##, ###)." : "Preserve all section/subsection headings using Markdown (#, ##, ###) exactly as numbered in the PDF — do NOT add a new title or abstract."}
4. Preserve ALL tables 100% verbatim as clean GFM Markdown tables (every column, header, row, number, and SI unit intact).
5. Preserve ALL display equations in $$...$$ (with equation numbers if present) and inline math in $...$.
6. At the exact location of every figure, graph, schematic, or diagram on pages ${pageStart}–${pageEnd}, output its marker line verbatim as **[Figure N — Exact Caption]** using the paper's actual figure number.
7. Preserve ALL inline citations ([1], [2–5], (Author et al., 2024)) and every References/Bibliography entry verbatim.
Output ONLY the extracted Markdown for pages ${pageStart}–${pageEnd}.`;

  for (const model of GEMINI_PDF_MODELS) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 65000);
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  {
                    file_data: {
                      mime_type: "application/pdf",
                      file_uri: fileUri,
                    },
                  },
                  {
                    text: promptText,
                  },
                ],
              },
            ],
            generationConfig: {
              maxOutputTokens: 32768,
              temperature: 0.0,
              thinkingConfig: { thinkingBudget: 0 },
            },
          }),
        }
      );
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts;
      if (Array.isArray(parts)) {
        const text = parts
          .filter((p: { thought?: boolean; text?: string }) => !p?.thought && typeof p?.text === "string")
          .map((p: { text: string }) => p.text)
          .join("\n")
          .trim();
        if (text.length > 0) return text;
      }
    } catch {
      continue;
    }
  }
  return null;
}

async function deleteGeminiFile(remoteName: string, apiKey: string): Promise<void> {
  if (!remoteName || !apiKey || !remoteName.startsWith("files/")) return;
  try {
    await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${remoteName}?key=${apiKey}`,
      { method: "DELETE" }
    );
  } catch {
    // best-effort cleanup
  }
}

/**
 * Native multimodal inline PDF reader using Gemini (for smaller PDFs <= 12 pages / <= 20 MB).
 */
async function extractPdfWithGemini(buf: Buffer, fileName: string): Promise<string | null> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;
  if (buf.length > 20 * 1024 * 1024) return null;

  const base64Pdf = buf.toString("base64");

  for (const model of GEMINI_PDF_MODELS) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 52000);
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  {
                    inline_data: {
                      mime_type: "application/pdf",
                      data: base64Pdf,
                    },
                  },
                  {
                    text: `Extract the COMPLETE text and exact structure of this PDF research paper ("${fileName}") faithfully from page 1 to the final page without summarizing, paraphrasing, or omitting ANY section, paragraph, table cell, equation, or reference.
STRICT RULES:
1. Preserve exact title, authors, affiliations, abstract, keywords, and every section/subsection heading using Markdown (#, ##, ###).
2. Preserve ALL tables 100% verbatim as clean GFM Markdown tables (every column, header, row, number, and SI unit intact).
3. Preserve ALL display equations in $$...$$ (with equation numbers if present) and inline math in $...$.
4. At the exact location of every figure, graph, schematic, or diagram, output its marker line verbatim as **[Figure N — Exact Caption]** (matching sequential figure numbers 1, 2, 3...).
5. Preserve ALL inline citations ([1], [2–5], (Author et al., 2024)) and the entire References/Bibliography section verbatim.
Output ONLY the extracted Markdown document.`,
                  },
                ],
              },
            ],
            generationConfig: {
              maxOutputTokens: 32768,
              temperature: 0.0,
              thinkingConfig: { thinkingBudget: 0 },
            },
          }),
        }
      );
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts;
      if (Array.isArray(parts)) {
        const text = parts
          .filter((p: { thought?: boolean; text?: string }) => !p?.thought && typeof p?.text === "string")
          .map((p: { text: string }) => p.text)
          .join("\n")
          .trim();
        if (text.length > 30) return text;
      }
    } catch {
      continue;
    }
  }
  return null;
}

const MAX_UPLOAD_IMAGE_BYTES = 10 * 1024 * 1024;

function imageMimeFromUpload(fileName: string, declaredType: string): string | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".heic")) return "image/heic";
  if (lower.endsWith(".heif")) return "image/heif";
  if (/^image\/(png|jpeg|webp|gif|heic|heif)$/i.test(declaredType)) return declaredType.toLowerCase();
  return null;
}

const IMAGE_ANALYSIS_PROMPT = (fileName: string) =>
  `You are reading an image uploaded by a researcher ("${fileName}"). Produce a faithful, complete textual representation of it:\n1. **Transcribed Text:** every piece of visible text exactly as written (handwritten or printed).\n2. **Equations:** all mathematical expressions in clean LaTeX ($...$ / $$...$$).\n3. **Tables / Data:** any tables or data points as Markdown tables with exact numbers and units.\n4. **Figure Description:** if it is a graph, chart, diagram, schematic, photo, or screenshot, describe it precisely (type, axes, labels, units, legends, trends, key values, components and connections).\nNever invent values that are not visible. Output ONLY this structured content.`;

/**
 * Primary image reader: NVIDIA NIM vision-language model (Nemotron VL) via the
 * OpenAI-compatible chat completions endpoint with an inline base64 data URI.
 */
async function extractImageWithNvidia(buf: Buffer, mime: string, fileName: string): Promise<string | null> {
  const apiKey = (process.env.NVIDIA_API_KEY || "").trim();
  if (!apiKey) return null;

  const dataUri = `data:${mime};base64,${buf.toString("base64")}`;
  const models = ["nvidia/nemotron-3.5-super-vl-120b-a12b", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"];
  const attempts = models.flatMap((m) => [m, m]); // one retry per model for transient 429/5xx
  for (let i = 0; i < attempts.length; i++) {
    const model = attempts[i];
    if (i > 0) await new Promise((r) => setTimeout(r, 1200));
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 50000);
      const res = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: IMAGE_ANALYSIS_PROMPT(fileName) },
                { type: "image_url", image_url: { url: dataUri } },
              ],
            },
          ],
          max_tokens: 8192,
          temperature: 0.0,
          stream: false,
          chat_template_kwargs: { enable_thinking: false },
        }),
      });
      clearTimeout(timer);
      if (!res.ok) {
        const transient = res.status === 429 || res.status >= 500;
        if (!transient && attempts[i + 1] === model) i++; // don't retry permanent errors
        continue;
      }
      const data = await res.json();
      const text = String(data?.choices?.[0]?.message?.content || "")
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .trim();
      if (text.length > 10) return text;
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Fallback image reader using Gemini vision (only if GEMINI_API_KEY / GOOGLE_API_KEY is configured).
 */
async function extractImageWithGemini(buf: Buffer, mime: string, fileName: string): Promise<string | null> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (!apiKey) return null;

  const models = ["gemini-3-flash-preview", "gemini-3.1-flash-lite"];
  for (const model of models) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45000);
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  { inline_data: { mime_type: mime, data: buf.toString("base64") } },
                  {
                    text: IMAGE_ANALYSIS_PROMPT(fileName),
                  },
                ],
              },
            ],
            generationConfig: {
              maxOutputTokens: 8192,
              temperature: 0.0,
              thinkingConfig: { thinkingBudget: 0 },
            },
          }),
        }
      );
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts;
      if (Array.isArray(parts)) {
        const text = parts
          .filter((p: { thought?: boolean; text?: string }) => !p?.thought && typeof p?.text === "string")
          .map((p: { text: string }) => p.text)
          .join("\n")
          .trim();
        if (text.length > 10) return text;
      }
    } catch {
      continue;
    }
  }
  return null;
}

export async function POST(req: NextRequest) {
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json(
      {
        code: "AUTH_REQUIRED",
        error: "Please sign in to your Chetak account to upload and analyze files.",
        requiresAuth: true,
      },
      { status: 401 }
    );
  }
  try {
    const contentType = req.headers.get("content-type") || "";

    // Mode 1: JSON actions (`pdf_chunk` & `pdf_upload_start`)
    if (contentType.includes("application/json")) {
      const body = await req.json();

      if (body?.action === "pdf_upload_start") {
        const apiKey = getGeminiApiKey();
        if (!apiKey) {
          return NextResponse.json(
            { error: "Large PDF extraction service is temporarily unavailable." },
            { status: 503 }
          );
        }
        const docName = String(body?.fileName || "document.pdf").trim().slice(0, 120);
        const totalBytes = Math.max(1, Number(body?.totalBytes) || 0);
        if (totalBytes > MAX_GEMINI_FILES_PDF_BYTES) {
          return NextResponse.json(
            { error: "PDF exceeds the 50 MB upload limit. Please compress it or upload as .docx." },
            { status: 413 }
          );
        }
        const initRes = await fetch(
          `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${apiKey}`,
          {
            method: "POST",
            headers: {
              "X-Goog-Upload-Protocol": "resumable",
              "X-Goog-Upload-Command": "start",
              "X-Goog-Upload-Header-Content-Length": String(totalBytes),
              "X-Goog-Upload-Header-Content-Type": "application/pdf",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ file: { display_name: docName } }),
          }
        );
        if (!initRes.ok) {
          return NextResponse.json(
            { error: "Could not start resumable PDF upload session." },
            { status: 502 }
          );
        }
        const uploadUrl =
          initRes.headers.get("x-goog-upload-url") || initRes.headers.get("X-Goog-Upload-URL");
        if (!uploadUrl) {
          return NextResponse.json(
            { error: "Missing upload session URL from PDF engine." },
            { status: 502 }
          );
        }
        return NextResponse.json({
          uploadToken: sealGeminiUploadUrl(uploadUrl, apiKey),
        });
      }

      if (body?.action === "pdf_chunk") {
        const apiKey = getGeminiApiKey();
        const geminiFileUri = String(body?.geminiFileUri || "").trim();
        const geminiFileName = String(body?.geminiFileName || "").trim();
        const docName = String(body?.fileName || "document.pdf").trim();
        const totalPages = Math.min(
          Math.max(1, Number(body?.totalPages) || 1),
          MAX_EXTRACT_PAGES
        );
        const pageStart = Math.max(1, Math.min(Number(body?.pageStart) || 1, totalPages));
        const pageEnd = Math.max(
          pageStart,
          Math.min(Number(body?.pageEnd) || pageStart + PDF_PAGE_CHUNK_SIZE - 1, totalPages)
        );
        const isFinalChunk = Boolean(body?.isFinalChunk || pageEnd >= totalPages);

        if (!geminiFileUri.startsWith("https://generativelanguage.googleapis.com/")) {
          return NextResponse.json({ error: "Invalid Gemini file URI." }, { status: 400 });
        }
        if (!apiKey) {
          return NextResponse.json({ error: "PDF extraction engine unavailable." }, { status: 503 });
        }

        try {
          const chunkText = await extractPdfPageRangeWithGeminiFile(
            geminiFileUri,
            docName,
            pageStart,
            pageEnd,
            totalPages,
            apiKey
          );
          if (!chunkText) {
            return NextResponse.json(
              { error: `Failed to extract pages ${pageStart}–${pageEnd}.`, retryable: true },
              { status: 503 }
            );
          }
          return NextResponse.json({
            done: isFinalChunk,
            text: chunkText,
            pageStart,
            pageEnd,
            nextPageStart: pageEnd + 1,
            totalPages,
          });
        } finally {
          if (isFinalChunk && geminiFileName) {
            await deleteGeminiFile(geminiFileName, apiKey);
          }
        }
      }
      return NextResponse.json({ error: "Unsupported JSON action." }, { status: 400 });
    }

    // Mode 2: Multipart requests (`pdf_upload_part` OR initial file upload)
    const formData = await req.formData();

    if (String(formData.get("action") || "") === "pdf_upload_part") {
      const apiKey = getGeminiApiKey();
      const uploadToken = String(formData.get("uploadToken") || "").trim();
      const offset = Math.max(0, Number(formData.get("offset")) || 0);
      const isFinal = String(formData.get("isFinal") || "") === "1";
      const docName = String(formData.get("fileName") || "document.pdf").trim();
      const actualPages = Math.max(1, Number(formData.get("totalPages")) || 1);
      const effectivePages = Math.min(actualPages, MAX_EXTRACT_PAGES);
      const chunkFile = formData.get("chunk");

      if (!apiKey || !uploadToken || !chunkFile || !(chunkFile instanceof Blob)) {
        return NextResponse.json({ error: "Invalid PDF upload chunk request." }, { status: 400 });
      }
      const uploadUrl = unsealGeminiUploadUrl(uploadToken, apiKey);
      if (!uploadUrl) {
        return NextResponse.json({ error: "Invalid or expired upload session token." }, { status: 400 });
      }

      const chunkBuf = Buffer.from(await chunkFile.arrayBuffer());
      const forwardRes = await fetch(uploadUrl, {
        method: "POST",
        headers: {
          "Content-Length": String(chunkBuf.length),
          "X-Goog-Upload-Offset": String(offset),
          "X-Goog-Upload-Command": isFinal ? "upload, finalize" : "upload",
        },
        body: new Uint8Array(chunkBuf),
      });

      if (!forwardRes.ok) {
        return NextResponse.json(
          { error: `PDF chunk upload failed (HTTP ${forwardRes.status}).` },
          { status: 502 }
        );
      }

      if (!isFinal) {
        return NextResponse.json({ ok: true, done: false, nextOffset: offset + chunkBuf.length });
      }

      const uploadData = (await forwardRes.json()) as {
        file?: { uri?: string; name?: string; state?: string };
      };
      const fileUri = String(uploadData?.file?.uri || "").trim();
      const remoteName = String(uploadData?.file?.name || "").trim();
      const state = String(uploadData?.file?.state || "ACTIVE").toUpperCase();
      if (!fileUri || !remoteName) {
        return NextResponse.json({ error: "PDF upload finalization returned empty file URI." }, { status: 502 });
      }

      if (state === "PROCESSING") {
        const ready = await pollGeminiFileActive(remoteName, apiKey);
        if (!ready) {
          await deleteGeminiFile(remoteName, apiKey);
          return NextResponse.json({ error: "PDF processing failed." }, { status: 422 });
        }
      }

      const firstEnd = Math.min(PDF_PAGE_CHUNK_SIZE, effectivePages);
      const firstChunkText = await extractPdfPageRangeWithGeminiFile(
        fileUri,
        docName,
        1,
        firstEnd,
        effectivePages,
        apiKey
      );
      if (!firstChunkText) {
        await deleteGeminiFile(remoteName, apiKey);
        return NextResponse.json({ error: "Failed to extract pages 1–12 of PDF." }, { status: 503 });
      }

      const done = firstEnd >= effectivePages;
      if (done) await deleteGeminiFile(remoteName, apiKey);

      return NextResponse.json({
        done,
        name: docName,
        fileKind: "pdf",
        text: firstChunkText,
        pages: effectivePages,
        totalPagesInFile: actualPages,
        extractedUpToPage: firstEnd,
        nextPageStart: firstEnd + 1,
        pageChunkSize: PDF_PAGE_CHUNK_SIZE,
        geminiFileUri: done ? undefined : fileUri,
        geminiFileName: done ? undefined : remoteName,
        extractedImages: [],
        imageCount: 0,
        tableCount: countMarkdownTables(firstChunkText),
        wordCount: firstChunkText.split(/\s+/).filter(Boolean).length,
        charCount: firstChunkText.length,
      });
    }

    const file = formData.get("file");
    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: "No file uploaded." }, { status: 400 });
    }
    const wantsChunked = String(formData.get("chunked") || "") === "1";
    const isCanvasMode = String(formData.get("canvas_mode") || "") === "1";

    const fileName = file.name || "document";
    const lower = fileName.toLowerCase();
    const arrayBuf = await file.arrayBuffer();
    const buf = Buffer.from(arrayBuf);

    const imageMime = imageMimeFromUpload(fileName, file.type || "");
    if (imageMime) {
      if (buf.length > MAX_UPLOAD_IMAGE_BYTES) {
        return NextResponse.json({ error: "Image is too large. Please upload an image under 10 MB." }, { status: 413 });
      }
      const analysis =
        (await extractImageWithNvidia(buf, imageMime, fileName)) ||
        (await extractImageWithGemini(buf, imageMime, fileName));
      if (!analysis) {
        return NextResponse.json(
          { error: "Image analysis is temporarily unavailable. Please try again in a minute, or upload a PDF / .docx instead." },
          { status: 503 }
        );
      }
      const text = `**[Uploaded Image — ${fileName}]**\n\n${analysis}`.slice(0, MAX_EXTRACTED_CHARS);
      const wordCount = text.split(/\s+/).filter(Boolean).length;
      // Only browser-renderable formats are returned for inline preview / Canvas embedding
      const previewable = /^image\/(png|jpeg|webp|gif)$/.test(imageMime) && buf.length <= MAX_SINGLE_IMAGE_BYTES;
      return NextResponse.json({
        name: fileName,
        text,
        pages: 1,
        charCount: text.length,
        wordCount,
        imageCount: 1,
        isImage: true,
        imageDataUri: previewable ? `data:${imageMime};base64,${buf.toString("base64")}` : undefined,
      });
    }

    if (lower.endsWith(".pdf")) {
      const apiKey = getGeminiApiKey();
      const actualPages = detectPdfPageCount(buf);
      const effectivePages = Math.min(actualPages, MAX_EXTRACT_PAGES);
      const maxTotalImgBytes = process.env.VERCEL === "1" ? 2_800_000 : 16_000_000;
      const extractedImages = extractPdfImagesPureNode(
        buf,
        100,
        MAX_SINGLE_IMAGE_BYTES,
        maxTotalImgBytes
      );
      const nodeResult = extractPdfTextPureNode(buf);

      const buildPdfResponse = (rawText: string, pageHint: number) => {
        const clippedRaw = rawText.slice(0, MAX_EXTRACTED_CHARS);
        const { markdown: withImages, injectedCount } = injectPdfImagesIntoMarkdown(
          clippedRaw,
          extractedImages
        );
        const wordCount = withImages
          .replace(/!\[[^\]]*\]\(data:[^)]+\)/g, "")
          .split(/\s+/)
          .filter(Boolean).length;
        const tableCount = countMarkdownTables(withImages);
        return NextResponse.json({
          done: true,
          name: fileName,
          text: withImages,
          pages: Math.min(Math.max(1, pageHint || effectivePages || Math.round(wordCount / 400)), MAX_EXTRACT_PAGES),
          totalPagesInFile: actualPages,
          charCount: withImages.length,
          wordCount,
          imageCount: Math.max(injectedCount, extractedImages.length),
          tableCount,
          fileKind: "pdf",
        });
      };

      // Chunked Gemini Files API path for large multi-page PDFs (13 to 100 pages, up to 50 MB)
      if (
        wantsChunked &&
        effectivePages > PDF_PAGE_CHUNK_SIZE &&
        apiKey &&
        buf.length <= MAX_GEMINI_FILES_PDF_BYTES
      ) {
        const uploaded = await uploadPdfToGeminiFiles(buf, fileName, apiKey);
        if (uploaded) {
          const firstEnd = Math.min(PDF_PAGE_CHUNK_SIZE, effectivePages);
          const firstChunkText = await extractPdfPageRangeWithGeminiFile(
            uploaded.fileUri,
            fileName,
            1,
            firstEnd,
            effectivePages,
            apiKey
          );
          if (firstChunkText && firstChunkText.length > 20) {
            const wordCount = firstChunkText.split(/\s+/).filter(Boolean).length;
            const tableCount = countMarkdownTables(firstChunkText);
            return NextResponse.json({
              done: firstEnd >= effectivePages,
              name: fileName,
              fileKind: "pdf",
              text: firstChunkText,
              pages: effectivePages,
              totalPagesInFile: actualPages,
              extractedUpToPage: firstEnd,
              nextPageStart: firstEnd + 1,
              pageChunkSize: PDF_PAGE_CHUNK_SIZE,
              geminiFileUri: uploaded.fileUri,
              geminiFileName: uploaded.fileName,
              extractedImages: extractedImages.map((img) => ({
                index: img.index,
                pageNumber: img.pageNumber,
                dataUri: img.dataUri,
              })),
              imageCount: extractedImages.length,
              tableCount,
              wordCount,
              charCount: firstChunkText.length,
            });
          }
          await deleteGeminiFile(uploaded.fileName, apiKey);
        }
      }

      // Single-pass multimodal Gemini extraction for <= 12 pages (inline <= 20 MB, or Files API 20-50 MB)
      let multimodalText: string | null = null;
      if (buf.length <= 20 * 1024 * 1024) {
        multimodalText = await extractPdfWithGemini(buf, fileName);
      } else if (apiKey && buf.length <= MAX_GEMINI_FILES_PDF_BYTES) {
        const uploaded = await uploadPdfToGeminiFiles(buf, fileName, apiKey);
        if (uploaded) {
          try {
            multimodalText = await extractPdfPageRangeWithGeminiFile(
              uploaded.fileUri,
              fileName,
              1,
              Math.min(effectivePages, PDF_PAGE_CHUNK_SIZE),
              effectivePages,
              apiKey
            );
          } finally {
            await deleteGeminiFile(uploaded.fileName, apiKey);
          }
        }
      }

      if (multimodalText && multimodalText.length > 30) {
        const notSeverelyTruncated =
          !nodeResult.text ||
          nodeResult.text.length < 400 ||
          multimodalText.length >= nodeResult.text.length * 0.4;
        if (notSeverelyTruncated) {
          return buildPdfResponse(multimodalText, effectivePages);
        }
      }

      // Secondary: Local Python extraction service (when configured on localhost)
      if (CHETAK_API_URL.includes("127.0.0.1") || CHETAK_API_URL.includes("localhost")) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 15000);
          const headers: Record<string, string> = { "Content-Type": "application/json" };
          if (CHETAK_API_KEY) headers["X-API-Key"] = CHETAK_API_KEY;

          const res = await fetch(`${CHETAK_API_URL}/v1/extract_document`, {
            method: "POST",
            headers,
            signal: controller.signal,
            body: JSON.stringify({
              filename: fileName,
              content_base64: buf.toString("base64"),
            }),
          });
          clearTimeout(timer);

          if (res.ok) {
            const data = await res.json();
            const extractedText = String(data.text || "").trim();
            if (extractedText.length > 40) {
              return buildPdfResponse(extractedText, data.pages || effectivePages);
            }
          }
        } catch {
          // Fall through cleanly
        }
      }

      // Tertiary: Pure-Node PDF text + extracted raster diagrams
      if (nodeResult.text && nodeResult.text.length >= 20) {
        return buildPdfResponse(nodeResult.text, effectivePages);
      }

      return NextResponse.json(
        { error: "Could not read this PDF file. Please ensure it is under 50 MB or upload as .docx / .txt." },
        { status: 422 }
      );
    }

    if (lower.endsWith(".docx")) {
      const maxTotalPreviewImageBytes = process.env.VERCEL === "1" ? 2_800_000 : 16_000_000;
      const docxRes = extractDocxPreservedStructure(buf, {
        maxInlineImages: 100,
        maxTotalPreviewImageBytes,
      });
      if (!docxRes.text) {
        return NextResponse.json({ error: "Could not read text from this .docx file." }, { status: 422 });
      }
      return NextResponse.json({
        done: true,
        name: fileName,
        text: isCanvasMode ? "" : docxRes.text,
        reconstructFromBlocks: isCanvasMode,
        pages: Math.min(docxRes.pages, MAX_EXTRACT_PAGES),
        totalPagesInFile: docxRes.actualPages,
        charCount: docxRes.text.length,
        wordCount: docxRes.wordCount,
        imageCount: docxRes.imageCount,
        tableCount: docxRes.tableCount,
        drawingCount: docxRes.drawingCount,
        equationCount: docxRes.equationCount,
        fileKind: "docx",
        docxProseParagraphs: docxRes.proseParagraphs,
        docxPreviewBlocks: docxRes.previewBlocks,
        inlineXmlDisplayMap: docxRes.inlineXmlDisplayMap,
      });
    }

    const plain = buf.toString("utf8").replace(/\u0000/g, "").trim().slice(0, MAX_EXTRACTED_CHARS);
    const wordCount = plain.split(/\s+/).filter(Boolean).length;
    return NextResponse.json({
      name: fileName,
      text: plain,
      pages: Math.min(Math.max(1, Math.round(wordCount / 400)), 100),
      charCount: plain.length,
      wordCount,
      imageCount: 0,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "File extraction failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
