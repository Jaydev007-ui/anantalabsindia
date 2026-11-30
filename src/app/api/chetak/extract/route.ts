import { NextRequest, NextResponse } from "next/server";
import zlib from "zlib";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CHETAK_API_URL = (process.env.CHETAK_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const CHETAK_API_KEY = process.env.ANANTA_API_KEY || "";

/**
 * Pure Node.js PDF text extractor (zero external dependencies; works on Vercel & localhost).
 * Decompresses FlateDecode streams with zlib and extracts PDF text operators (Tj / TJ).
 */
function extractPdfTextPureNode(buffer: Buffer): { text: string; pages: number } {
  const latin = buffer.toString("latin1");
  const pageMatches = latin.match(/\/Type\s*\/Page\b/g);
  const pages = pageMatches ? pageMatches.length : 1;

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
    // Match BT ... ET text blocks
    const btRegex = /BT([\s\S]*?)ET/g;
    let btMatch: RegExpExecArray | null;
    while ((btMatch = btRegex.exec(streamStr)) !== null) {
      const block = btMatch[1];
      // Match (...) Tj or [(...) -12 (...)] TJ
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

  // Scan all `stream ... endstream` blocks in the PDF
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
 * Extract plain readable text from a .docx ZIP buffer by locating word/document.xml
 * using Node's native zlib (zero external npm packages needed).
 */
function extractDocxText(buffer: Buffer): string {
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

    if (fileName === "word/document.xml" && compressedSize > 0) {
      const slice = buffer.subarray(dataStart, dataStart + compressedSize);
      const xmlBuf = compressionMethod === 8 ? zlib.inflateRawSync(slice) : slice;
      const xml = xmlBuf.toString("utf8");
      return xml
        .replace(/<\/w:p>/g, "\n")
        .replace(/<w:tab\/>/g, "\t")
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }
    offset = dataStart + Math.max(compressedSize, 1);
  }
  return "";
}

/**
 * Native multimodal PDF reader using Gemini 3 Flash (handles Springer/IEEE CID-font PDFs,
 * LaTeX equations, tables, AND scanned image PDFs natively on Vercel serverless).
 */
async function extractPdfWithGemini(buf: Buffer, fileName: string): Promise<string | null> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (!apiKey) return null;
  // Inline data cap ~15 MB
  if (buf.length > 15 * 1024 * 1024) return null;

  const base64Pdf = buf.toString("base64");
  const models = ["gemini-3-flash-preview", "gemini-3.1-flash-lite"];

  for (const model of models) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 35000);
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
                    text: `Extract the complete text and structure of this PDF document ("${fileName}") faithfully and cleanly. Include the exact title, authors, abstract, keywords, section headings, all key tables, all mathematical equations in clean LaTeX ($...$ / $$...$$), quantitative results, limitations, and conclusions. Output ONLY the extracted document text without commentary.`,
                  },
                ],
              },
            ],
            generationConfig: {
              maxOutputTokens: 16384,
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

export async function POST(req: NextRequest) {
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

    if (lower.endsWith(".pdf")) {
      // 1. Try local pypdf service first (2s timeout) if running on localhost
      if (CHETAK_API_URL.includes("127.0.0.1") || CHETAK_API_URL.includes("localhost")) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 2000);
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
              return NextResponse.json({
                name: fileName,
                text: extractedText.slice(0, 40000),
                pages: data.pages || 0,
                charCount: extractedText.length,
              });
            }
          }
        } catch {
          // Fall through cleanly
        }
      }

      // 2. Pure Node.js PDF extractor (fast path for standard uncompressed/ASCII PDFs)
      const nodeResult = extractPdfTextPureNode(buf);
      if (nodeResult.text && nodeResult.text.length > 250) {
        return NextResponse.json({
          name: fileName,
          text: nodeResult.text.slice(0, 40000),
          pages: nodeResult.pages,
          charCount: nodeResult.text.length,
        });
      }

      // 3. Multimodal Gemini PDF extraction (reads CID-font Springer/IEEE PDFs, equations, tables & scanned PDFs!)
      const multimodalText = await extractPdfWithGemini(buf, fileName);
      if (multimodalText && multimodalText.length > 30) {
        return NextResponse.json({
          name: fileName,
          text: multimodalText.slice(0, 40000),
          pages: nodeResult.pages || 1,
          charCount: multimodalText.length,
        });
      }

      if (nodeResult.text && nodeResult.text.length >= 20) {
        return NextResponse.json({
          name: fileName,
          text: nodeResult.text.slice(0, 40000),
          pages: nodeResult.pages,
          charCount: nodeResult.text.length,
        });
      }

      return NextResponse.json(
        { error: "Could not read this PDF file. Please ensure it is under 15 MB or upload as .docx / .txt." },
        { status: 422 }
      );
    }

    if (lower.endsWith(".docx")) {
      const extractedText = extractDocxText(buf);
      if (!extractedText) {
        return NextResponse.json({ error: "Could not read text from this .docx file." }, { status: 422 });
      }
      return NextResponse.json({
        name: fileName,
        text: extractedText.slice(0, 40000),
        charCount: extractedText.length,
      });
    }

    // Plain text / Markdown / CSV / JSON / LaTeX / Code files
    const plain = buf.toString("utf8").replace(/\u0000/g, "").trim();
    return NextResponse.json({
      name: fileName,
      text: plain.slice(0, 40000),
      charCount: plain.length,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "File extraction failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
