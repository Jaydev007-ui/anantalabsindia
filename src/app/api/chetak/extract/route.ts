import { NextRequest, NextResponse } from "next/server";
import zlib from "zlib";
import { getAuthenticatedUser } from "@/lib/chetakAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CHETAK_API_URL = (process.env.CHETAK_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const CHETAK_API_KEY = process.env.ANANTA_API_KEY || "";

// Support up to 100-page manuscripts & theses (~450,000 chars)
const MAX_EXTRACTED_CHARS = 450_000;
const MAX_INLINE_IMAGES = 30;
const MAX_SINGLE_IMAGE_BYTES = 1_800_000;

/**
 * Pure Node.js PDF text extractor (zero external dependencies; works on Vercel & localhost).
 * Decompresses FlateDecode streams with zlib and extracts PDF text operators (Tj / TJ).
 */
function extractPdfTextPureNode(buffer: Buffer): { text: string; pages: number } {
  const latin = buffer.toString("latin1");
  const pageMatches = latin.match(/\/Type\s*\/Page\b/g);
  const pages = pageMatches ? Math.min(pageMatches.length, 500) : 1;

  const chunks: string[] = [];
  const decodePdfString = (raw: string): string =>
    raw
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t")
      .replace(/\\\(/g, "(")
      .replace(/\\\)/g, ")")
      .replace(/\\\\/g, "\\")
      .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));

  const extractTextFromStream = (streamStr: string) => {
    const btRegex = /BT([\s\S]*?)ET/g;
    let btMatch: RegExpExecArray | null;
    while ((btMatch = btRegex.exec(streamStr)) !== null) {
      const block = btMatch[1];
      const strRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
      let sMatch: RegExpExecArray | null;
      const lineParts: string[] = [];
      while ((sMatch = strRegex.exec(block)) !== null) {
        const decoded = decodePdfString(sMatch[1]);
        if (decoded && /[\x20-\x7E\u00A0-\u024F]/.test(decoded)) {
          lineParts.push(decoded);
        }
      }
      if (lineParts.length > 0) {
        chunks.push(lineParts.join(""));
      }
    }
  };

  let pos = 0;
  while (pos < buffer.length) {
    const streamIdx = buffer.indexOf("stream", pos, "latin1");
    if (streamIdx === -1) break;
    let dataStart = streamIdx + 6;
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buffer[dataStart] === 0x0a || buffer[dataStart] === 0x0d) dataStart += 1;

    const endIdx = buffer.indexOf("endstream", dataStart, "latin1");
    if (endIdx === -1) break;

    const rawSlice = buffer.subarray(dataStart, endIdx);
    const dictBefore = buffer.subarray(Math.max(0, streamIdx - 300), streamIdx).toString("latin1");

    if (/\/FlateDecode/.test(dictBefore)) {
      try {
        const inflated = zlib.inflateSync(rawSlice).toString("latin1");
        extractTextFromStream(inflated);
      } catch {
        try {
          const inflatedRaw = zlib.inflateRawSync(rawSlice).toString("latin1");
          extractTextFromStream(inflatedRaw);
        } catch {
          // skip binary/image stream
        }
      }
    } else if (!/\/DCTDecode|\/JPXDecode|\/CCITTFaxDecode/.test(dictBefore)) {
      extractTextFromStream(rawSlice.toString("latin1"));
    }

    pos = endIdx + 9;
  }

  const text = chunks
    .join("\n")
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u024F\u0370-\u03FF\u2000-\u22FF]/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { text, pages };
}

/**
 * Unzips all entries from a ZIP buffer using the Central Directory (handles Data Descriptors accurately).
 */
function readZipEntries(buffer: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let eocdOffset = -1;
  const minEocd = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minEocd; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset !== -1) {
    const cdSize = buffer.readUInt32LE(eocdOffset + 12);
    const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
    let pos = cdOffset;
    const cdEnd = Math.min(buffer.length, cdOffset + cdSize);

    while (pos + 46 <= cdEnd && buffer.readUInt32LE(pos) === 0x02014b50) {
      const compressionMethod = buffer.readUInt16LE(pos + 10);
      const compressedSize = buffer.readUInt32LE(pos + 20);
      const nameLen = buffer.readUInt16LE(pos + 28);
      const extraLen = buffer.readUInt16LE(pos + 30);
      const commentLen = buffer.readUInt16LE(pos + 32);
      const localHeaderOffset = buffer.readUInt32LE(pos + 42);
      const fileName = buffer.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");

      if (localHeaderOffset + 30 <= buffer.length && buffer.readUInt32LE(localHeaderOffset) === 0x04034b50) {
        const lNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
        const lExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
        const dataEnd = Math.min(buffer.length, dataStart + compressedSize);
        if (compressedSize > 0 && dataEnd > dataStart) {
          try {
            const slice = buffer.subarray(dataStart, dataEnd);
            const raw = compressionMethod === 8 ? zlib.inflateRawSync(slice) : slice;
            entries.set(fileName, raw);
          } catch {
            // ignore corrupted entry
          }
        }
      }
      pos += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  let offset = 0;
  while (offset + 30 < buffer.length) {
    if (buffer.readUInt32LE(offset) !== 0x04034b50) {
      offset++;
      continue;
    }
    const compressionMethod = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const fileName = buffer.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const dataStart = nameStart + nameLen + extraLen;
    if (compressedSize > 0 && dataStart + compressedSize <= buffer.length) {
      try {
        const slice = buffer.subarray(dataStart, dataStart + compressedSize);
        const raw = compressionMethod === 8 ? zlib.inflateRawSync(slice) : slice;
        entries.set(fileName, raw);
      } catch {
        // ignore
      }
    }
    offset = dataStart + Math.max(compressedSize, 1);
  }
  return entries;
}

function unescapeXmlText(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function mimeFromImagePath(p: string): string | null {
  const lower = p.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return null;
}

/**
 * Rich .docx extractor: preserves headings, Markdown tables, AND inline embedded figures/images
 * (`![Figure N](data:image/...)`) at their exact document positions!
 */
function extractDocxRichMarkdown(buffer: Buffer): {
  text: string;
  pages: number;
  imageCount: number;
} {
  const entries = readZipEntries(buffer);
  const docBuf = entries.get("word/document.xml");
  if (!docBuf) return { text: "", pages: 1, imageCount: 0 };

  const relsBuf = entries.get("word/_rels/document.xml.rels");
  const rIdToDataUri = new Map<string, string>();
  let totalImagesExtracted = 0;

  if (relsBuf) {
    const relsXml = relsBuf.toString("utf8");
    const relRegex = /<Relationship\b[^>]*>/g;
    let m: RegExpExecArray | null;
    while ((m = relRegex.exec(relsXml)) !== null) {
      const tag = m[0];
      const idMatch = tag.match(/\bId="([^"]+)"/);
      const targetMatch = tag.match(/\bTarget="([^"]+)"/);
      if (!idMatch || !targetMatch) continue;
      const target = targetMatch[1].replace(/^\/+/, "");
      const mediaPath = target.startsWith("word/") ? target : `word/${target}`;
      const mime = mimeFromImagePath(mediaPath);
      if (!mime) continue;
      const imgBuf = entries.get(mediaPath);
      if (!imgBuf || imgBuf.length === 0 || imgBuf.length > MAX_SINGLE_IMAGE_BYTES) continue;
      if (totalImagesExtracted >= MAX_INLINE_IMAGES) continue;
      rIdToDataUri.set(idMatch[1], `data:${mime};base64,${imgBuf.toString("base64")}`);
      totalImagesExtracted++;
    }
  }

  const xml = docBuf.toString("utf8");
  const bodyMatch = xml.match(/<w:body[^>]*>([\s\S]*?)<\/w:body>/);
  const bodyXml = bodyMatch ? bodyMatch[1] : xml;

  const outBlocks: string[] = [];
  let figureCounter = 0;

  const blockRegex = /<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>/g;
  let bMatch: RegExpExecArray | null;

  while ((bMatch = blockRegex.exec(bodyXml)) !== null) {
    const block = bMatch[0];

    if (block.startsWith("<w:tbl")) {
      const rowMatches = block.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];
      const mdRows: string[][] = [];
      for (const rowXml of rowMatches) {
        const cellMatches = rowXml.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || [];
        const cells = cellMatches.map((cellXml) =>
          unescapeXmlText(
            cellXml
              .replace(/<\/w:p>/g, " ")
              .replace(/<[^>]+>/g, "")
              .replace(/\s+/g, " ")
              .trim()
          ).replace(/\|/g, "\\|")
        );
        if (cells.length > 0) mdRows.push(cells);
      }
      if (mdRows.length > 0) {
        const colCount = Math.max(...mdRows.map((r) => r.length));
        const normalized = mdRows.map((r) => {
          const copy = [...r];
          while (copy.length < colCount) copy.push("");
          return `| ${copy.join(" | ")} |`;
        });
        const sep = `| ${Array(colCount).fill("---").join(" | ")} |`;
        outBlocks.push([normalized[0], sep, ...normalized.slice(1)].join("\n"));
      }
      continue;
    }

    const blipRegex = /r:(?:embed|link)="([^"]+)"/g;
    let blipMatch: RegExpExecArray | null;
    const inlineImages: string[] = [];
    while ((blipMatch = blipRegex.exec(block)) !== null) {
      const dataUri = rIdToDataUri.get(blipMatch[1]);
      if (dataUri) {
        figureCounter++;
        inlineImages.push(`![Figure ${figureCounter}](${dataUri})`);
      }
    }

    const styleMatch = block.match(/<w:pStyle\s+w:val="([^"]+)"/);
    const styleVal = styleMatch ? styleMatch[1] : "";
    const textOnly = unescapeXmlText(
      block
        .replace(/<w:tab\/>/g, " ")
        .replace(/<w:br\b[^>]*\/>/g, "\n")
        .replace(/<[^>]+>/g, "")
    )
      .replace(/[ \t]{2,}/g, " ")
      .trim();

    if (textOnly) {
      if (/^Title$/i.test(styleVal) || /^Heading1$/i.test(styleVal)) {
        outBlocks.push(`# ${textOnly}`);
      } else if (/^Heading2$/i.test(styleVal)) {
        outBlocks.push(`## ${textOnly}`);
      } else if (/^Heading3$/i.test(styleVal)) {
        outBlocks.push(`### ${textOnly}`);
      } else if (/^Heading4$/i.test(styleVal)) {
        outBlocks.push(`#### ${textOnly}`);
      } else {
        outBlocks.push(textOnly);
      }
    }

    for (const imgMd of inlineImages) {
      outBlocks.push(imgMd);
    }
  }

  const fullText = outBlocks.join("\n\n").trim();
  const wordCount = fullText
    .replace(/!\[[^\]]*\]\(data:[^)]+\)/g, "")
    .split(/\s+/)
    .filter(Boolean).length;
  const estPages = Math.max(1, Math.round(wordCount / 400));

  return { text: fullText, pages: estPages, imageCount: figureCounter };
}

/**
 * Native multimodal PDF reader using Gemini 3 Flash (handles Springer/IEEE CID-font PDFs,
 * LaTeX equations, tables, AND scanned image PDFs natively on Vercel serverless).
 */
async function extractPdfWithGemini(buf: Buffer, fileName: string): Promise<string | null> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (!apiKey) return null;
  if (buf.length > 20 * 1024 * 1024) return null;

  const base64Pdf = buf.toString("base64");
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
                  {
                    inline_data: {
                      mime_type: "application/pdf",
                      data: base64Pdf,
                    },
                  },
                  {
                    text: `Extract the COMPLETE text and structure of this PDF document ("${fileName}") faithfully from page 1 to the final page without summarizing or omitting sections. Preserve exact title, authors, abstract, keywords, all headings, all tables in Markdown, all mathematical equations in clean LaTeX ($...$ / $$...$$), figure captions (mark figures as **[Figure N — Caption]**), quantitative results, and references. Output ONLY the extracted document text.`,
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
              const clipped = extractedText.slice(0, MAX_EXTRACTED_CHARS);
              const wordCount = clipped.split(/\s+/).filter(Boolean).length;
              return NextResponse.json({
                name: fileName,
                text: clipped,
                pages: Math.min(data.pages || Math.max(1, Math.round(wordCount / 400)), 100),
                charCount: clipped.length,
                wordCount,
                imageCount: 0,
              });
            }
          }
        } catch {
          // Fall through cleanly
        }
      }

      const nodeResult = extractPdfTextPureNode(buf);
      if (nodeResult.text && nodeResult.text.length > 350) {
        const clipped = nodeResult.text.slice(0, MAX_EXTRACTED_CHARS);
        const wordCount = clipped.split(/\s+/).filter(Boolean).length;
        return NextResponse.json({
          name: fileName,
          text: clipped,
          pages: Math.min(nodeResult.pages, 100),
          charCount: clipped.length,
          wordCount,
          imageCount: 0,
        });
      }

      const multimodalText = await extractPdfWithGemini(buf, fileName);
      if (multimodalText && multimodalText.length > 30) {
        const clipped = multimodalText.slice(0, MAX_EXTRACTED_CHARS);
        const wordCount = clipped.split(/\s+/).filter(Boolean).length;
        return NextResponse.json({
          name: fileName,
          text: clipped,
          pages: Math.min(nodeResult.pages || Math.max(1, Math.round(wordCount / 400)), 100),
          charCount: clipped.length,
          wordCount,
          imageCount: 0,
        });
      }

      if (nodeResult.text && nodeResult.text.length >= 20) {
        const clipped = nodeResult.text.slice(0, MAX_EXTRACTED_CHARS);
        const wordCount = clipped.split(/\s+/).filter(Boolean).length;
        return NextResponse.json({
          name: fileName,
          text: clipped,
          pages: Math.min(nodeResult.pages, 100),
          charCount: clipped.length,
          wordCount,
          imageCount: 0,
        });
      }

      return NextResponse.json(
        { error: "Could not read this PDF file. Please ensure it is under 20 MB or upload as .docx / .txt." },
        { status: 422 }
      );
    }

    if (lower.endsWith(".docx")) {
      const docxRes = extractDocxRichMarkdown(buf);
      if (!docxRes.text) {
        return NextResponse.json({ error: "Could not read text from this .docx file." }, { status: 422 });
      }
      const wordCount = docxRes.text
        .replace(/!\[[^\]]*\]\(data:[^)]+\)/g, "")
        .split(/\s+/)
        .filter(Boolean).length;
      return NextResponse.json({
        name: fileName,
        text: docxRes.text,
        pages: Math.min(docxRes.pages, 100),
        charCount: docxRes.text.length,
        wordCount,
        imageCount: docxRes.imageCount,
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
