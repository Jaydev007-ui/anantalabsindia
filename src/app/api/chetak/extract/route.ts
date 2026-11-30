import { NextRequest, NextResponse } from "next/server";
import zlib from "zlib";

export const dynamic = "force-dynamic";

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
      // 1. Try local pypdf service first (3s timeout) for highest-fidelity layout extraction
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3000);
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
        // Fall through cleanly to built-in pure Node.js PDF extractor
      }

      // 2. Built-in pure Node.js PDF extractor (works on Vercel serverless & offline)
      const fallback = extractPdfTextPureNode(buf);
      if (!fallback.text || fallback.text.length < 20) {
        return NextResponse.json(
          { error: "Could not extract selectable text from this PDF (it may be a scanned image PDF)." },
          { status: 422 }
        );
      }

      return NextResponse.json({
        name: fileName,
        text: fallback.text.slice(0, 40000),
        pages: fallback.pages,
        charCount: fallback.text.length,
      });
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
