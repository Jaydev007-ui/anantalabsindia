// Chetak 1.2 — Node.js Lossless In-Place OOXML Surgery Engine for Word (.docx) Files
// Delegates pure XML scanning, vaulting & patching to ./chetakDocxXmlCore so Node & Browser share 100% identical logic.

import zlib from "zlib";
import {
  MAX_DOCX_PAGES,
  TopLevelBodyElement,
  DocxProseParagraph,
  DocxExtractedStructure,
  scanTopLevelBodyElements,
  extractDocxStructureFromXml,
  patchDocumentXmlLossless,
} from "./chetakDocxXmlCore";

export {
  MAX_DOCX_PAGES,
  scanTopLevelBodyElements,
  type TopLevelBodyElement,
  type DocxProseParagraph,
  type DocxExtractedStructure,
};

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

const MAX_SINGLE_ENTRY_UNCOMPRESSED_BYTES = 18 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 60 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 1000;
const MAX_XML_EXPANSION_RATIO = 150;

/**
 * Unzips all entries from a ZIP buffer using the Central Directory
 * with strict ZIP-bomb protection (entry count, maxOutputLength, total size & ratio checks).
 */
export function readZipArchiveEntries(buffer: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let totalUncompressedBytes = 0;
  let eocdOffset = -1;
  const minEocd = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minEocd; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  const safeInflate = (fileName: string, slice: Buffer, method: number, declaredUncomp: number): Buffer | null => {
    if (declaredUncomp > MAX_SINGLE_ENTRY_UNCOMPRESSED_BYTES) {
      throw new Error(`ZIP entry exceeds safe size limit: ${fileName}`);
    }
    const isXml = /\.(?:xml|rels)$/i.test(fileName);
    if (
      isXml &&
      declaredUncomp > 1024 * 1024 &&
      slice.length > 0 &&
      declaredUncomp / slice.length > MAX_XML_EXPANSION_RATIO
    ) {
      throw new Error(`Suspicious ZIP compression ratio detected in ${fileName}`);
    }
    const raw =
      method === 8
        ? zlib.inflateRawSync(slice, { maxOutputLength: MAX_SINGLE_ENTRY_UNCOMPRESSED_BYTES })
        : Buffer.from(slice);
    totalUncompressedBytes += raw.length;
    if (totalUncompressedBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error("DOCX archive exceeds maximum allowed uncompressed size.");
    }
    return raw;
  };

  if (eocdOffset !== -1) {
    const cdSize = buffer.readUInt32LE(eocdOffset + 12);
    const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
    let pos = cdOffset;
    const cdEnd = Math.min(buffer.length, cdOffset + cdSize);

    while (pos + 46 <= cdEnd && buffer.readUInt32LE(pos) === 0x02014b50) {
      if (entries.size >= MAX_ZIP_ENTRIES) {
        throw new Error("DOCX archive contains too many entries.");
      }
      const compressionMethod = buffer.readUInt16LE(pos + 10);
      const compressedSize = buffer.readUInt32LE(pos + 20);
      const uncompressedSize = buffer.readUInt32LE(pos + 24);
      const nameLen = buffer.readUInt16LE(pos + 28);
      const extraLen = buffer.readUInt16LE(pos + 30);
      const commentLen = buffer.readUInt16LE(pos + 32);
      const localHeaderOffset = buffer.readUInt32LE(pos + 42);
      const fileName = buffer.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");

      if (uncompressedSize === 0 && compressedSize === 0) {
        entries.set(fileName, Buffer.alloc(0));
      } else if (
        localHeaderOffset + 30 <= buffer.length &&
        buffer.readUInt32LE(localHeaderOffset) === 0x04034b50
      ) {
        const lNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
        const lExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
        const dataEnd = Math.min(buffer.length, dataStart + compressedSize);
        if (compressedSize > 0 && dataEnd > dataStart) {
          const slice = buffer.subarray(dataStart, dataEnd);
          try {
            const raw = safeInflate(fileName, slice, compressionMethod, uncompressedSize);
            if (raw) entries.set(fileName, raw);
          } catch (err) {
            if (err instanceof Error && /safe size limit|compression ratio|maximum allowed|too many entries/i.test(err.message)) {
              throw err;
            }
            // Skip corrupted non-critical entry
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
    if (entries.size >= MAX_ZIP_ENTRIES) {
      throw new Error("DOCX archive contains too many entries.");
    }
    const compressionMethod = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const uncompressedSize = buffer.readUInt32LE(offset + 22);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const fileName = buffer.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const dataStart = nameStart + nameLen + extraLen;
    if (compressedSize === 0) {
      entries.set(fileName, Buffer.alloc(0));
    } else if (dataStart + compressedSize <= buffer.length) {
      const slice = buffer.subarray(dataStart, dataStart + compressedSize);
      try {
        const raw = safeInflate(fileName, slice, compressionMethod, uncompressedSize);
        if (raw) entries.set(fileName, raw);
      } catch (err) {
        if (err instanceof Error && /safe size limit|compression ratio|maximum allowed|too many entries/i.test(err.message)) {
          throw err;
        }
      }
    }
    offset = dataStart + Math.max(compressedSize, 1);
  }
  return entries;
}

const ALREADY_COMPRESSED_EXT_RE = /\.(?:png|jpe?g|webp|gif|zip|mp4|mp3|woff2)$/i;

/**
 * Rebuilds a standards-compliant ZIP archive from a Map of entries,
 * setting UTF-8 filename flag (0x0800) and preserving binary media entries byte-for-byte.
 */
export function createZipArchiveBuffer(entries: Map<string, Buffer>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [name, raw] of entries.entries()) {
    const nameBuf = Buffer.from(name, "utf8");
    const useStore = raw.length === 0 || ALREADY_COMPRESSED_EXT_RE.test(name);
    const method = useStore ? 0 : 8;
    const payload = useStore ? raw : zlib.deflateRawSync(raw);
    const crc = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.size, 8);
  eocd.writeUInt16LE(entries.size, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

const DEFAULT_MAX_INLINE_IMAGES = 100;
const MAX_SINGLE_IMAGE_BYTES = 1_800_000;
const DEFAULT_MAX_TOTAL_PREVIEW_IMAGE_BYTES = 16_000_000;

/**
 * Extracts rich Markdown preview AND exact top-level eligible prose paragraph IDs (`D0`, `D1`, ...)
 * from a `.docx` buffer on the Node.js server.
 */
export function extractDocxPreservedStructure(
  buffer: Buffer,
  options?: {
    maxInlineImages?: number;
    maxTotalPreviewImageBytes?: number;
  }
): DocxExtractedStructure {
  const maxInlineImages = options?.maxInlineImages ?? DEFAULT_MAX_INLINE_IMAGES;
  const maxTotalPreviewImageBytes =
    options?.maxTotalPreviewImageBytes ?? DEFAULT_MAX_TOTAL_PREVIEW_IMAGE_BYTES;

  const entries = readZipArchiveEntries(buffer);
  const docBuf = entries.get("word/document.xml");
  if (!docBuf) {
    return {
      text: "",
      pages: 1,
      actualPages: 1,
      wordCount: 0,
      imageCount: 0,
      tableCount: 0,
      drawingCount: 0,
      equationCount: 0,
      proseParagraphs: [],
      previewBlocks: [],
      inlineXmlDisplayMap: {},
    };
  }

  const documentXml = docBuf.toString("utf8");
  const relsXml = entries.get("word/_rels/document.xml.rels")?.toString("utf8") ?? null;
  const appXml = entries.get("docProps/app.xml")?.toString("utf8") ?? null;

  let totalImagesExtracted = 0;
  let totalPreviewImageBytes = 0;

  return extractDocxStructureFromXml({
    documentXml,
    relsXml,
    appXml,
    resolveImageUrl: (mediaPath, mime) => {
      const imgBuf = entries.get(mediaPath);
      if (!imgBuf || imgBuf.length === 0 || imgBuf.length > MAX_SINGLE_IMAGE_BYTES) return null;
      if (totalImagesExtracted >= maxInlineImages) return null;
      if (totalPreviewImageBytes + imgBuf.length > maxTotalPreviewImageBytes) return null;
      totalImagesExtracted++;
      totalPreviewImageBytes += imgBuf.length;
      return `data:${mime};base64,${imgBuf.toString("base64")}`;
    },
  });
}

export interface DocxLosslessPatchResult {
  buffer: Buffer;
  patchedParagraphs: number;
  skippedParagraphs: number;
  tablesPreserved: number;
  drawingsPreserved: number;
  equationsPreserved: number;
}

/**
 * Performs 100% lossless in-place OOXML surgery on an uploaded `.docx` buffer on the Node.js server.
 */
export function patchDocxLossless(
  originalBuffer: Buffer,
  rewrittenMap: Record<string, string>
): DocxLosslessPatchResult {
  const entries = readZipArchiveEntries(originalBuffer);
  const docBuf = entries.get("word/document.xml");
  if (!docBuf) {
    throw new Error("Invalid .docx archive: missing word/document.xml");
  }

  const result = patchDocumentXmlLossless(docBuf.toString("utf8"), rewrittenMap);
  entries.set("word/document.xml", Buffer.from(result.documentXml, "utf8"));

  return {
    buffer: createZipArchiveBuffer(entries),
    patchedParagraphs: result.patchedParagraphs,
    skippedParagraphs: result.skippedParagraphs,
    tablesPreserved: result.tablesPreserved,
    drawingsPreserved: result.drawingsPreserved,
    equationsPreserved: result.equationsPreserved,
  };
}
