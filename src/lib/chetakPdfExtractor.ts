// Chetak 1.2 — Pure-Node PDF Text, Embedded Diagram & Image Dimension Extractor
// Zero external/native dependencies (Vercel serverless + Windows safe, built-in zlib only).

import zlib from "zlib";

export const MAX_PDF_PAGES = 100;

export interface ExtractedPdfImage {
  index: number;
  pageNumber: number;
  mimeType: "image/jpeg" | "image/png";
  dataUri: string;
  width: number;
  height: number;
  byteLength: number;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRawPixelsToPng(
  pixels: Buffer,
  width: number,
  height: number,
  channels: 1 | 3
): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8); // bit depth
  ihdr.writeUInt8(channels === 3 ? 2 : 0, 9); // RGB = 2, Grayscale = 0
  ihdr.writeUInt8(0, 10); // compression
  ihdr.writeUInt8(0, 11); // filter
  ihdr.writeUInt8(0, 12); // interlace

  const rowStride = width * channels;
  const rawScanlines = Buffer.alloc((rowStride + 1) * height);
  for (let y = 0; y < height; y++) {
    const dstOffset = y * (rowStride + 1);
    rawScanlines[dstOffset] = 0; // filter type None
    const srcOffset = y * rowStride;
    if (srcOffset + rowStride <= pixels.length) {
      pixels.copy(rawScanlines, dstOffset + 1, srcOffset, srcOffset + rowStride);
    }
  }
  const idat = zlib.deflateSync(rawScanlines);

  return Buffer.concat([
    signature,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilterPngRows(
  data: Buffer,
  width: number,
  height: number,
  channels: number
): Buffer | null {
  const rowStride = width * channels;
  const expectedWithFilter = (rowStride + 1) * height;
  if (data.length < expectedWithFilter) return null;

  const out = Buffer.alloc(rowStride * height);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (rowStride + 1)];
    const srcRow = y * (rowStride + 1) + 1;
    const dstRow = y * rowStride;
    for (let x = 0; x < rowStride; x++) {
      const raw = data[srcRow + x];
      const a = x >= channels ? out[dstRow + x - channels] : 0;
      const b = y > 0 ? out[dstRow - rowStride + x] : 0;
      const c = y > 0 && x >= channels ? out[dstRow - rowStride + x - channels] : 0;
      let val = raw;
      if (filter === 1) val = (raw + a) & 0xff;
      else if (filter === 2) val = (raw + b) & 0xff;
      else if (filter === 3) val = (raw + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (raw + paethPredictor(a, b, c)) & 0xff;
      out[dstRow + x] = val;
    }
  }
  return out;
}

function parsePdfFilters(dict: string): string[] {
  const arrayMatch = dict.match(/\/Filter\s*\[([^\]]+)\]/);
  if (arrayMatch) {
    return (arrayMatch[1].match(/\/[A-Za-z0-9]+/g) || []).map((f) => f.slice(1));
  }
  const singleMatch = dict.match(/\/Filter\s*\/([A-Za-z0-9]+)/);
  return singleMatch ? [singleMatch[1]] : [];
}

function inflateSafely(buf: Buffer): Buffer | null {
  try {
    return zlib.inflateSync(buf);
  } catch {
    try {
      return zlib.inflateRawSync(buf);
    } catch {
      return null;
    }
  }
}

interface PdfObjectEntry {
  objNum: number;
  dict: string;
  streamRaw: Buffer | null;
}

function parsePdfIndirectObjects(buffer: Buffer): Map<number, PdfObjectEntry> {
  const objs = new Map<number, PdfObjectEntry>();
  const latin = buffer.toString("latin1");
  const objHeaderRe = /(?:^|[\r\n\s])(\d+)\s+\d+\s+obj\b/g;
  let m: RegExpExecArray | null;

  while ((m = objHeaderRe.exec(latin)) !== null) {
    const objNum = parseInt(m[1], 10);
    const bodyStart = m.index + m[0].length;
    const endObjIdx = latin.indexOf("endobj", bodyStart);
    if (endObjIdx === -1) continue;

    // Check if there is a stream before endobj
    const sliceStr = latin.slice(bodyStart, Math.min(endObjIdx, bodyStart + 4096));
    const streamRel = sliceStr.indexOf("stream");

    if (streamRel !== -1) {
      const dict = sliceStr.slice(0, streamRel);
      let dataStart = bodyStart + streamRel + 6;
      if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2;
      else if (buffer[dataStart] === 0x0a || buffer[dataStart] === 0x0d) dataStart += 1;

      const lengthMatch = dict.match(/\/Length\s+(\d+)\b(?!\s+\d+\s+R)/);
      let dataEnd = -1;
      if (lengthMatch) {
        const declaredLen = parseInt(lengthMatch[1], 10);
        if (declaredLen >= 0 && dataStart + declaredLen <= endObjIdx) {
          const checkEnd = latin.slice(
            dataStart + declaredLen,
            Math.min(endObjIdx, dataStart + declaredLen + 16)
          );
          if (/^\s*endstream/.test(checkEnd)) {
            dataEnd = dataStart + declaredLen;
          }
        }
      }
      if (dataEnd === -1) {
        dataEnd = latin.lastIndexOf("endstream", endObjIdx);
      }
      if (dataEnd > dataStart) {
        let streamSlice = buffer.subarray(dataStart, dataEnd);
        // Trim trailing EOL added before endstream if we fell back to search
        if (!lengthMatch && streamSlice.length > 0) {
          let endTrim = streamSlice.length;
          if (streamSlice[endTrim - 1] === 0x0a) endTrim--;
          if (endTrim > 0 && streamSlice[endTrim - 1] === 0x0d) endTrim--;
          streamSlice = streamSlice.subarray(0, endTrim);
        }
        objs.set(objNum, { objNum, dict, streamRaw: streamSlice });
        continue;
      }
    }

    const dict = latin.slice(bodyStart, Math.min(endObjIdx, bodyStart + 8192));
    objs.set(objNum, { objNum, dict, streamRaw: null });
  }

  return objs;
}

/**
 * Accurately detects PDF page count for PDF 1.0–2.0 files:
 * - Reads `/Type /Pages` root `/Count N` (both key orderings)
 * - Falls back to counting `/Type /Page` entries including inside compressed `/ObjStm` streams
 */
export function detectPdfPageCount(buffer: Buffer): number {
  const latin = buffer.toString("latin1");
  let bestTreeCount = 0;

  // Match /Type /Pages ... /Count N (within the same dictionary)
  const pagesDictRe1 = /\/Type\s*\/Pages\b[^<>]*?\/Count\s+(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = pagesDictRe1.exec(latin)) !== null) {
    const c = parseInt(m[1], 10);
    if (c > bestTreeCount && c < 10000) bestTreeCount = c;
  }

  // Match /Count N ... /Type /Pages (reversed key order)
  const pagesDictRe2 = /\/Count\s+(\d+)[^<>]*?\/Type\s*\/Pages\b/g;
  while ((m = pagesDictRe2.exec(latin)) !== null) {
    const c = parseInt(m[1], 10);
    if (c > bestTreeCount && c < 10000) bestTreeCount = c;
  }

  if (bestTreeCount > 0) return bestTreeCount;

  // Uncompressed /Type /Page count
  const rawPageMatches = latin.match(/\/Type\s*\/Page\b(?!s)/g);
  let counted = rawPageMatches ? rawPageMatches.length : 0;

  // Also inspect compressed PDF 1.5+ object streams (/ObjStm) if needed
  let pos = 0;
  let objStmCount = 0;
  while (pos < buffer.length && objStmCount < 60) {
    const idx = latin.indexOf("/ObjStm", pos);
    if (idx === -1) break;
    const streamIdx = latin.indexOf("stream", idx);
    if (streamIdx === -1 || streamIdx - idx > 400) {
      pos = idx + 7;
      continue;
    }
    let dataStart = streamIdx + 6;
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buffer[dataStart] === 0x0a || buffer[dataStart] === 0x0d) dataStart += 1;
    const endIdx = buffer.indexOf("endstream", dataStart, "latin1");
    if (endIdx === -1) break;

    objStmCount += 1;
    const inflated = inflateSafely(buffer.subarray(dataStart, endIdx));
    if (inflated) {
      const s = inflated.toString("latin1");
      const m1 = s.match(/\/Type\s*\/Pages\b[^<>]*?\/Count\s+(\d+)/g);
      if (m1) {
        for (const hit of m1) {
          const cm = hit.match(/\/Count\s+(\d+)/);
          if (cm) {
            const c = parseInt(cm[1], 10);
            if (c > bestTreeCount && c < 10000) bestTreeCount = c;
          }
        }
      }
      const m2 = s.match(/\/Count\s+(\d+)[^<>]*?\/Type\s*\/Pages\b/g);
      if (m2) {
        for (const hit of m2) {
          const cm = hit.match(/\/Count\s+(\d+)/);
          if (cm) {
            const c = parseInt(cm[1], 10);
            if (c > bestTreeCount && c < 10000) bestTreeCount = c;
          }
        }
      }
      const pHits = s.match(/\/Type\s*\/Page\b(?!s)/g);
      if (pHits) counted += pHits.length;
    }
    pos = endIdx + 9;
  }

  return Math.max(1, bestTreeCount || counted || 1);
}

/**
 * Extracts embedded raster images / diagrams from a PDF using pure Node.js:
 * - Collects and skips all `/SMask N 0 R` alpha mask objects so fake images are never emitted
 * - Maps `/Type /Page` -> `/Resources /XObject` refs to order images by page number
 * - Extracts `/DCTDecode` JPEGs directly (handles single filter or `[/FlateDecode /DCTDecode]`)
 * - Encodes 8-bit `/FlateDecode` `/DeviceRGB` & `/DeviceGray` images (with PNG Predictor 10–15) to PNG
 * - Enforces cumulative byte budget `maxTotalBytes` so 100-page PDFs stay memory/payload safe
 */
export function extractPdfImagesPureNode(
  buffer: Buffer,
  maxImages = 100,
  maxSingleBytes = 1_800_000,
  maxTotalBytes = 16_000_000
): ExtractedPdfImage[] {
  const objs = parsePdfIndirectObjects(buffer);
  if (objs.size === 0) return [];

  // Step 1: Collect all /SMask object references to exclude alpha masks
  const smaskObjNums = new Set<number>();
  for (const entry of objs.values()) {
    const smaskMatch = entry.dict.match(/\/SMask\s+(\d+)\s+\d+\s+R/);
    if (smaskMatch) {
      smaskObjNums.add(parseInt(smaskMatch[1], 10));
    }
  }

  // Step 2: Map image object numbers to their page number
  const objToPage = new Map<number, number>();
  let pageCounter = 0;

  const extractXObjectRefs = (dictStr: string): number[] => {
    const refs: number[] = [];
    const inlineXObj = dictStr.match(/\/XObject\s*<<([\s\S]*?)>>/);
    if (inlineXObj) {
      const refRe = /(\d+)\s+\d+\s+R/g;
      let rm: RegExpExecArray | null;
      while ((rm = refRe.exec(inlineXObj[1])) !== null) {
        refs.push(parseInt(rm[1], 10));
      }
    }
    const indirectXObj = dictStr.match(/\/XObject\s+(\d+)\s+\d+\s+R/);
    if (indirectXObj) {
      const target = objs.get(parseInt(indirectXObj[1], 10));
      if (target) {
        const refRe = /(\d+)\s+\d+\s+R/g;
        let rm: RegExpExecArray | null;
        while ((rm = refRe.exec(target.dict)) !== null) {
          refs.push(parseInt(rm[1], 10));
        }
      }
    }
    return refs;
  };

  for (const entry of objs.values()) {
    if (/\/Type\s*\/Page\b(?!s)/.test(entry.dict)) {
      pageCounter += 1;
      let resDict = entry.dict;
      const indirectRes = entry.dict.match(/\/Resources\s+(\d+)\s+\d+\s+R/);
      if (indirectRes) {
        const resObj = objs.get(parseInt(indirectRes[1], 10));
        if (resObj) resDict = resObj.dict;
      }
      const xRefs = extractXObjectRefs(resDict);
      for (const ref of xRefs) {
        if (!objToPage.has(ref)) objToPage.set(ref, pageCounter);
      }
    }
  }

  // Step 3: Extract valid raster images
  const candidates: Array<Omit<ExtractedPdfImage, "index"> & { objNum: number }> = [];

  for (const entry of objs.values()) {
    if (smaskObjNums.has(entry.objNum)) continue;
    if (!entry.streamRaw || entry.streamRaw.length === 0) continue;
    if (!/\/Subtype\s*\/Image\b/.test(entry.dict)) continue;

    const wMatch = entry.dict.match(/\/Width\s+(\d+)/);
    const hMatch = entry.dict.match(/\/Height\s+(\d+)/);
    const width = wMatch ? parseInt(wMatch[1], 10) : 0;
    const height = hMatch ? parseInt(hMatch[1], 10) : 0;
    if (width < 60 || height < 60) continue;

    const filters = parsePdfFilters(entry.dict);
    const pageNumber = objToPage.get(entry.objNum) || 9999;

    // JPEG (/DCTDecode) or Flate-wrapped JPEG
    if (filters.includes("DCTDecode")) {
      let jpegBuf: Buffer | null = entry.streamRaw;
      if (filters[0] === "FlateDecode") {
        jpegBuf = inflateSafely(entry.streamRaw);
      }
      if (!jpegBuf || jpegBuf.length < 1500 || jpegBuf.length > maxSingleBytes) continue;
      if (jpegBuf[0] !== 0xff || jpegBuf[1] !== 0xd8) continue;

      candidates.push({
        objNum: entry.objNum,
        pageNumber,
        mimeType: "image/jpeg",
        dataUri: `data:image/jpeg;base64,${jpegBuf.toString("base64")}`,
        width,
        height,
        byteLength: jpegBuf.length,
      });
      continue;
    }

    // FlateDecode RGB / Grayscale (8 bpc) -> PNG
    if (filters.length === 1 && filters[0] === "FlateDecode") {
      const bpcMatch = entry.dict.match(/\/BitsPerComponent\s+(\d+)/);
      const bpc = bpcMatch ? parseInt(bpcMatch[1], 10) : 8;
      if (bpc !== 8) continue;

      const isRgb = /\/DeviceRGB\b/.test(entry.dict);
      const isGray = /\/DeviceGray\b/.test(entry.dict);
      if (!isRgb && !isGray) continue;

      const channels: 1 | 3 = isRgb ? 3 : 1;
      const inflated = inflateSafely(entry.streamRaw);
      if (!inflated) continue;

      const expectedRaw = width * height * channels;
      let pixels: Buffer | null = null;
      const predMatch = entry.dict.match(/\/Predictor\s+(\d+)/);
      const predictor = predMatch ? parseInt(predMatch[1], 10) : 1;

      if (predictor >= 10 && inflated.length >= (width * channels + 1) * height) {
        pixels = unfilterPngRows(inflated, width, height, channels);
      } else if (inflated.length >= expectedRaw) {
        pixels = inflated.subarray(0, expectedRaw);
      }
      if (!pixels) continue;

      const pngBuf = encodeRawPixelsToPng(pixels, width, height, channels);
      const minBytes = width >= 150 && height >= 100 ? 600 : 1500;
      if (pngBuf.length < minBytes || pngBuf.length > maxSingleBytes) continue;

      candidates.push({
        objNum: entry.objNum,
        pageNumber,
        mimeType: "image/png",
        dataUri: `data:image/png;base64,${pngBuf.toString("base64")}`,
        width,
        height,
        byteLength: pngBuf.length,
      });
    }
  }

  candidates.sort((a, b) =>
    a.pageNumber !== b.pageNumber ? a.pageNumber - b.pageNumber : a.objNum - b.objNum
  );

  const selected: ExtractedPdfImage[] = [];
  let totalBytes = 0;
  for (let idx = 0; idx < candidates.length && selected.length < maxImages; idx++) {
    const c = candidates[idx];
    if (totalBytes + c.byteLength > maxTotalBytes) break;
    totalBytes += c.byteLength;
    selected.push({
      index: selected.length + 1,
      pageNumber: c.pageNumber === 9999 ? selected.length + 1 : c.pageNumber,
      mimeType: c.mimeType,
      dataUri: c.dataUri,
      width: c.width,
      height: c.height,
      byteLength: c.byteLength,
    });
  }
  return selected;
}

function decodePdfHexString(hexRaw: string): string {
  const clean = hexRaw.replace(/[^0-9a-fA-F]/g, "");
  if (clean.length < 2) return "";
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const buf = Buffer.from(padded, "hex");
  // UTF-16BE BOM (FE FF)
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < buf.length; i += 2) {
      out += String.fromCharCode((buf[i] << 8) | buf[i + 1]);
    }
    return out;
  }
  return buf.toString("latin1");
}

/**
 * Pure Node.js PDF text extractor (decompressed FlateDecode streams, Tj / TJ operators,
 * literal (...) and hex <...> strings incl. UTF-16BE, kerning spaces & Td/T* newlines).
 */
export function extractPdfTextPureNode(buffer: Buffer): { text: string; pages: number } {
  const pages = detectPdfPageCount(buffer);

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
      // Extract literal strings, hex strings, TJ kerning numbers, and line breaks cleanly
      const tokenRegex =
        /\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9a-fA-F\s]{2,})>|(-?\d+(?:\.\d+)?)\s*(?=[(\[<])|\b(T\*|TD|Td|Tm)\b/g;
      let tMatch: RegExpExecArray | null;
      const lineParts: string[] = [];
      while ((tMatch = tokenRegex.exec(block)) !== null) {
        if (tMatch[1] !== undefined) {
          const decoded = decodePdfString(tMatch[1]);
          if (decoded && /[\x20-\x7E\u00A0-\u024F]/.test(decoded)) {
            lineParts.push(decoded);
          }
        } else if (tMatch[2] !== undefined) {
          const decoded = decodePdfHexString(tMatch[2]);
          if (decoded && /[\x20-\x7E\u00A0-\u024F]/.test(decoded)) {
            lineParts.push(decoded);
          }
        } else if (tMatch[3] !== undefined) {
          // Large negative kerning inside TJ arrays represents word spacing
          const kern = parseFloat(tMatch[3]);
          if (kern <= -140 && lineParts.length > 0 && !lineParts[lineParts.length - 1].endsWith(" ")) {
            lineParts.push(" ");
          }
        } else if (tMatch[4] === "T*" || tMatch[4] === "Td" || tMatch[4] === "TD" || tMatch[4] === "Tm") {
          if (lineParts.length > 0) {
            chunks.push(lineParts.join(""));
            lineParts.length = 0;
          }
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
    const dictBefore = buffer.subarray(Math.max(0, streamIdx - 320), streamIdx).toString("latin1");

    if (/\/FlateDecode/.test(dictBefore) && !/\/Subtype\s*\/Image\b/.test(dictBefore)) {
      const inflated = inflateSafely(rawSlice);
      if (inflated) {
        extractTextFromStream(inflated.toString("latin1"));
      }
    } else if (!/\/DCTDecode|\/JPXDecode|\/CCITTFaxDecode|\/Subtype\s*\/Image\b/.test(dictBefore)) {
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
 * Injects extracted PDF raster diagrams directly above matching `**[Figure N ...]**`
 * or `Figure N:` captions in extracted Markdown. Appends any unmatched images cleanly.
 */
export function injectPdfImagesIntoMarkdown(
  markdown: string,
  images: ExtractedPdfImage[]
): { markdown: string; injectedCount: number } {
  if (!images || images.length === 0) {
    return { markdown, injectedCount: 0 };
  }

  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const used = new Set<number>();
  let injectedCount = 0;
  const outLines: string[] = [];

  const figMarkerRe = /^\s*(?:\*{0,2}\[\s*)?(?:figure|fig\.?)\s*(\d+)\b/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(figMarkerRe);
    if (match) {
      const figNum = parseInt(match[1], 10);
      const imgIdx = images.findIndex(
        (img, k) => !used.has(k) && img.index === figNum
      );
      const fallbackIdx =
        imgIdx !== -1
          ? imgIdx
          : images.findIndex((_, k) => !used.has(k));

      // Check previous non-empty line isn't already an image
      let prevNonEmpty = "";
      for (let p = outLines.length - 1; p >= 0; p--) {
        if (outLines[p].trim()) {
          prevNonEmpty = outLines[p].trim();
          break;
        }
      }

      if (fallbackIdx !== -1 && !prevNonEmpty.startsWith("![")) {
        used.add(fallbackIdx);
        injectedCount += 1;
        outLines.push(`![Figure ${images[fallbackIdx].index}](${images[fallbackIdx].dataUri})`);
        outLines.push("");
      }
    }
    outLines.push(line);
  }

  // Append any remaining unmatched extracted figures so zero diagrams are ever dropped
  const leftovers = images.filter((_, k) => !used.has(k));
  if (leftovers.length > 0) {
    outLines.push("");
    outLines.push("## Extracted Figures");
    for (const img of leftovers) {
      outLines.push("");
      outLines.push(`![Figure ${img.index}](${img.dataUri})`);
      injectedCount += 1;
    }
  }

  return { markdown: outLines.join("\n"), injectedCount };
}

/**
 * Parses true pixel dimensions from a PNG, JPEG, GIF, or WebP buffer
 * so exported Word (.docx) drawings keep exact original aspect ratios.
 */
export function getImageDimensionsFromBuffer(
  buf: Buffer,
  ext: string
): { width: number; height: number } | null {
  const fmt = ext.toLowerCase();
  if (!buf || buf.length < 16) return null;

  // PNG
  if (fmt === "png" || (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)) {
    if (buf.length >= 24) {
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      if (width > 0 && height > 0) return { width, height };
    }
    return null;
  }

  // GIF
  if (fmt === "gif" || buf.subarray(0, 3).toString("ascii") === "GIF") {
    if (buf.length >= 10) {
      const width = buf.readUInt16LE(6);
      const height = buf.readUInt16LE(8);
      if (width > 0 && height > 0) return { width, height };
    }
    return null;
  }

  // JPEG
  if (fmt === "jpeg" || fmt === "jpg" || (buf[0] === 0xff && buf[1] === 0xd8)) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buf[offset + 1];
      offset += 2;
      if (marker === 0xd8 || marker === 0xd9) continue;
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > buf.length) break;
      const segLen = buf.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > buf.length) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 7 <= buf.length) {
        const height = buf.readUInt16BE(offset + 3);
        const width = buf.readUInt16BE(offset + 5);
        if (width > 0 && height > 0) return { width, height };
      }
      offset += segLen;
    }
    return null;
  }

  // WebP
  if (fmt === "webp" && buf.length >= 30 && buf.subarray(0, 4).toString("ascii") === "RIFF") {
    const chunk = buf.subarray(12, 16).toString("ascii");
    if (chunk === "VP8X" && buf.length >= 30) {
      const w = 1 + buf.readUIntLE(24, 3);
      const h = 1 + buf.readUIntLE(27, 3);
      if (w > 0 && h > 0) return { width: w, height: h };
    }
  }

  return null;
}

/**
 * Counts GFM Markdown tables in a document.
 */
export function countMarkdownTables(markdown: string): number {
  const lines = (markdown || "").replace(/\r\n/g, "\n").split("\n");
  let count = 0;
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].trim().startsWith("|") && /^\|[\s\-:|]+\|$/.test(lines[i + 1].trim())) {
      count += 1;
      i += 1;
      while (i < lines.length && lines[i].trim().startsWith("|")) i += 1;
    }
  }
  return count;
}
