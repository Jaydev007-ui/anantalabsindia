import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/chetakAuth";
import { extractDocxPreservedStructure } from "@/lib/chetakDocxPreserver";
import {
  countMarkdownTables,
  extractPdfImagesPureNode,
  extractPdfTextPureNode,
  injectPdfImagesIntoMarkdown,
} from "@/lib/chetakPdfExtractor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CHETAK_API_URL = (process.env.CHETAK_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const CHETAK_API_KEY = process.env.ANANTA_API_KEY || "";

// Support up to 100-page manuscripts & theses (~450,000 chars)
const MAX_EXTRACTED_CHARS = 450_000;
const MAX_SINGLE_IMAGE_BYTES = 1_800_000;

/**
 * Native multimodal PDF reader using Gemini (handles Springer/IEEE CID-font PDFs,
 * exact Markdown tables, LaTeX equations, figure captions, AND scanned PDFs).
 */
async function extractPdfWithGemini(buf: Buffer, fileName: string): Promise<string | null> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (!apiKey) return null;
  if (buf.length > 20 * 1024 * 1024) return null;

  const base64Pdf = buf.toString("base64");
  const models = [
    "gemini-2.5-flash",
    "gemini-3-flash-preview",
    "gemini-2.0-flash",
    "gemini-3.1-flash-lite",
  ];

  for (const model of models) {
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
    const formData = await req.formData();
    const file = formData.get("file");
    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: "No file uploaded." }, { status: 400 });
    }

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
      const extractedImages = extractPdfImagesPureNode(buf);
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
          name: fileName,
          text: withImages,
          pages: Math.min(Math.max(1, pageHint || Math.round(wordCount / 400)), 100),
          charCount: withImages.length,
          wordCount,
          imageCount: Math.max(injectedCount, extractedImages.length),
          tableCount,
          fileKind: "pdf",
        });
      };

      // Primary: Multimodal Gemini extraction FIRST so exact Markdown tables, LaTeX equations,
      // and **[Figure N — Caption]** markers are preserved accurately.
      const multimodalText = await extractPdfWithGemini(buf, fileName);
      if (multimodalText && multimodalText.length > 30) {
        const notSeverelyTruncated =
          !nodeResult.text ||
          nodeResult.text.length < 400 ||
          multimodalText.length >= nodeResult.text.length * 0.4;
        if (notSeverelyTruncated) {
          return buildPdfResponse(multimodalText, nodeResult.pages);
        }
      }

      // Secondary: Local Python extraction service (when configured on localhost)
      if (CHETAK_API_URL.includes("127.0.0.1") || CHETAK_API_URL.includes("localhost")) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 2500);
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
              return buildPdfResponse(extractedText, data.pages || nodeResult.pages);
            }
          }
        } catch {
          // Fall through cleanly
        }
      }

      // Tertiary: Pure-Node PDF text + extracted raster diagrams
      if (nodeResult.text && nodeResult.text.length >= 20) {
        return buildPdfResponse(nodeResult.text, nodeResult.pages);
      }

      return NextResponse.json(
        { error: "Could not read this PDF file. Please ensure it is under 20 MB or upload as .docx / .txt." },
        { status: 422 }
      );
    }

    if (lower.endsWith(".docx")) {
      const docxRes = extractDocxPreservedStructure(buf);
      if (!docxRes.text) {
        return NextResponse.json({ error: "Could not read text from this .docx file." }, { status: 422 });
      }
      return NextResponse.json({
        name: fileName,
        text: docxRes.text,
        pages: Math.min(docxRes.pages, 100),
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
