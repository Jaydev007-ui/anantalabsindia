// Chetak 1.2 — Browser-Native Lossless .docx Extractor, Patcher & PDF Page Counter
// Uses standard Web DecompressionStream / CompressionStream ("deflate-raw") with zero external deps.
// Eliminates Vercel's 4.5 MB request/response payload limit for 50–100+ page Word papers (e.g. 18–100 MB .docx)!

import {
  DocxExtractedStructure,
  extractDocxStructureFromXml,
  mimeFromImagePath,
  patchDocumentXmlLossless,
} from "./chetakDocxXmlCore";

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

function crc32Bytes(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function canRunBrowserDocxEngine(): boolean {
  return (
    typeof DecompressionStream !== "undefined" &&
    typeof CompressionStream !== "undefined" &&
    typeof TextDecoder !== "undefined" &&
    typeof TextEncoder !== "undefined"
  );
}

interface RawZipCentralEntry {
  name: string;
  nameBytes: Uint8Array;
  versionMadeBy: number;
  versionNeeded: number;
  flags: number;
  method: number;
  modTime: number;
  modDate: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  diskNumberStart: number;
  internalAttrs: number;
  externalAttrs: number;
  rawData: Uint8Array;
}

function parseZipCentralDirectory(bytes: Uint8Array): RawZipCentralEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder("utf-8");

  let eocdOffset = -1;
  const minEocd = Math.max(0, bytes.byteLength - 65557);
  for (let i = bytes.byteLength - 22; i >= minEocd; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Invalid .docx archive: missing ZIP End of Central Directory.");
  }

  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const cdEnd = Math.min(bytes.byteLength, cdOffset + cdSize);

  const entries: RawZipCentralEntry[] = [];
  let pos = cdOffset;

  while (pos + 46 <= cdEnd && view.getUint32(pos, true) === 0x02014b50) {
    const versionMadeBy = view.getUint16(pos + 4, true);
    const versionNeeded = view.getUint16(pos + 6, true);
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const modTime = view.getUint16(pos + 12, true);
    const modDate = view.getUint16(pos + 14, true);
    const crc = view.getUint32(pos + 16, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const diskNumberStart = view.getUint16(pos + 34, true);
    const internalAttrs = view.getUint16(pos + 36, true);
    const externalAttrs = view.getUint32(pos + 38, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    const nameBytes = bytes.slice(pos + 46, pos + 46 + nameLen);
    const name = decoder.decode(nameBytes);

    let rawData: Uint8Array = new Uint8Array(0);
    if (compressedSize > 0 && localHeaderOffset + 30 <= bytes.byteLength) {
      if (view.getUint32(localHeaderOffset, true) === 0x04034b50) {
        const lNameLen = view.getUint16(localHeaderOffset + 26, true);
        const lExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
        const dataEnd = Math.min(bytes.byteLength, dataStart + compressedSize);
        if (dataEnd > dataStart) {
          rawData = bytes.subarray(dataStart, dataEnd);
        }
      }
    }

    entries.push({
      name,
      nameBytes,
      versionMadeBy,
      versionNeeded,
      flags,
      method,
      modTime,
      modDate,
      crc32: crc,
      compressedSize,
      uncompressedSize,
      diskNumberStart,
      internalAttrs,
      externalAttrs,
      rawData,
    });

    pos += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

async function readStreamToBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function inflateRawDeflate(compressed: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  // Start reading concurrently with writing to prevent WebStream backpressure deadlock on large XML/media!
  const readPromise = readStreamToBytes(ds.readable);
  const writePromise = writer.write(copy).then(() => writer.close());
  const [, result] = await Promise.all([writePromise, readPromise]);
  return result;
}

async function deflateRawBytes(raw: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate-raw");
  const writer = cs.writable.getWriter();
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  const readPromise = readStreamToBytes(cs.readable);
  const writePromise = writer.write(copy).then(() => writer.close());
  const [, result] = await Promise.all([writePromise, readPromise]);
  return result;
}

async function inflateEntryBytes(entry: RawZipCentralEntry): Promise<Uint8Array> {
  if (entry.uncompressedSize === 0 && entry.compressedSize === 0) {
    return new Uint8Array(0);
  }
  if (entry.method === 0) {
    return entry.rawData;
  }
  if (entry.method === 8) {
    return inflateRawDeflate(entry.rawData);
  }
  throw new Error(`Unsupported ZIP compression method ${entry.method} in ${entry.name}`);
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Extracts a `.docx` file of ANY size (50–100+ pages, 18–100+ MB) directly in the browser!
 * Resolves ALL embedded media figures via lightweight `blob:` URLs (zero server upload, zero base64 bloat).
 */
export async function extractDocxFromBytesBrowser(
  bytes: Uint8Array,
  options?: {
    createObjectUrl?: (imgBytes: Uint8Array, mime: string) => string;
  }
): Promise<DocxExtractedStructure & { objectUrls: string[] }> {
  const entries = parseZipCentralDirectory(bytes);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const decoder = new TextDecoder("utf-8");

  const docEntry = byName.get("word/document.xml");
  if (!docEntry) {
    throw new Error("Invalid .docx archive: missing word/document.xml");
  }
  const documentXml = decoder.decode(await inflateEntryBytes(docEntry));

  const relsEntry = byName.get("word/_rels/document.xml.rels");
  const relsXml = relsEntry ? decoder.decode(await inflateEntryBytes(relsEntry)) : null;

  const appEntry = byName.get("docProps/app.xml");
  const appXml = appEntry ? decoder.decode(await inflateEntryBytes(appEntry)) : null;

  const mediaUrlCache = new Map<string, string>();
  const objectUrls: string[] = [];

  // Pre-inflate media files referenced in word/_rels/document.xml.rels so resolveImageUrl stays synchronous
  if (relsXml) {
    const targetRe = /\bTarget="([^"]+)"/g;
    let m: RegExpExecArray | null;
    const seenPaths = new Set<string>();
    while ((m = targetRe.exec(relsXml)) !== null) {
      const target = m[1].replace(/^\/+/, "");
      const mediaPath = target.startsWith("word/") ? target : `word/${target}`;
      if (seenPaths.has(mediaPath)) continue;
      seenPaths.add(mediaPath);
      const mime = mimeFromImagePath(mediaPath);
      if (!mime) continue;
      const entry = byName.get(mediaPath);
      if (!entry) continue;
      try {
        const imgBytes = await inflateEntryBytes(entry);
        if (imgBytes.byteLength === 0) continue;
        let url: string;
        if (options?.createObjectUrl) {
          url = options.createObjectUrl(imgBytes, mime);
        } else if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
          const blobBuf = imgBytes.slice().buffer as ArrayBuffer;
          url = URL.createObjectURL(new Blob([blobBuf], { type: mime }));
          objectUrls.push(url);
        } else {
          url = `data:${mime};base64,${uint8ToBase64(imgBytes)}`;
        }
        mediaUrlCache.set(mediaPath, url);
      } catch {
        // Skip unreadable media entry without aborting text extraction
      }
    }
  }

  const structure = extractDocxStructureFromXml({
    documentXml,
    relsXml,
    appXml,
    resolveImageUrl: (mediaPath) => mediaUrlCache.get(mediaPath) ?? null,
  });

  return { ...structure, objectUrls };
}

/**
 * Performs 100% lossless in-place OOXML surgery directly in the browser:
 * - Re-deflates ONLY the patched `word/document.xml`
 * - Copies EVERY other ZIP entry (`word/media/*`, `word/charts/*`, `word/styles.xml`, headers,
 *   footers, rels, etc.) byte-for-byte with original raw compressed bytes, CRC32 & compression method!
 */
export async function patchDocxBytesBrowser(
  originalBytes: Uint8Array,
  rewrittenMap: Record<string, string>
): Promise<{
  bytes: Uint8Array;
  patchedParagraphs: number;
  skippedParagraphs: number;
  tablesPreserved: number;
  drawingsPreserved: number;
  equationsPreserved: number;
}> {
  const entries = parseZipCentralDirectory(originalBytes);
  const docEntry = entries.find((e) => e.name === "word/document.xml");
  if (!docEntry) {
    throw new Error("Invalid .docx archive: missing word/document.xml");
  }

  const decoder = new TextDecoder("utf-8");
  const encoder = new TextEncoder();

  const originalDocXml = decoder.decode(await inflateEntryBytes(docEntry));
  const patched = patchDocumentXmlLossless(originalDocXml, rewrittenMap);
  const newDocRaw = encoder.encode(patched.documentXml);
  const newDocCompressed = await deflateRawBytes(newDocRaw);
  const newDocCrc = crc32Bytes(newDocRaw);

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const isDocXml = entry.name === "word/document.xml";
    const method = isDocXml ? 8 : entry.method;
    const crc = isDocXml ? newDocCrc : entry.crc32;
    const payload = isDocXml ? newDocCompressed : entry.rawData;
    const compSize = payload.byteLength;
    const uncompSize = isDocXml ? newDocRaw.byteLength : entry.uncompressedSize;
    // Clear Data Descriptor flag (bit 3 = 0x0008) because exact CRC & sizes are written in local header
    const flags = (isDocXml ? entry.flags | 0x0800 : entry.flags) & ~0x0008;

    const localHeader = new Uint8Array(30);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, isDocXml ? 20 : entry.versionNeeded, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, entry.modTime, true);
    lv.setUint16(12, entry.modDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, compSize, true);
    lv.setUint32(22, uncompSize, true);
    lv.setUint16(26, entry.nameBytes.byteLength, true);
    lv.setUint16(28, 0, true);

    localParts.push(localHeader, entry.nameBytes, payload);

    const centralHeader = new Uint8Array(46);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, entry.versionMadeBy, true);
    cv.setUint16(6, isDocXml ? 20 : entry.versionNeeded, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, entry.modTime, true);
    cv.setUint16(14, entry.modDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, compSize, true);
    cv.setUint32(24, uncompSize, true);
    cv.setUint16(28, entry.nameBytes.byteLength, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, entry.diskNumberStart, true);
    cv.setUint16(36, entry.internalAttrs, true);
    cv.setUint32(38, entry.externalAttrs, true);
    cv.setUint32(42, offset, true);

    centralParts.push(centralHeader, entry.nameBytes);
    offset += localHeader.byteLength + entry.nameBytes.byteLength + payload.byteLength;
  }

  let cdSize = 0;
  for (const p of centralParts) cdSize += p.byteLength;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  let totalLen = offset + cdSize + eocd.byteLength;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  out.set(eocd, pos);

  return {
    bytes: out,
    patchedParagraphs: patched.patchedParagraphs,
    skippedParagraphs: patched.skippedParagraphs,
    tablesPreserved: patched.tablesPreserved,
    drawingsPreserved: patched.drawingsPreserved,
    equationsPreserved: patched.equationsPreserved,
  };
}

/**
 * Lightweight browser-safe PDF page count detector for large PDFs (> 3.5 MB).
 */
export function detectPdfPageCountFromBytes(bytes: Uint8Array): number {
  // Decode bytes as latin1 cleanly in chunks to avoid giant string issues
  const maxScan = Math.min(bytes.byteLength, 24 * 1024 * 1024);
  const decoder = new TextDecoder("latin1");
  const text = decoder.decode(bytes.subarray(0, maxScan));

  let bestTreeCount = 0;
  const re1 = /\/Type\s*\/Pages\b[^<>]*?\/Count\s+(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = re1.exec(text)) !== null) {
    const c = parseInt(m[1], 10);
    if (c > bestTreeCount && c < 10000) bestTreeCount = c;
  }
  const re2 = /\/Count\s+(\d+)[^<>]*?\/Type\s*\/Pages\b/g;
  while ((m = re2.exec(text)) !== null) {
    const c = parseInt(m[1], 10);
    if (c > bestTreeCount && c < 10000) bestTreeCount = c;
  }
  if (bestTreeCount > 0) return bestTreeCount;

  const pageHits = text.match(/\/Type\s*\/Page\b(?!s)/g);
  return Math.max(1, pageHits ? pageHits.length : 1);
}
