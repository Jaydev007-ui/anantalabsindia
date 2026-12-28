// Chetak 1.2 — Pure-TypeScript Shared OOXML Core (zero Node built-ins; runs identically in Browser & Server)
// Guarantees 100% byte-for-byte preservation of:
//   - Every <w:tbl>, <w:drawing>, <w:pict>, <mc:AlternateContent>, <v:shape>, <v:imagedata>,
//     <w:object>, <w:txbxContent>, <m:oMathPara>, <m:oMath>, <w:hyperlink>, <w:fldChar begin..end>
//   - Every heading, title, strict caption, metadata line, and References/Bibliography section

import type { ParsedDocBlock } from "./chetakPlagiarismEngine";

export const MAX_DOCX_PAGES = 100;

export interface TopLevelBodyElement {
  tag: "w:tbl" | "w:p" | "w:sdt" | "other";
  tagName: string;
  start: number;
  end: number;
  xml: string;
}

export interface DocxProseParagraph {
  id: string;
  text: string;
}

export interface DocxExtractedStructure {
  text: string;
  pages: number;
  actualPages: number;
  wordCount: number;
  imageCount: number;
  tableCount: number;
  drawingCount: number;
  equationCount: number;
  proseParagraphs: DocxProseParagraph[];
  previewBlocks: ParsedDocBlock[];
  inlineXmlDisplayMap: Record<string, string>;
}

export interface DocxXmlPatchResult {
  documentXml: string;
  patchedParagraphs: number;
  skippedParagraphs: number;
  tablesPreserved: number;
  drawingsPreserved: number;
  equationsPreserved: number;
}

function isTagNameBoundary(ch: string | undefined): boolean {
  return (
    ch === undefined ||
    ch === " " ||
    ch === "\t" ||
    ch === "\r" ||
    ch === "\n" ||
    ch === ">" ||
    ch === "/"
  );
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
 * Proper XML nesting-depth scanner for direct children of <w:body> / <w:p> / <w:sdtContent>.
 * Correctly handles self-closing tags (<w:p/>, <w:rPr/>) and nested <w:p> inside <w:tbl>/<w:txbxContent>.
 */
export function scanTopLevelBodyElements(bodyXml: string): TopLevelBodyElement[] {
  const elements: TopLevelBodyElement[] = [];
  let i = 0;
  const len = bodyXml.length;

  while (i < len) {
    const lt = bodyXml.indexOf("<", i);
    if (lt === -1) break;

    if (bodyXml.startsWith("<!--", lt)) {
      const endC = bodyXml.indexOf("-->", lt + 4);
      i = endC === -1 ? len : endC + 3;
      continue;
    }
    if (bodyXml.startsWith("<?", lt)) {
      const endPi = bodyXml.indexOf("?>", lt + 2);
      i = endPi === -1 ? len : endPi + 2;
      continue;
    }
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

export function unescapeXml(s: string): string {
  const safeCodePoint = (code: number) =>
    Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => safeCodePoint(parseInt(dec, 10)));
}

export function escapeXml(s: string): string {
  return s
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function mimeFromImagePath(p: string): string | null {
  const lower = p.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".bmp")) return "image/bmp";
  return null;
}

const LOCKED_OBJECT_XML_RE =
  /<(?:m:oMathPara|w:del|w:ins|w:commentRangeStart|w:commentRangeEnd)\b/;

const VISUAL_OBJECT_XML_RE =
  /<(?:w:drawing|w:pict|mc:AlternateContent|v:shape|v:imagedata|w:object|w:txbxContent)\b/;

const LOCKED_STYLE_RE =
  /^(?:title|subtitle|heading\s*\d*|caption|toc\s*\d*|bibliography|header|footer|normalwebheading|intensesubtitle|listparagraphheading)/i;

const CAPTION_TEXT_RE =
  /^(?:figure|fig\.?|table|tbl\.?|scheme|algorithm|plate|chart|graph)\s*(?:\d+(?:\.\d+)*|[IVX]+|[A-Z]\.\d+)\s*(?:[:.\-—–]|\s+[A-Z])/i;

const BODY_DISCUSSION_VERB_RE =
  /\b(?:shows?\s+that|demonstrates?\s+that|illustrates?\s+that|indicates?\s+that|reveals?\s+that|confirms?\s+that|depicts?\s+how|presents?\s+the\s+results|compares?\s+the|as\s+seen\s+in|can\s+be\s+observed|is\s+observed\s+that|clearly\s+shows?|further\s+confirms?)\b/i;

const LOCKED_SECTION_RE =
  /^(?:(?:\d+(?:\.\d+)*|[IVX]+)\.?\s+)?(?:references|bibliography|works\s+cited|literature\s+cited|nomenclature|list\s+of\s+(?:symbols|abbreviations|acronyms)|abbreviations|acronyms)\b/i;

const NOMENCLATURE_SECTION_RE =
  /^(?:(?:\d+(?:\.\d+)*|[IVX]+)\.?\s+)?(?:nomenclature|list\s+of\s+(?:symbols|abbreviations|acronyms)|abbreviations|acronyms)\b/i;

const BODY_SECTION_HEADING_RE =
  /^(?:(?:\d+(?:\.\d+)*|[IVX]+)\.?\s+[A-Z][A-Za-z0-9\s,&\-():/]{1,80}|(?:abstract|introduction|background|literature\s+review|materials?\s+and\s+methods?|methodology|methods?|experimental(?:\s+setup|\s+procedure)?|mathematical\s+model(?:l)?ing|theoretical\s+framework|results?(?:\s+and\s+discussion)?|discussion|conclusions?|declarations?|acknowledg(?:e)?ments?|funding|data\s+availability|appendix)\b)/i;

const LOCKED_SDT_PR_RE =
  /\b(?:table\s+of\s+contents|toc|bibliography|cover\s+page|equations?|captions?)\b/i;

const METADATA_TEXT_RE =
  /^(?:keywords?|key\s+words?|index\s+terms?|authors?|affiliations?|correspond(?:ing|ence)|e-?mail|orcid|doi|received|accepted|published|issn|isbn|journal|copyright|©)\s*[:]/i;

const INLINE_VAULT_TAGS = [
  "m:oMath",
  "w:hyperlink",
  "w:fldSimple",
  "mc:AlternateContent",
  "w:bookmarkStart",
  "w:bookmarkEnd",
  "w:footnoteReference",
  "w:endnoteReference",
  "w:commentReference",
] as const;

function isStrictDocxCaption(text: string): boolean {
  const t = text.trim();
  if (!CAPTION_TEXT_RE.test(t)) return false;
  const wordCount = t.split(/\s+/).filter(Boolean).length;
  if (wordCount > 45) return false;
  if (BODY_DISCUSSION_VERB_RE.test(t)) return false;
  return true;
}

function isSdtLocked(sdtXml: string): boolean {
  const prMatch = sdtXml.match(/<w:sdtPr\b[^>]*>([\s\S]*?)<\/w:sdtPr>/);
  if (!prMatch) return false;
  const prXml = prMatch[1];
  if (/<w:docPartObj\b[^>]*>[\s\S]*?Table of Contents/i.test(prXml)) return true;
  if (/<w:bibliography\b/i.test(prXml)) return true;
  return LOCKED_SDT_PR_RE.test(prXml);
}

function extractSdtContentRange(
  sdtXml: string
): { contentStart: number; contentEnd: number } | null {
  const openMatch = sdtXml.match(/<w:sdtContent(?:\s[^>]*)?>/);
  const closeIdx = sdtXml.lastIndexOf("</w:sdtContent>");
  if (!openMatch || openMatch.index === undefined || closeIdx === -1) return null;
  const contentStart = openMatch.index + openMatch[0].length;
  if (closeIdx <= contentStart) return null;
  return { contentStart, contentEnd: closeIdx };
}

interface InlineVaultedParagraph {
  textWithTokens: string;
  displayText: string;
  xmlTokenMap: Record<string, string>;
  displayTokenMap: Record<string, string>;
  detachedVisualRuns: string[];
  openTag: string;
  pPrXml: string;
  primaryRPrXml: string;
}

const SUPERSCRIPT_MAP: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴",
  "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
  "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
  "n": "ⁿ", "m": "ᵐ", "i": "ⁱ", "x": "ˣ", "y": "ʸ",
};
const SUBSCRIPT_MAP: Record<string, string> = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄",
  "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
  "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎",
  "a": "ₐ", "e": "ₑ", "h": "ₕ", "i": "ᵢ", "j": "ⱼ",
  "k": "ₖ", "l": "ₗ", "m": "ₘ", "n": "ₙ", "o": "ₒ",
  "p": "ₚ", "r": "ᵣ", "s": "ₛ", "t": "ₜ", "u": "ᵤ", "v": "ᵥ", "x": "ₓ",
};

function applyVerticalAlignUnicode(text: string, runXml: string): string {
  if (!text) return text;
  if (/<w:vertAlign\s+w:val="superscript"\s*\/>/.test(runXml)) {
    const mapped = [...text].map((ch) => SUPERSCRIPT_MAP[ch] ?? ch).join("");
    return mapped !== text ? mapped : `^${text}`;
  }
  if (/<w:vertAlign\s+w:val="subscript"\s*\/>/.test(runXml)) {
    const mapped = [...text].map((ch) => SUBSCRIPT_MAP[ch] ?? ch).join("");
    return mapped !== text ? mapped : `_${text}`;
  }
  return text;
}

function extractParagraphWithInlineVault(pXml: string): InlineVaultedParagraph {
  const openGt = findTagEnd(pXml, 0);
  if (openGt === -1 || pXml.slice(0, openGt + 1).trimEnd().endsWith("/>")) {
    return {
      textWithTokens: "",
      displayText: "",
      xmlTokenMap: {},
      displayTokenMap: {},
      detachedVisualRuns: [],
      openTag: pXml,
      pPrXml: "",
      primaryRPrXml: "",
    };
  }
  const openTag = pXml.slice(0, openGt + 1);
  const closeIdx = pXml.lastIndexOf("</w:p>");
  const innerXml = closeIdx !== -1 ? pXml.slice(openGt + 1, closeIdx) : pXml.slice(openGt + 1);

  const pPrElements = scanTopLevelBodyElements(innerXml);
  let pPrXml = "";
  const pPrMatch = pPrElements.find((el) => el.tagName === "w:pPr");
  if (pPrMatch) {
    pPrXml = pPrMatch.xml;
  }

  // Pick primaryRPrXml by majority character weight across non-visual text runs (avoids turning whole paragraph bold!)
  const rPrWeights = new Map<string, number>();
  for (const el of pPrElements) {
    if (el.tagName === "w:r" && /<w:t\b/.test(el.xml) && !VISUAL_OBJECT_XML_RE.test(el.xml)) {
      const rPrMatch = el.xml.match(/<w:rPr\b[^>]*>[\s\S]*?<\/w:rPr>/);
      const rPrKey = rPrMatch ? rPrMatch[0] : "";
      const textLen = unescapeXml(
        el.xml.replace(/<[^>]+>/g, "")
      ).trim().length;
      if (textLen > 0) {
        rPrWeights.set(rPrKey, (rPrWeights.get(rPrKey) ?? 0) + textLen);
      }
    }
  }
  let primaryRPrXml = "";
  let bestWeight = -1;
  for (const [rPrKey, weight] of rPrWeights.entries()) {
    if (weight > bestWeight) {
      bestWeight = weight;
      primaryRPrXml = rPrKey;
    }
  }

  const xmlTokenMap: Record<string, string> = {};
  const displayTokenMap: Record<string, string> = {};
  const detachedVisualRuns: string[] = [];
  let tokenCount = 0;
  const textParts: string[] = [];
  const displayParts: string[] = [];

  const extractPlainFromXml = (frag: string): string =>
    unescapeXml(
      frag
        .replace(/<w:instrText\b[\s\S]*?<\/w:instrText>/g, "")
        .replace(/<w:tab\/>/g, " ")
        .replace(/<w:br\b[^>]*\/>/g, "\n")
        .replace(/<[^>]+>/g, "")
    );

  const isVaultTag = (name: string) =>
    (INLINE_VAULT_TAGS as readonly string[]).includes(name);

  let idx = 0;
  while (idx < pPrElements.length) {
    const el = pPrElements[idx];
    if (el.tagName === "w:pPr") {
      idx++;
      continue;
    }

    if (el.tagName === "mc:AlternateContent" || isVaultTag(el.tagName)) {
      tokenCount += 1;
      const tok = `⟦X${tokenCount}⟧`;
      xmlTokenMap[tok] = el.xml;
      const readable =
        el.tagName === "m:oMath" || el.tagName === "mc:AlternateContent"
          ? extractPlainFromXml(el.xml).trim() || ""
          : el.tagName === "w:hyperlink" || el.tagName === "w:fldSimple"
          ? extractPlainFromXml(el.xml).trim() || ""
          : "";
      displayTokenMap[tok] = readable;
      textParts.push(tok);
      if (readable) displayParts.push(readable);
      idx++;
      continue;
    }

    if (VISUAL_OBJECT_XML_RE.test(el.xml)) {
      tokenCount += 1;
      const tok = `⟦X${tokenCount}⟧`;
      xmlTokenMap[tok] = el.xml;
      displayTokenMap[tok] = "";
      textParts.push(tok);
      idx++;
      continue;
    }

    if (el.tagName === "w:r" && /<w:fldChar\b[^>]*w:fldCharType="begin"/.test(el.xml)) {
      let fieldDepth = 1;
      const fieldXmlParts: string[] = [el.xml];
      let pastSeparate = false;
      const visibleParts: string[] = [];
      let j = idx + 1;

      while (j < pPrElements.length && fieldDepth > 0) {
        const cur = pPrElements[j];
        fieldXmlParts.push(cur.xml);
        if (cur.tagName === "w:r") {
          const fldChars =
            cur.xml.match(/<w:fldChar\b[^>]*w:fldCharType="(begin|separate|end)"/g) || [];
          for (const fc of fldChars) {
            if (fc.includes('"begin"')) fieldDepth++;
            else if (fc.includes('"separate"') && fieldDepth === 1) pastSeparate = true;
            else if (fc.includes('"end"')) fieldDepth--;
          }
          if (pastSeparate && fieldDepth === 1 && /<w:t\b/.test(cur.xml)) {
            visibleParts.push(extractPlainFromXml(cur.xml));
          }
        }
        j++;
      }

      if (fieldDepth === 0) {
        tokenCount += 1;
        const tok = `⟦X${tokenCount}⟧`;
        xmlTokenMap[tok] = fieldXmlParts.join("");
        const readable = visibleParts.join("").trim();
        displayTokenMap[tok] = readable;
        textParts.push(tok);
        displayParts.push(readable);
        idx = j;
        continue;
      }
      tokenCount += 1;
      const tok = `⟦X${tokenCount}⟧`;
      xmlTokenMap[tok] = el.xml;
      displayTokenMap[tok] = "";
      textParts.push(tok);
      idx++;
      continue;
    }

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
      idx++;
      continue;
    }

    if (el.tagName === "w:r") {
      const refMatch = el.xml.match(
        /<(?:w:footnoteReference|w:endnoteReference|w:commentReference)\b[^>]*\/>/
      );
      if (refMatch) {
        const beforeText = extractPlainFromXml(el.xml);
        tokenCount += 1;
        const tok = `⟦X${tokenCount}⟧`;
        xmlTokenMap[tok] = el.xml;
        displayTokenMap[tok] = beforeText || "";
        textParts.push(tok);
        if (beforeText) displayParts.push(beforeText);
        idx++;
        continue;
      }

      const t = applyVerticalAlignUnicode(extractPlainFromXml(el.xml), el.xml);
      textParts.push(t);
      displayParts.push(t);
      idx++;
      continue;
    }

    if (/<w:t\b/.test(el.xml)) {
      const t = extractPlainFromXml(el.xml);
      textParts.push(t);
      displayParts.push(t);
    }
    idx++;
  }

  return {
    textWithTokens: textParts.join("").replace(/[ \t]{2,}/g, " ").trim(),
    displayText: displayParts.join("").replace(/[ \t]{2,}/g, " ").trim(),
    xmlTokenMap,
    displayTokenMap,
    detachedVisualRuns,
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

function parseAppXmlPageCount(appXml?: string | null): number | null {
  if (!appXml) return null;
  const m = appXml.match(/<Pages>\s*(\d+)\s*<\/Pages>/i);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Pure-TS OOXML structure extractor shared by both Node.js server & Browser-native `.docx` engine.
 */
export function extractDocxStructureFromXml(params: {
  documentXml: string;
  relsXml?: string | null;
  appXml?: string | null;
  resolveImageUrl?: (mediaPath: string, mime: string) => string | null;
}): DocxExtractedStructure {
  const { documentXml, relsXml, appXml, resolveImageUrl } = params;
  if (!documentXml) {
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

  const rIdToUrl = new Map<string, string>();
  if (relsXml && resolveImageUrl) {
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
      const resolved = resolveImageUrl(mediaPath, mime);
      if (resolved) rIdToUrl.set(idMatch[1], resolved);
    }
  }

  const bodyMatch = documentXml.match(/<w:body(?:\s[^>]*)?>([\s\S]*?)<\/w:body>/);
  const bodyXml = bodyMatch ? bodyMatch[1] : documentXml;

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
  let inNomenclatureSection = false;

  const processBodyElement = (el: TopLevelBodyElement) => {
    if (el.tag === "w:tbl") {
      const mdTable = convertWTableToMarkdown(el.xml);
      if (mdTable) {
        previewBlocks.push({ kind: "locked", category: "table", raw: mdTable });
      }
      return;
    }

    if (el.tag === "w:sdt") {
      if (isSdtLocked(el.xml)) {
        const txt = extractRawParagraphText(el.xml);
        if (txt) {
          previewBlocks.push({ kind: "locked", category: "metadata", raw: txt });
        }
        return;
      }
      const range = extractSdtContentRange(el.xml);
      if (!range) {
        const txt = extractRawParagraphText(el.xml);
        if (txt) {
          previewBlocks.push({ kind: "locked", category: "metadata", raw: txt });
        }
        return;
      }
      const innerEls = scanTopLevelBodyElements(el.xml.slice(range.contentStart, range.contentEnd));
      for (const child of innerEls) {
        processBodyElement(child);
      }
      return;
    }

    if (el.tag !== "w:p") return;

    const blipRegex = /r:(?:embed|link)="([^"]+)"/g;
    let blipMatch: RegExpExecArray | null;
    const inlineImages: string[] = [];
    while ((blipMatch = blipRegex.exec(el.xml)) !== null) {
      const url = rIdToUrl.get(blipMatch[1]);
      if (url) {
        figureCounter++;
        inlineImages.push(`![Figure ${figureCounter}](${url})`);
      }
    }

    const styleVal = getParagraphStyleVal(el.xml);
    const hasLockedXml = LOCKED_OBJECT_XML_RE.test(el.xml);
    const vaulted = extractParagraphWithInlineVault(el.xml);
    const proseDisplayText = vaulted.displayText || "";
    const rawText = extractRawParagraphText(el.xml);
    const hLevel = headingLevelFromStyle(styleVal);

    if (hLevel !== null && rawText) {
      if (LOCKED_SECTION_RE.test(rawText)) {
        inLockedSectionLevel = hLevel;
        inReferencesSection = /\b(?:references|bibliography|works\s+cited|literature\s+cited)\b/i.test(
          rawText
        );
        inNomenclatureSection = NOMENCLATURE_SECTION_RE.test(rawText);
      } else if (
        inLockedSectionLevel !== null &&
        (hLevel <= inLockedSectionLevel || BODY_SECTION_HEADING_RE.test(rawText))
      ) {
        inLockedSectionLevel = null;
        inReferencesSection = false;
        inNomenclatureSection = false;
      }
    } else if (!hLevel && rawText && rawText.length < 90) {
      if (LOCKED_SECTION_RE.test(rawText)) {
        inLockedSectionLevel = 2;
        inReferencesSection = /\b(?:references|bibliography|works\s+cited|literature\s+cited)\b/i.test(
          rawText
        );
        inNomenclatureSection = NOMENCLATURE_SECTION_RE.test(rawText);
        previewBlocks.push({ kind: "locked", category: "heading", raw: `## ${rawText}` });
        for (const imgMd of inlineImages) {
          previewBlocks.push({ kind: "locked", category: "image", raw: imgMd });
        }
        return;
      }
      if (
        inNomenclatureSection &&
        BODY_SECTION_HEADING_RE.test(rawText) &&
        rawText.split(/\s+/).length <= 10
      ) {
        inLockedSectionLevel = null;
        inReferencesSection = false;
        inNomenclatureSection = false;
        previewBlocks.push({ kind: "locked", category: "heading", raw: `## ${rawText}` });
        for (const imgMd of inlineImages) {
          previewBlocks.push({ kind: "locked", category: "image", raw: imgMd });
        }
        return;
      }
    }

    const proseWordCount = proseDisplayText
      .replace(/⟦X\d+⟧/g, " ")
      .split(/\s+/)
      .filter(Boolean).length;

    if (inNomenclatureSection && proseWordCount >= 18) {
      inLockedSectionLevel = null;
      inNomenclatureSection = false;
    }

    const isLockedStyle = Boolean(styleVal && LOCKED_STYLE_RE.test(styleVal));
    const isCaption = Boolean(rawText && isStrictDocxCaption(proseDisplayText || rawText));
    const isMetadata = Boolean(rawText && METADATA_TEXT_RE.test(rawText));

    const isLocked =
      hasLockedXml ||
      isLockedStyle ||
      isCaption ||
      isMetadata ||
      inLockedSectionLevel !== null ||
      proseWordCount < 5;

    if (isLocked) {
      if (rawText) {
        const prefix = headingPrefixFromStyle(styleVal);
        const category: "heading" | "caption" | "references" | "math" | "metadata" =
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
      return;
    }

    const id = `D${proseCounter++}`;
    for (const [tok, readable] of Object.entries(vaulted.displayTokenMap)) {
      inlineXmlDisplayMap[`${id}:${tok}`] = readable;
    }

    proseParagraphs.push({
      id,
      text: vaulted.textWithTokens,
    });
    for (const imgMd of inlineImages) {
      previewBlocks.push({ kind: "locked", category: "image", raw: imgMd });
    }
    previewBlocks.push({
      kind: "prose",
      id,
      raw: proseDisplayText || rawText,
    });
  };

  for (const el of elements) {
    processBodyElement(el);
  }

  const text = previewBlocks.map((b) => b.raw).join("\n\n").trim();
  const wordCount = text
    .replace(/!\[[^\]]*\]\((?:data:|blob:)[^)]+\)/g, "")
    .split(/\s+/)
    .filter(Boolean).length;
  const appPages = parseAppXmlPageCount(appXml);
  const actualPages = appPages ?? Math.max(1, Math.round(wordCount / 400));
  const pages = Math.min(actualPages, MAX_DOCX_PAGES);

  return {
    text,
    pages,
    actualPages,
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

function buildPatchedParagraphXml(
  originalPXml: string,
  rewrittenWithTokens: string
): string | null {
  // Reject patching if any un-restored inline ⟦T...⟧ token leaked through
  if (/⟦T\d+⟧/.test(rewrittenWithTokens)) {
    return null;
  }

  const vaulted = extractParagraphWithInlineVault(originalPXml);
  const requiredXmlTokens = Object.keys(vaulted.xmlTokenMap);

  for (const tok of requiredXmlTokens) {
    if (!rewrittenWithTokens.includes(tok)) {
      return null;
    }
  }

  const segments = rewrittenWithTokens.split(/(⟦X\d+⟧)/g);
  const runsXml: string[] = [];

  for (const seg of segments) {
    if (!seg) continue;
    if (/^⟦X\d+⟧$/.test(seg)) {
      const exactXml = vaulted.xmlTokenMap[seg];
      if (!exactXml) return null;
      runsXml.push(exactXml);
    } else {
      runsXml.push(
        `<w:r>${vaulted.primaryRPrXml}<w:t xml:space="preserve">${escapeXml(seg)}</w:t></w:r>`
      );
    }
  }

  if (runsXml.length === 0) return null;
  return `${vaulted.openTag}${vaulted.pPrXml}${vaulted.detachedVisualRuns.join("")}${runsXml.join("")}</w:p>`;
}

/**
 * Pure-TS lossless in-place patcher for `word/document.xml`.
 * Verifies post-patch structural invariants for tables, drawings, pictures, equations, and live fields.
 */
export function patchDocumentXmlLossless(
  documentXml: string,
  rewrittenMap: Record<string, string>
): DocxXmlPatchResult {
  const bodyOpenMatch = documentXml.match(/<w:body(?:\s[^>]*)?>/);
  const bodyCloseIdx = documentXml.lastIndexOf("</w:body>");
  if (!bodyOpenMatch || bodyOpenMatch.index === undefined || bodyCloseIdx === -1) {
    throw new Error("Invalid .docx XML: missing <w:body> element");
  }

  const bodyStart = bodyOpenMatch.index + bodyOpenMatch[0].length;
  const bodyXml = documentXml.slice(bodyStart, bodyCloseIdx);

  const beforeTbl = countXmlOccurrences(bodyXml, /<w:tbl[\s>]/g);
  const beforeDrawing = countXmlOccurrences(bodyXml, /<w:drawing[\s>]/g);
  const beforePict = countXmlOccurrences(bodyXml, /<w:pict[\s>]/g);
  const beforeOMath = countXmlOccurrences(bodyXml, /<m:oMath[\s>]/g);
  const beforeFldBegin = countXmlOccurrences(bodyXml, /<w:fldChar\b[^>]*w:fldCharType="begin"/g);
  const beforeFldSimple = countXmlOccurrences(bodyXml, /<w:fldSimple[\s>]/g);

  let proseCounter = 0;
  let patchedParagraphs = 0;
  let skippedParagraphs = 0;
  let inLockedSectionLevel: number | null = null;
  let inNomenclatureSection = false;

  const patchContainerXml = (containerXml: string): string => {
    const els = scanTopLevelBodyElements(containerXml);
    const outChunks: string[] = [];
    let cursor = 0;

    for (const el of els) {
      if (el.start > cursor) {
        outChunks.push(containerXml.slice(cursor, el.start));
      }
      cursor = el.end;

      if (el.tag === "w:sdt") {
        if (!isSdtLocked(el.xml)) {
          const range = extractSdtContentRange(el.xml);
          if (range) {
            const innerPatched = patchContainerXml(
              el.xml.slice(range.contentStart, range.contentEnd)
            );
            outChunks.push(
              el.xml.slice(0, range.contentStart) + innerPatched + el.xml.slice(range.contentEnd)
            );
            continue;
          }
        }
        outChunks.push(el.xml);
        continue;
      }

      if (el.tag !== "w:p") {
        outChunks.push(el.xml);
        continue;
      }

      const styleVal = getParagraphStyleVal(el.xml);
      const hasLockedXml = LOCKED_OBJECT_XML_RE.test(el.xml);
      const vaulted = extractParagraphWithInlineVault(el.xml);
      const proseDisplayText = vaulted.displayText || "";
      const rawText = extractRawParagraphText(el.xml);
      const hLevel = headingLevelFromStyle(styleVal);

      if (hLevel !== null && rawText) {
        if (LOCKED_SECTION_RE.test(rawText)) {
          inLockedSectionLevel = hLevel;
          inNomenclatureSection = NOMENCLATURE_SECTION_RE.test(rawText);
        } else if (
          inLockedSectionLevel !== null &&
          (hLevel <= inLockedSectionLevel || BODY_SECTION_HEADING_RE.test(rawText))
        ) {
          inLockedSectionLevel = null;
          inNomenclatureSection = false;
        }
      } else if (!hLevel && rawText && rawText.length < 90) {
        if (LOCKED_SECTION_RE.test(rawText)) {
          inLockedSectionLevel = 2;
          inNomenclatureSection = NOMENCLATURE_SECTION_RE.test(rawText);
          outChunks.push(el.xml);
          continue;
        }
        if (
          inNomenclatureSection &&
          BODY_SECTION_HEADING_RE.test(rawText) &&
          rawText.split(/\s+/).length <= 10
        ) {
          inLockedSectionLevel = null;
          inNomenclatureSection = false;
          outChunks.push(el.xml);
          continue;
        }
      }

      const proseWordCount = proseDisplayText
        .replace(/⟦X\d+⟧/g, " ")
        .split(/\s+/)
        .filter(Boolean).length;

      if (inNomenclatureSection && proseWordCount >= 18) {
        inLockedSectionLevel = null;
        inNomenclatureSection = false;
      }

      const isLockedStyle = Boolean(styleVal && LOCKED_STYLE_RE.test(styleVal));
      const isCaption = Boolean(rawText && isStrictDocxCaption(proseDisplayText || rawText));
      const isMetadata = Boolean(rawText && METADATA_TEXT_RE.test(rawText));

      const isLocked =
        hasLockedXml ||
        isLockedStyle ||
        isCaption ||
        isMetadata ||
        inLockedSectionLevel !== null ||
        proseWordCount < 5;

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

    if (cursor < containerXml.length) {
      outChunks.push(containerXml.slice(cursor));
    }
    return outChunks.join("");
  };

  const newBodyXml = patchContainerXml(bodyXml);

  const afterTbl = countXmlOccurrences(newBodyXml, /<w:tbl[\s>]/g);
  const afterDrawing = countXmlOccurrences(newBodyXml, /<w:drawing[\s>]/g);
  const afterPict = countXmlOccurrences(newBodyXml, /<w:pict[\s>]/g);
  const afterOMath = countXmlOccurrences(newBodyXml, /<m:oMath[\s>]/g);
  const afterFldBegin = countXmlOccurrences(newBodyXml, /<w:fldChar\b[^>]*w:fldCharType="begin"/g);
  const afterFldSimple = countXmlOccurrences(newBodyXml, /<w:fldSimple[\s>]/g);

  if (
    beforeTbl !== afterTbl ||
    beforeDrawing !== afterDrawing ||
    beforePict !== afterPict ||
    beforeOMath !== afterOMath ||
    beforeFldBegin !== afterFldBegin ||
    beforeFldSimple !== afterFldSimple
  ) {
    throw new Error(
      `DOCX integrity check failed! Before/After — Tables: ${beforeTbl}/${afterTbl}, Drawings: ${beforeDrawing}/${afterDrawing}, Pictures: ${beforePict}/${afterPict}, Equations: ${beforeOMath}/${afterOMath}, Fields: ${beforeFldBegin}/${afterFldBegin}, FldSimple: ${beforeFldSimple}/${afterFldSimple}`
    );
  }

  return {
    documentXml: documentXml.slice(0, bodyStart) + newBodyXml + documentXml.slice(bodyCloseIdx),
    patchedParagraphs,
    skippedParagraphs,
    tablesPreserved: afterTbl,
    drawingsPreserved: afterDrawing + afterPict,
    equationsPreserved: afterOMath,
  };
}
