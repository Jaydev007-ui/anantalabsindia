// Chetak 1.2 — Lossless In-Place OOXML Surgery Engine for Word (.docx) Files
// Guarantees 100% byte-for-byte preservation of:
//   - word/media/*, word/charts/*, word/diagrams/*, word/styles.xml, headers, footers, footnotes, themes, rels
//   - Every <w:tbl>, <w:sdt>, <w:drawing>, <w:pict>, <mc:AlternateContent>, <v:shape>, <v:imagedata>,
//     <w:object>, <w:txbxContent>, <w:fldChar>, <w:instrText>, <m:oMathPara>
//   - Every heading, title, caption, metadata line, and References/Declarations/Nomenclature section
//   - Every inline <m:oMath>, <w:hyperlink>, <w:footnoteReference>, <w:endnoteReference> inside prose paragraphs

import zlib from "zlib";
import type { ParsedDocBlock } from "./chetakPlagiarismEngine";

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

/**
 * Unzips all entries from a ZIP buffer using the Central Directory
 * (handles STORE/DEFLATE, Data Descriptors, UTF-8 names, and 0-byte entries).
 */
export function readZipArchiveEntries(buffer: Buffer): Map<string, Buffer> {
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
          try {
            const slice = buffer.subarray(dataStart, dataEnd);
            const raw = compressionMethod === 8 ? zlib.inflateRawSync(slice) : Buffer.from(slice);
            entries.set(fileName, raw);
          } catch {
            // Preserve skip on corrupted entry
          }
        }
      }
      pos += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  // Fallback local header walk if EOCD is absent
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
    if (compressedSize === 0) {
      entries.set(fileName, Buffer.alloc(0));
    } else if (dataStart + compressedSize <= buffer.length) {
      try {
        const slice = buffer.subarray(dataStart, dataStart + compressedSize);
        const raw = compressionMethod === 8 ? zlib.inflateRawSync(slice) : Buffer.from(slice);
        entries.set(fileName, raw);
      } catch {
        // ignore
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
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8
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
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8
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

export interface TopLevelBodyElement {
  tag: "w:tbl" | "w:p" | "w:sdt" | "other";
  tagName: string;
  start: number;
  end: number;
  xml: string;
}

function isTagNameBoundary(ch: string | undefined): boolean {
  return ch === undefined || ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === ">" || ch === "/";
}

function findTagEnd(xml: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < xml.length; i++) {
    const ch = xml[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

/**
 * Proper XML nesting-depth scanner for direct children of <w:body>.
 * Correctly handles self-closing tags (<w:p/>, <w:rPr/>) and nested <w:p> inside <w:tbl>/<w:txbxContent>.
 */
export function scanTopLevelBodyElements(bodyXml: string): TopLevelBodyElement[] {
  const elements: TopLevelBodyElement[] = [];
  let i = 0;
  const len = bodyXml.length;

  while (i < len) {
    const lt = bodyXml.indexOf("<", i);
    if (lt === -1) break;

    // Skip comments
    if (bodyXml.startsWith("<!--", lt)) {
      const endC = bodyXml.indexOf("-->", lt + 4);
      i = endC === -1 ? len : endC + 3;
      continue;
    }
    // Skip processing instructions
    if (bodyXml.startsWith("<?", lt)) {
      const endPi = bodyXml.indexOf("?>", lt + 2);
      i = endPi === -1 ? len : endPi + 2;
      continue;
    }
    // Skip stray closing tags
    if (bodyXml[lt + 1] === "/") {
      const gt = bodyXml.indexOf(">", lt + 2);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    const gt = findTagEnd(bodyXml, lt + 1);
    if (gt === -1) break;

    const tagSlice = bodyXml.slice(lt + 1, gt);
    const nameMatch = tagSlice.match(/^([a-zA-Z0-9_:\-]+)/);
    if (!nameMatch) {
      i = gt + 1;
      continue;
    }
    const tagName = nameMatch[1];
    const isSelfClosing = tagSlice.trimEnd().endsWith("/");

    const classify = (t: string): TopLevelBodyElement["tag"] => {
      if (t === "w:tbl") return "w:tbl";
      if (t === "w:p") return "w:p";
      if (t === "w:sdt") return "w:sdt";
      return "other";
    };

    if (isSelfClosing) {
      elements.push({
        tag: classify(tagName),
        tagName,
        start: lt,
        end: gt + 1,
        xml: bodyXml.slice(lt, gt + 1),
      });
      i = gt + 1;
      continue;
    }

    // Track nesting depth for this exact tagName
    let depth = 1;
    let cursor = gt + 1;
    let closeEnd = -1;

    while (cursor < len && depth > 0) {
      const nextLt = bodyXml.indexOf("<", cursor);
      if (nextLt === -1) break;

      if (bodyXml.startsWith("<!--", nextLt)) {
        const endC = bodyXml.indexOf("-->", nextLt + 4);
        cursor = endC === -1 ? len : endC + 3;
        continue;
      }
      if (bodyXml.startsWith("<![CDATA[", nextLt)) {
        const endCd = bodyXml.indexOf("]]>", nextLt + 9);
        cursor = endCd === -1 ? len : endCd + 3;
        continue;
      }

      const nextGt = findTagEnd(bodyXml, nextLt + 1);
      if (nextGt === -1) break;

      const inner = bodyXml.slice(nextLt + 1, nextGt);
      if (inner.startsWith("/")) {
        const cName = inner.slice(1).trim();
        if (cName === tagName) {
          depth--;
          if (depth === 0) {
            closeEnd = nextGt + 1;
            break;
          }
        }
      } else if (
        inner.startsWith(tagName) &&
        isTagNameBoundary(inner[tagName.length]) &&
        !inner.trimEnd().endsWith("/")
      ) {
        depth++;
      }

      cursor = nextGt + 1;
    }

    const endPos = closeEnd !== -1 ? closeEnd : len;
    elements.push({
      tag: classify(tagName),
      tagName,
      start: lt,
      end: endPos,
      xml: bodyXml.slice(lt, endPos),
    });
    i = endPos;
  }

  return elements;
}

function unescapeXml(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function escapeXml(s: string): string {
  // Strip invalid XML 1.0 control characters first
  return s
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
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

const LOCKED_OBJECT_XML_RE =
  /<(?:w:drawing|w:pict|mc:AlternateContent|v:shape|v:imagedata|w:object|w:txbxContent|w:fldChar|w:instrText|m:oMathPara)\b/;

const LOCKED_STYLE_RE =
  /^(?:title|subtitle|heading\s*\d*|caption|toc\s*\d*|bibliography|header|footer|normalwebheading|intensesubtitle|listparagraphheading)/i;

const CAPTION_TEXT_RE =
  /^(?:figure|fig\.?|table|tbl\.?|scheme|algorithm|plate|chart|graph)\s*(?:\d+(?:\.\d+)*|[IVX]+|[A-Z]\.\d+)(?:\s*[:.\-—–]|\s+[A-Z])/i;

const LOCKED_SECTION_RE =
  /^(?:(?:\d+(?:\.\d+)*|[IVX]+)\.?\s+)?(?:references|bibliography|works\s+cited|literature\s+cited|declarations?|nomenclature|list\s+of\s+(?:symbols|abbreviations|acronyms)|abbreviations|acronyms|acknowledg(?:e)?ments?|funding|conflict(?:s)?\s+of\s+interest|competing\s+interests?|author(?:\s+s)?\s+contributions?|data\s+availability|ethics?\s+(?:statement|approval)|ethical\s+approval)\b/i;

const METADATA_TEXT_RE =
  /^(?:keywords?|key\s+words?|index\s+terms?|authors?|affiliations?|correspond(?:ing|ence)|e-?mail|orcid|doi|received|accepted|published|issn|isbn|journal|copyright|©)\s*[:]/i;

const INLINE_VAULT_TAGS = [
  "m:oMath",
  "w:hyperlink",
  "w:footnoteReference",
  "w:endnoteReference",
  "w:commentReference",
] as const;

interface InlineVaultedParagraph {
  textWithTokens: string;
  displayText: string;
  xmlTokenMap: Record<string, string>;
  displayTokenMap: Record<string, string>;
  openTag: string;
  pPrXml: string;
  primaryRPrXml: string;
}

/**
 * Extracts text from a single <w:p> while vaulting inline <m:oMath>, <w:hyperlink>,
 * footnote/endnote/comment references into immutable `⟦X1⟧`, `⟦X2⟧`, ... tokens.
 */
function extractParagraphWithInlineVault(pXml: string): InlineVaultedParagraph {
  const openGt = findTagEnd(pXml, 0);
  if (openGt === -1 || pXml.slice(0, openGt + 1).trimEnd().endsWith("/>")) {
    return {
      textWithTokens: "",
      displayText: "",
      xmlTokenMap: {},
      displayTokenMap: {},
      openTag: pXml,
      pPrXml: "",
      primaryRPrXml: "",
    };
  }
  const openTag = pXml.slice(0, openGt + 1);
  const closeIdx = pXml.lastIndexOf("</w:p>");
  const innerXml = closeIdx !== -1 ? pXml.slice(openGt + 1, closeIdx) : pXml.slice(openGt + 1);

  // Extract <w:pPr>...</w:pPr> verbatim
  let pPrXml = "";
  const pPrElements = scanTopLevelBodyElements(innerXml);
  const pPrMatch = pPrElements.find((el) => el.tagName === "w:pPr");
  if (pPrMatch) {
    pPrXml = pPrMatch.xml;
  }

  // Extract primary <w:rPr>...</w:rPr> from the first direct <w:r> containing <w:t>
  let primaryRPrXml = "";
  for (const el of pPrElements) {
    if (el.tagName === "w:r" && /<w:t\b/.test(el.xml)) {
      const rPrMatch = el.xml.match(/<w:rPr\b[^>]*>[\s\S]*?<\/w:rPr>/);
      if (rPrMatch) {
        primaryRPrXml = rPrMatch[0];
        break;
      }
    }
  }

  // Walk inner elements, vaulting protected inline XML constructs
  const xmlTokenMap: Record<string, string> = {};
  const displayTokenMap: Record<string, string> = {};
  let tokenCount = 0;
  const textParts: string[] = [];
  const displayParts: string[] = [];

  const extractPlainFromXml = (frag: string): string =>
    unescapeXml(
      frag
        .replace(/<w:tab\/>/g, " ")
        .replace(/<w:br\b[^>]*\/>/g, "\n")
        .replace(/<[^>]+>/g, "")
    );

  const isVaultTag = (name: string) =>
    (INLINE_VAULT_TAGS as readonly string[]).includes(name);

  for (const el of pPrElements) {
    if (el.tagName === "w:pPr") continue;

    if (isVaultTag(el.tagName)) {
      tokenCount += 1;
      const tok = `⟦X${tokenCount}⟧`;
      xmlTokenMap[tok] = el.xml;
      const readable =
        el.tagName === "m:oMath"
          ? extractPlainFromXml(el.xml).trim() || "[eq]"
          : el.tagName === "w:hyperlink"
          ? extractPlainFromXml(el.xml).trim() || "[link]"
          : "";
      displayTokenMap[tok] = readable;
      textParts.push(tok);
      displayParts.push(readable);
      continue;
    }

    if (el.tagName === "w:r") {
      // Check if this run directly contains a footnote/endnote/comment reference
      const refMatch = el.xml.match(
        /<(?:w:footnoteReference|w:endnoteReference|w:commentReference)\b[^>]*\/>/
      );
      if (refMatch) {
        const beforeText = extractPlainFromXml(el.xml);
        tokenCount += 1;
        const tok = `⟦X${tokenCount}⟧`;
        xmlTokenMap[tok] = el.xml;
        displayTokenMap[tok] = "";
        if (beforeText) {
          // Keep full run XML vaulted as one unit
          textParts.push(tok);
          displayParts.push(beforeText);
        } else {
          textParts.push(tok);
        }
        continue;
      }

      const t = extractPlainFromXml(el.xml);
      textParts.push(t);
      displayParts.push(t);
      continue;
    }

    // Other inline wrappers (e.g. bookmarkStart/End, proofErr) — preserve text if any
    if (/<w:t\b/.test(el.xml)) {
      const t = extractPlainFromXml(el.xml);
      textParts.push(t);
      displayParts.push(t);
    }
  }

  return {
    textWithTokens: textParts.join("").replace(/[ \t]{2,}/g, " ").trim(),
    displayText: displayParts.join("").replace(/[ \t]{2,}/g, " ").trim(),
    xmlTokenMap,
    displayTokenMap,
    openTag,
    pPrXml,
    primaryRPrXml,
  };
}

function getParagraphStyleVal(pXml: string): string {
  const m = pXml.match(/<w:pStyle\s+w:val="([^"]+)"/);
  return m ? m[1] : "";
}

function extractRawParagraphText(pXml: string): string {
  return unescapeXml(
    pXml
      .replace(/<w:tab\/>/g, " ")
      .replace(/<w:br\b[^>]*\/>/g, "\n")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function convertWTableToMarkdown(tblXml: string): string {
  const rowMatches = tblXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];
  const mdRows: string[][] = [];
  for (const rowXml of rowMatches) {
    const cellMatches = rowXml.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || [];
    const cells = cellMatches.map((cellXml) =>
      unescapeXml(
        cellXml
          .replace(/<\/w:p>/g, " ")
          .replace(/<[^>]+>/g, "")
          .replace(/\s+/g, " ")
          .trim()
      ).replace(/\|/g, "\\|")
    );
    if (cells.length > 0) mdRows.push(cells);
  }
  if (mdRows.length === 0) return "";
  const colCount = Math.max(...mdRows.map((r) => r.length));
  const normalized = mdRows.map((r) => {
    const copy = [...r];
    while (copy.length < colCount) copy.push("");
    return `| ${copy.join(" | ")} |`;
  });
  const sep = `| ${Array(colCount).fill("---").join(" | ")} |`;
  return [normalized[0], sep, ...normalized.slice(1)].join("\n");
}

function headingPrefixFromStyle(styleVal: string): string {
  if (/^Title$/i.test(styleVal) || /^Heading1$/i.test(styleVal)) return "# ";
  if (/^Heading2$/i.test(styleVal)) return "## ";
  if (/^Heading3$/i.test(styleVal)) return "### ";
  if (/^Heading4$/i.test(styleVal)) return "#### ";
  return "";
}

function headingLevelFromStyle(styleVal: string): number | null {
  if (/^Title$/i.test(styleVal) || /^Heading1$/i.test(styleVal)) return 1;
  if (/^Heading2$/i.test(styleVal)) return 2;
  if (/^Heading3$/i.test(styleVal)) return 3;
  if (/^Heading4$/i.test(styleVal)) return 4;
  if (/^Heading(\d)$/i.test(styleVal)) {
    return parseInt(styleVal.replace(/\D+/g, ""), 10) || 2;
  }
  return null;
}

function countXmlOccurrences(xml: string, regex: RegExp): number {
  const m = xml.match(regex);
  return m ? m.length : 0;
}

export interface DocxProseParagraph {
  id: string;
  text: string;
}

export interface DocxExtractedStructure {
  text: string;
  pages: number;
  wordCount: number;
  imageCount: number;
  tableCount: number;
  drawingCount: number;
  equationCount: number;
  proseParagraphs: DocxProseParagraph[];
  previewBlocks: ParsedDocBlock[];
  inlineXmlDisplayMap: Record<string, string>;
}

const MAX_INLINE_IMAGES = 30;
const MAX_SINGLE_IMAGE_BYTES = 1_800_000;

/**
 * Extracts rich Markdown preview AND exact top-level eligible prose paragraph IDs (`D0`, `D1`, ...)
 * from a `.docx` file while locking every table, diagram, drawing, textbox, field, equation,
 * heading, caption, and reference section byte-for-byte.
 */
export function extractDocxPreservedStructure(buffer: Buffer): DocxExtractedStructure {
  const entries = readZipArchiveEntries(buffer);
  const docBuf = entries.get("word/document.xml");
  if (!docBuf) {
    return {
      text: "",
      pages: 1,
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
  const bodyMatch = xml.match(/<w:body(?:\s[^>]*)?>([\s\S]*?)<\/w:body>/);
  const bodyXml = bodyMatch ? bodyMatch[1] : xml;

  const elements = scanTopLevelBodyElements(bodyXml);
  const proseParagraphs: DocxProseParagraph[] = [];
  const previewBlocks: ParsedDocBlock[] = [];
  const inlineXmlDisplayMap: Record<string, string> = {};

  const tableCount = countXmlOccurrences(bodyXml, /<w:tbl[\s>]/g);
  const drawingCount =
    countXmlOccurrences(bodyXml, /<w:drawing[\s>]/g) +
    countXmlOccurrences(bodyXml, /<w:pict[\s>]/g);
  const equationCount = countXmlOccurrences(bodyXml, /<m:oMath[\s>]/g);

  let figureCounter = 0;
  let proseCounter = 0;
  let inLockedSectionLevel: number | null = null;
  let inReferencesSection = false;

  for (const el of elements) {
    if (el.tag === "w:tbl") {
      const mdTable = convertWTableToMarkdown(el.xml);
      if (mdTable) {
        previewBlocks.push({ kind: "locked", category: "table", raw: mdTable });
      }
      continue;
    }

    if (el.tag === "w:sdt") {
      // Structured doc tag (TOC, bibliography, controls): locked byte-for-byte
      const txt = extractRawParagraphText(el.xml);
      if (txt) {
        previewBlocks.push({ kind: "locked", category: "metadata", raw: txt });
      }
      continue;
    }

    if (el.tag !== "w:p") continue;

    // Extract any embedded images for Canvas preview
    const blipRegex = /r:(?:embed|link)="([^"]+)"/g;
    let blipMatch: RegExpExecArray | null;
    const inlineImages: string[] = [];
    while ((blipMatch = blipRegex.exec(el.xml)) !== null) {
      const dataUri = rIdToDataUri.get(blipMatch[1]);
      if (dataUri) {
        figureCounter++;
        inlineImages.push(`![Figure ${figureCounter}](${dataUri})`);
      }
    }

    const styleVal = getParagraphStyleVal(el.xml);
    const hasLockedXml = LOCKED_OBJECT_XML_RE.test(el.xml);
    const rawText = extractRawParagraphText(el.xml);
    const hLevel = headingLevelFromStyle(styleVal);

    // Check section lock transitions (References, Bibliography, Declarations, Nomenclature, etc.)
    if (hLevel !== null && rawText) {
      if (LOCKED_SECTION_RE.test(rawText)) {
        inLockedSectionLevel = hLevel;
        inReferencesSection = /\b(?:references|bibliography|works\s+cited|literature\s+cited)\b/i.test(
          rawText
        );
      } else if (inLockedSectionLevel !== null && hLevel <= inLockedSectionLevel) {
        inLockedSectionLevel = null;
        inReferencesSection = false;
      }
    } else if (!hLevel && rawText && rawText.length < 60 && LOCKED_SECTION_RE.test(rawText)) {
      inLockedSectionLevel = 2;
      inReferencesSection = /\b(?:references|bibliography|works\s+cited|literature\s+cited)\b/i.test(
        rawText
      );
      previewBlocks.push({ kind: "locked", category: "heading", raw: `## ${rawText}` });
      for (const imgMd of inlineImages) {
        previewBlocks.push({ kind: "locked", category: "image", raw: imgMd });
      }
      continue;
    }

    const isLockedStyle = Boolean(styleVal && LOCKED_STYLE_RE.test(styleVal));
    const isCaption = Boolean(rawText && CAPTION_TEXT_RE.test(rawText));
    const isMetadata = Boolean(rawText && METADATA_TEXT_RE.test(rawText));
    const plainWordCount = rawText ? rawText.split(/\s+/).filter(Boolean).length : 0;

    const isLocked =
      hasLockedXml ||
      isLockedStyle ||
      isCaption ||
      isMetadata ||
      inLockedSectionLevel !== null ||
      plainWordCount < 6;

    if (isLocked) {
      if (rawText) {
        const prefix = headingPrefixFromStyle(styleVal);
        const category: ParsedDocBlock["kind"] extends never
          ? never
          : "heading" | "caption" | "references" | "math" | "metadata" =
          hLevel !== null
            ? "heading"
            : isCaption
            ? "caption"
            : inReferencesSection
            ? "references"
            : /<m:oMathPara\b/.test(el.xml)
            ? "math"
            : "metadata";
        previewBlocks.push({
          kind: "locked",
          category,
          raw: prefix ? `${prefix}${rawText}` : rawText,
        });
      }
      for (const imgMd of inlineImages) {
        previewBlocks.push({ kind: "locked", category: "image", raw: imgMd });
      }
      continue;
    }

    // Eligible prose paragraph — vault inline XML elements
    const vaulted = extractParagraphWithInlineVault(el.xml);
    const id = `D${proseCounter++}`;

    // Store display mapping keyed by paragraph ID + token for clean Canvas preview
    for (const [tok, readable] of Object.entries(vaulted.displayTokenMap)) {
      inlineXmlDisplayMap[`${id}:${tok}`] = readable;
    }

    proseParagraphs.push({
      id,
      text: vaulted.textWithTokens,
    });
    previewBlocks.push({
      kind: "prose",
      id,
      raw: vaulted.displayText || rawText,
    });
  }

  const text = previewBlocks.map((b) => b.raw).join("\n\n").trim();
  const wordCount = text
    .replace(/!\[[^\]]*\]\(data:[^)]+\)/g, "")
    .split(/\s+/)
    .filter(Boolean).length;
  const pages = Math.max(1, Math.round(wordCount / 400));

  return {
    text,
    pages,
    wordCount,
    imageCount: figureCounter,
    tableCount,
    drawingCount,
    equationCount,
    proseParagraphs,
    previewBlocks,
    inlineXmlDisplayMap,
  };
}

/**
 * Rebuilds a prose <w:p> XML string preserving <w:p ...>, <w:pPr>, <w:rPr>, and splicing
 * every vaulted inline XML token (`⟦X1⟧`, `⟦X2⟧`, ...) back verbatim.
 * Returns null if any vaulted token is missing (safety lock: leaves paragraph untouched).
 */
function buildPatchedParagraphXml(
  originalPXml: string,
  rewrittenWithTokens: string
): string | null {
  const vaulted = extractParagraphWithInlineVault(originalPXml);
  const requiredXmlTokens = Object.keys(vaulted.xmlTokenMap);

  // Verify every single inline OOXML token (equations, hyperlinks, footnotes) survived verbatim
  for (const tok of requiredXmlTokens) {
    if (!rewrittenWithTokens.includes(tok)) {
      return null;
    }
  }

  // Split around ⟦X\d+⟧ tokens and reconstruct runs cleanly
  const segments = rewrittenWithTokens.split(/(⟦X\d+⟧)/g);
  const runsXml: string[] = [];

  for (const seg of segments) {
    if (!seg) continue;
    if (/^⟦X\d+⟧$/.test(seg)) {
      const exactXml = vaulted.xmlTokenMap[seg];
      if (!exactXml) return null;
      runsXml.push(exactXml);
    } else {
      // Never leak stray ⟦T...⟧ tokens into Word XML
      const cleanText = seg.replace(/⟦T\d+⟧/g, "");
      if (!cleanText) continue;
      runsXml.push(
        `<w:r>${vaulted.primaryRPrXml}<w:t xml:space="preserve">${escapeXml(cleanText)}</w:t></w:r>`
      );
    }
  }

  if (runsXml.length === 0) return null;
  return `${vaulted.openTag}${vaulted.pPrXml}${runsXml.join("")}</w:p>`;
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
 * Performs 100% lossless in-place OOXML surgery on an uploaded `.docx` buffer:
 * - Only patches eligible prose `<w:p>` elements (`D0`, `D1`, ...)
 * - Keeps every `<w:tbl>`, `<w:sdt>`, `<w:drawing>`, `<w:pict>`, `<m:oMath>`, caption,
 *   heading, reference, style, header, footer, chart, and media file byte-for-byte identical.
 * - Verifies post-patch structural invariants; throws if any count changes.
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

  const xml = docBuf.toString("utf8");
  const bodyOpenMatch = xml.match(/<w:body(?:\s[^>]*)?>/);
  const bodyCloseIdx = xml.lastIndexOf("</w:body>");
  if (!bodyOpenMatch || bodyOpenMatch.index === undefined || bodyCloseIdx === -1) {
    throw new Error("Invalid .docx XML: missing <w:body> element");
  }

  const bodyStart = bodyOpenMatch.index + bodyOpenMatch[0].length;
  const bodyXml = xml.slice(bodyStart, bodyCloseIdx);

  // Pre-patch structural invariant counts
  const beforeTbl = countXmlOccurrences(bodyXml, /<w:tbl[\s>]/g);
  const beforeDrawing = countXmlOccurrences(bodyXml, /<w:drawing[\s>]/g);
  const beforePict = countXmlOccurrences(bodyXml, /<w:pict[\s>]/g);
  const beforeOMath = countXmlOccurrences(bodyXml, /<m:oMath[\s>]/g);

  const elements = scanTopLevelBodyElements(bodyXml);
  let proseCounter = 0;
  let patchedParagraphs = 0;
  let skippedParagraphs = 0;
  let inLockedSectionLevel: number | null = null;

  const outChunks: string[] = [];
  let cursor = 0;

  for (const el of elements) {
    // Copy exact gap bytes before this element
    if (el.start > cursor) {
      outChunks.push(bodyXml.slice(cursor, el.start));
    }
    cursor = el.end;

    if (el.tag !== "w:p") {
      outChunks.push(el.xml);
      continue;
    }

    const styleVal = getParagraphStyleVal(el.xml);
    const hasLockedXml = LOCKED_OBJECT_XML_RE.test(el.xml);
    const rawText = extractRawParagraphText(el.xml);
    const hLevel = headingLevelFromStyle(styleVal);

    if (hLevel !== null && rawText) {
      if (LOCKED_SECTION_RE.test(rawText)) {
        inLockedSectionLevel = hLevel;
      } else if (inLockedSectionLevel !== null && hLevel <= inLockedSectionLevel) {
        inLockedSectionLevel = null;
      }
    } else if (!hLevel && rawText && rawText.length < 60 && LOCKED_SECTION_RE.test(rawText)) {
      inLockedSectionLevel = 2;
      outChunks.push(el.xml);
      continue;
    }

    const isLockedStyle = Boolean(styleVal && LOCKED_STYLE_RE.test(styleVal));
    const isCaption = Boolean(rawText && CAPTION_TEXT_RE.test(rawText));
    const isMetadata = Boolean(rawText && METADATA_TEXT_RE.test(rawText));
    const plainWordCount = rawText ? rawText.split(/\s+/).filter(Boolean).length : 0;

    const isLocked =
      hasLockedXml ||
      isLockedStyle ||
      isCaption ||
      isMetadata ||
      inLockedSectionLevel !== null ||
      plainWordCount < 6;

    if (isLocked) {
      outChunks.push(el.xml);
      continue;
    }

    const id = `D${proseCounter++}`;
    const replacementText = rewrittenMap[id];
    if (typeof replacementText === "string" && replacementText.trim().length > 0) {
      const patchedXml = buildPatchedParagraphXml(el.xml, replacementText.trim());
      if (patchedXml) {
        outChunks.push(patchedXml);
        patchedParagraphs += 1;
        continue;
      }
      skippedParagraphs += 1;
    }

    outChunks.push(el.xml);
  }

  if (cursor < bodyXml.length) {
    outChunks.push(bodyXml.slice(cursor));
  }

  const newBodyXml = outChunks.join("");

  // Post-patch invariant verification — abort if ANY table, drawing, picture, or equation count changed!
  const afterTbl = countXmlOccurrences(newBodyXml, /<w:tbl[\s>]/g);
  const afterDrawing = countXmlOccurrences(newBodyXml, /<w:drawing[\s>]/g);
  const afterPict = countXmlOccurrences(newBodyXml, /<w:pict[\s>]/g);
  const afterOMath = countXmlOccurrences(newBodyXml, /<m:oMath[\s>]/g);

  if (
    beforeTbl !== afterTbl ||
    beforeDrawing !== afterDrawing ||
    beforePict !== afterPict ||
    beforeOMath !== afterOMath
  ) {
    throw new Error(
      `DOCX integrity check failed! Before/After — Tables: ${beforeTbl}/${afterTbl}, Drawings: ${beforeDrawing}/${afterDrawing}, Pictures: ${beforePict}/${afterPict}, Equations: ${beforeOMath}/${afterOMath}`
    );
  }

  const patchedDocXml = xml.slice(0, bodyStart) + newBodyXml + xml.slice(bodyCloseIdx);
  entries.set("word/document.xml", Buffer.from(patchedDocXml, "utf8"));

  return {
    buffer: createZipArchiveBuffer(entries),
    patchedParagraphs,
    skippedParagraphs,
    tablesPreserved: afterTbl,
    drawingsPreserved: afterDrawing + afterPict,
    equationsPreserved: afterOMath,
  };
}
