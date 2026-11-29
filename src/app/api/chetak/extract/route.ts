import { NextRequest, NextResponse } from "next/server";
import zlib from "zlib";

export const dynamic = "force-dynamic";

const CHETAK_API_URL = (process.env.CHETAK_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const CHETAK_API_KEY = process.env.ANANTA_API_KEY || "";

/**
 * Extract plain readable text from a .docx ZIP buffer by locating word/document.xml
 * using Node's native zlib (zero external npm packages needed).
 */
function extractDocxText(buffer: Buffer): string {
  // Scan local file headers (PK\x03\x04) for word/document.xml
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
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (CHETAK_API_KEY) headers["X-API-Key"] = CHETAK_API_KEY;

      const res = await fetch(`${CHETAK_API_URL}/v1/extract_document`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          filename: fileName,
          content_base64: buf.toString("base64"),
        }),
      });

      if (!res.ok) {
        return NextResponse.json(
          { error: "PDF extraction service unavailable. Ensure the Chetak backend server is running." },
          { status: 503 }
        );
      }

      const data = await res.json();
      const extractedText = String(data.text || "").trim();
      if (!extractedText) {
        return NextResponse.json(
          { error: "Could not extract selectable text from this PDF (it may be a scanned image PDF)." },
          { status: 422 }
        );
      }

      return NextResponse.json({
        name: fileName,
        text: extractedText.slice(0, 22000),
        pages: data.pages || 0,
        charCount: extractedText.length,
      });
    }

    if (lower.endsWith(".docx")) {
      const extractedText = extractDocxText(buf);
      if (!extractedText) {
        return NextResponse.json({ error: "Could not read text from this .docx file." }, { status: 422 });
      }
      return NextResponse.json({
        name: fileName,
        text: extractedText.slice(0, 22000),
        charCount: extractedText.length,
      });
    }

    // Plain text / Markdown / CSV / JSON / LaTeX / Code files
    const plain = buf.toString("utf8").replace(/\u0000/g, "").trim();
    return NextResponse.json({
      name: fileName,
      text: plain.slice(0, 22000),
      charCount: plain.length,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "File extraction failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
