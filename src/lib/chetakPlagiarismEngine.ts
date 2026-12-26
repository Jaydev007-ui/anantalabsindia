// Chetak 1.2 — Deterministic Structural Vault, Inline Token Shield & Overlap Verification Engine
// Guarantees that diagrams, figures, tables, equations, code blocks, headings, captions,
// metadata, and references are NEVER sent to the LLM or altered during plagiarism removal.

export type LockedBlockCategory =
  | "image"
  | "diagram"
  | "table"
  | "math"
  | "code"
  | "heading"
  | "caption"
  | "references"
  | "metadata"
  | "hr";

export type ParsedDocBlock =
  | { kind: "locked"; category: LockedBlockCategory; raw: string }
  | { kind: "prose"; id: string; raw: string };

export interface ProseBatchItem {
  id: string;
  text: string;
}

export interface DocumentBlockStats {
  tables: number;
  diagrams: number;
  images: number;
  equations: number;
  references: number;
  prose: number;
}

export interface BlockAuditResult {
  id: string;
  passed: boolean;
  needsSecondPass: boolean;
  overlapPct: number;
  maxConsecutiveMatch: number;
  overlappingPhrases: string[];
  missingTokens: string[];
  missingCitations: string[];
  numbersPreservedPct: number;
  wordRatio: number;
  reasons: string[];
}

export interface PlagiarismAuditReport {
  mode: "docx_lossless" | "pdf_vault" | "canvas_vault";
  totalProseBlocks: number;
  rewrittenBlocks: number;
  secondPassBlocks: number;
  fallbackOriginalBlocks: number;
  avgOverlapPct: number;
  maxConsecutiveMatch: number;
  originalityScorePct: number;
  tablesLocked: number;
  diagramsLocked: number;
  imagesLocked: number;
  equationsLocked: number;
  referencesLocked: number;
  allIntegrityChecksPassed: boolean;
  completedAt: string;
}

const LOCKED_SECTION_HEADING_RE =
  /^(?:(?:\d+(?:\.\d+)*|[IVX]+)\.?\s+)?(?:references|bibliography|works\s+cited|literature\s+cited|declarations?|nomenclature|list\s+of\s+(?:symbols|abbreviations|acronyms)|abbreviations|acronyms|acknowledg(?:e)?ments?|funding|conflict(?:s)?\s+of\s+interest|competing\s+interests?|author(?:\s+s)?\s+contributions?|data\s+availability|ethics?\s+(?:statement|approval)|ethical\s+approval)\b/i;

const CAPTION_LINE_RE =
  /^(?:\*{1,2}|_{1,2})?\s*(?:figure|fig\.?|table|tbl\.?|scheme|algorithm|plate|chart|graph)\s*(?:\d+(?:\.\d+)*|[IVX]+|[A-Z]\.\d+)\s*(?:\*{1,2}|_{1,2})?(?:\s*[:.\-—–]|\s+[A-Z])/i;

const FIGURE_MARKER_RE =
  /^\s*\*\*\s*\[\s*(?:figure|fig\.?)\s+\d+[^\]]*\]\s*\*\*\s*$/i;

const METADATA_LINE_RE =
  /^(?:\*{1,2})?(?:keywords?|key\s+words?|index\s+terms?|authors?|affiliations?|correspond(?:ing|ence)|e-?mail|orcid|doi|received|accepted|published|issn|isbn|journal|volume|issue|pages?|copyright|license|©)(?:\*{1,2})?\s*:/i;

const IMAGE_LINE_RE =
  /^!\[[^\]]*\]\((?:data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=\s]+|https?:\/\/[^\s)]+)\)\s*$/;

const TABLE_SEP_RE = /^\|[\s\-:|]+\|$/;

const STANDALONE_CITATION_RE = /^\[\d+\]\s+\S+|^(\d+)\.\s+[A-Z][a-zA-Z\-']+/;

function countPlainWords(text: string): number {
  const cleaned = text
    .replace(/⟦[TX]\d+⟧/g, " ")
    .replace(/!\[[^\]]*\]\(data:[^)]+\)/g, " ")
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

function getHeadingLevel(line: string): number | null {
  const m = line.match(/^(#{1,6})\s+\S/);
  if (m) return m[1].length;
  return null;
}

function stripHeadingDecoration(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, "")
    .replace(/^\*{1,2}|\*{1,2}$/g, "")
    .replace(/^_{1,2}|_{1,2}$/g, "")
    .trim();
}

function isBoldOnlyHeading(line: string): boolean {
  const t = line.trim();
  const m = t.match(/^\*\*([^*]{2,90})\*\*$/);
  if (!m) return false;
  return LOCKED_SECTION_HEADING_RE.test(m[1].trim());
}

/**
 * Parses a Markdown document into ordered locked vs prose blocks.
 * Locked blocks are NEVER sent to the LLM and are re-inserted byte-for-byte identically.
 */
export function parseDocumentBlocks(markdown: string): {
  blocks: ParsedDocBlock[];
  stats: DocumentBlockStats;
} {
  const normalized = (markdown || "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const blocks: ParsedDocBlock[] = [];
  const stats: DocumentBlockStats = {
    tables: 0,
    diagrams: 0,
    images: 0,
    equations: 0,
    references: 0,
    prose: 0,
  };

  let proseCounter = 0;
  let inLockedSectionLevel: number | null = null;
  let inReferencesSection = false;
  let proseBuf: string[] = [];

  const pushLocked = (category: LockedBlockCategory, raw: string) => {
    const trimmed = raw.trimEnd();
    if (!trimmed) return;
    blocks.push({ kind: "locked", category, raw: trimmed });
    if (category === "table") stats.tables += 1;
    else if (category === "diagram") stats.diagrams += 1;
    else if (category === "image") stats.images += 1;
    else if (category === "math") stats.equations += 1;
    else if (category === "references") stats.references += 1;
  };

  const flushProse = () => {
    const joined = proseBuf.join("\n").trim();
    proseBuf = [];
    if (!joined) return;

    if (inLockedSectionLevel !== null) {
      pushLocked(inReferencesSection ? "references" : "metadata", joined);
      return;
    }

    if (FIGURE_MARKER_RE.test(joined)) {
      pushLocked("diagram", joined);
      return;
    }

    if (IMAGE_LINE_RE.test(joined)) {
      pushLocked("image", joined);
      return;
    }

    if (CAPTION_LINE_RE.test(joined) && !joined.includes("\n")) {
      pushLocked("caption", joined);
      return;
    }

    if (METADATA_LINE_RE.test(joined) && joined.length < 600) {
      pushLocked("metadata", joined);
      return;
    }

    // Short non-prose lines (headers, affiliations, equation numbers, system notices)
    if (countPlainWords(joined) < 6) {
      pushLocked("metadata", joined);
      return;
    }

    // Note blocks like > *[...]*
    if (/^>\s*\*?\[/.test(joined)) {
      pushLocked("metadata", joined);
      return;
    }

    const id = `B${proseCounter++}`;
    blocks.push({ kind: "prose", id, raw: joined });
    stats.prose += 1;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // 1. Fenced code / SVG diagram blocks
    if (trimmed.startsWith("```")) {
      flushProse();
      const lang = trimmed.slice(3).trim().toLowerCase();
      const fenceLines: string[] = [line];
      i++;
      while (i < lines.length) {
        fenceLines.push(lines[i]);
        if (lines[i].trim().startsWith("```")) {
          i++;
          break;
        }
        i++;
      }
      const joined = fenceLines.join("\n");
      const isSvg =
        lang === "svg" ||
        (lang === "xml" && /<svg\b/i.test(joined)) ||
        lang === "mermaid";
      pushLocked(isSvg ? "diagram" : "code", joined);
      continue;
    }

    // 2. Raw inline/multiline <svg>...</svg>
    if (/^<svg\b/i.test(trimmed)) {
      flushProse();
      const svgLines: string[] = [];
      while (i < lines.length) {
        svgLines.push(lines[i]);
        if (/<\/svg>/i.test(lines[i])) {
          i++;
          break;
        }
        i++;
      }
      pushLocked("diagram", svgLines.join("\n"));
      continue;
    }

    // 3. Display math $$...$$ or \[...\]
    if (trimmed.startsWith("$$") || trimmed.startsWith("\\[")) {
      flushProse();
      const isBracket = trimmed.startsWith("\\[");
      const closeDelim = isBracket ? "\\]" : "$$";
      const mathLines: string[] = [line];
      if (trimmed.length > 4 && trimmed.indexOf(closeDelim, 2) !== -1) {
        i++;
      } else {
        i++;
        while (i < lines.length) {
          mathLines.push(lines[i]);
          if (lines[i].includes(closeDelim)) {
            i++;
            break;
          }
          i++;
        }
      }
      pushLocked("math", mathLines.join("\n"));
      continue;
    }

    // 4. Complete GFM Markdown table
    if (
      trimmed.startsWith("|") &&
      i + 1 < lines.length &&
      TABLE_SEP_RE.test(lines[i + 1].trim())
    ) {
      flushProse();
      const tblLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        tblLines.push(lines[i]);
        i++;
      }
      pushLocked("table", tblLines.join("\n"));
      continue;
    }

    // 5. Image lines (base64 or http)
    if (IMAGE_LINE_RE.test(trimmed)) {
      flushProse();
      pushLocked("image", line);
      i++;
      continue;
    }

    // 6. Figure markers (**[Figure N — Caption]**)
    if (FIGURE_MARKER_RE.test(trimmed)) {
      flushProse();
      pushLocked("diagram", line);
      i++;
      continue;
    }

    // 7. Horizontal rule
    if (/^(?:---|\*\*\*|___)\s*$/.test(trimmed)) {
      flushProse();
      pushLocked("hr", line);
      i++;
      continue;
    }

    // 8. Headings (#..######) or bold-only locked section headers
    const hLevel = getHeadingLevel(trimmed);
    const boldLockedHeading = hLevel === null && isBoldOnlyHeading(trimmed);
    if (hLevel !== null || boldLockedHeading) {
      flushProse();
      const effectiveLevel = hLevel ?? 2;
      const cleanHeading = stripHeadingDecoration(trimmed);

      if (LOCKED_SECTION_HEADING_RE.test(cleanHeading)) {
        inLockedSectionLevel = effectiveLevel;
        inReferencesSection = /\b(?:references|bibliography|works\s+cited|literature\s+cited)\b/i.test(
          cleanHeading
        );
      } else if (inLockedSectionLevel !== null && effectiveLevel <= inLockedSectionLevel) {
        inLockedSectionLevel = null;
        inReferencesSection = false;
      }

      pushLocked("heading", line);
      i++;
      continue;
    }

    // 9. Standalone figure/table caption lines
    if (CAPTION_LINE_RE.test(trimmed) && proseBuf.length === 0) {
      const capLines: string[] = [line];
      i++;
      // Keep immediate continuation lines of a multi-line caption together only if blank line follows
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith("|") &&
        !lines[i].trim().startsWith("```") &&
        !lines[i].trim().startsWith("$$") &&
        !IMAGE_LINE_RE.test(lines[i].trim()) &&
        !CAPTION_LINE_RE.test(lines[i].trim()) &&
        getHeadingLevel(lines[i].trim()) === null &&
        capLines.join(" ").length < 320
      ) {
        capLines.push(lines[i]);
        i++;
      }
      pushLocked("caption", capLines.join("\n"));
      continue;
    }

    // 10. Blank line separates paragraphs
    if (!trimmed) {
      flushProse();
      i++;
      continue;
    }

    // 11. Inside locked reference/declaration/nomenclature section: lock line-by-line or paragraph
    if (inLockedSectionLevel !== null) {
      if (inReferencesSection && STANDALONE_CITATION_RE.test(trimmed)) {
        flushProse();
        pushLocked("references", line);
        i++;
        continue;
      }
      proseBuf.push(line);
      i++;
      continue;
    }

    // 12. Standalone metadata line (Keywords:, Authors:, etc.)
    if (METADATA_LINE_RE.test(trimmed) && proseBuf.length === 0) {
      pushLocked("metadata", line);
      i++;
      continue;
    }

    proseBuf.push(line);
    i++;
  }

  flushProse();
  return { blocks, stats };
}

/**
 * Vaults inline math ($...$, \(...\)), inline code (`...`), Markdown links, URLs, and DOIs
 * into immutable `⟦T1⟧`, `⟦T2⟧`, ... tokens. Leaves existing `⟦X\d+⟧` OOXML tokens untouched.
 */
export function protectInlineTokens(text: string): {
  protectedText: string;
  tokenMap: Record<string, string>;
  requiredTokens: string[];
} {
  const tokenMap: Record<string, string> = {};
  let counter = 0;

  const stash = (match: string): string => {
    counter += 1;
    const tok = `⟦T${counter}⟧`;
    tokenMap[tok] = match;
    return tok;
  };

  // Preserve order: links -> URLs -> DOIs -> inline code -> \(...\) -> $...$
  let out = text;

  // Markdown links [label](url)
  out = out.replace(/\[[^\]]+\]\(https?:\/\/[^\s)]+\)/g, stash);

  // Bare URLs
  out = out.replace(/https?:\/\/[^\s<>)\]]+/g, stash);

  // Bare DOIs (not already inside URLs)
  out = out.replace(/\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/g, stash);

  // Inline code spans
  out = out.replace(/`[^`\n]+`/g, stash);

  // Inline LaTeX \(...\)
  out = out.replace(/\\\([\s\S]+?\\\)/g, stash);

  // Inline LaTeX $...$ (avoid matching currency like "$100 to $200" or blank space inside)
  out = out.replace(/(?<!\$)\$(?!\$|\s)([^$\n]*?)(?<!\$|\s)\$(?!\$)/g, (full, inner) => {
    const s = String(inner || "").trim();
    if (!s) return full;
    const hasMath = /[\\^_=+\-*/{}()<>|]/.test(s);
    if (!hasMath && /^\d[\d,.\s]*(?:USD|INR|EUR|GBP|billion|million|thousand|to|or|and)?$/i.test(s)) {
      return full;
    }
    return stash(full);
  });

  // Collect both newly created ⟦T...⟧ tokens and any pre-existing ⟦X...⟧ OOXML tokens
  const existingXmlTokens = out.match(/⟦X\d+⟧/g) || [];
  const requiredTokens = Array.from(new Set([...Object.keys(tokenMap), ...existingXmlTokens]));

  return { protectedText: out, tokenMap, requiredTokens };
}

/**
 * Restores `⟦T1⟧`, `⟦T2⟧`, ... tokens verbatim. Leaves `⟦X\d+⟧` untouched for lossless .docx patching.
 */
export function restoreInlineTokens(
  text: string,
  tokenMap: Record<string, string>
): string {
  let out = text;
  // Sort descending by index so ⟦T10⟧ never collides with ⟦T1⟧
  const entries = Object.entries(tokenMap).sort((a, b) => b[0].length - a[0].length);
  for (const [token, original] of entries) {
    if (out.includes(token)) {
      out = out.split(token).join(original);
    }
  }
  return out;
}

/**
 * Groups prose blocks into API batches bounded by word count and block count.
 */
export function groupProseBlocksIntoBatches(
  items: ProseBatchItem[],
  maxWords = 1050,
  maxBlocks = 10
): ProseBatchItem[][] {
  const batches: ProseBatchItem[][] = [];
  let current: ProseBatchItem[] = [];
  let currentWords = 0;

  for (const item of items) {
    const w = countPlainWords(item.text);
    if (
      current.length > 0 &&
      (current.length >= maxBlocks || currentWords + w > maxWords)
    ) {
      batches.push(current);
      current = [];
      currentWords = 0;
    }
    current.push(item);
    currentWords += w;
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

/**
 * Formats a batch of prose blocks using strict delimiter markers.
 */
export function buildPlagiarismBatchPayload(items: ProseBatchItem[]): string {
  return items
    .map((item) => `<<<${item.id}>>>\n${item.text}\n<<<END_${item.id}>>>`)
    .join("\n\n");
}

/**
 * Parses `<<<ID>>>...<<<END_ID>>>` blocks from the LLM response.
 */
export function parsePlagiarismBatchResponse(
  raw: string,
  expectedIds: string[]
): Record<string, string> {
  const cleaned = (raw || "")
    .replace(/^```(?:markdown|md|text)?\s*\n/i, "")
    .replace(/\n```\s*$/, "")
    .trim();

  const result: Record<string, string> = {};
  for (const id of expectedIds) {
    const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const exactRe = new RegExp(
      `<<<\\s*${escapedId}\\s*>>>\\s*([\\s\\S]*?)\\s*<<<\\s*END_${escapedId}\\s*>>>`,
      "i"
    );
    const match = cleaned.match(exactRe);
    if (match && match[1]?.trim()) {
      result[id] = match[1].trim();
      continue;
    }
    // Tolerant fallback: up to next <<< marker or end of string
    const openRe = new RegExp(
      `<<<\\s*${escapedId}\\s*>>>\\s*([\\s\\S]*?)(?=<<<\\s*(?:END_)?[A-Z]\\d+\\s*>>>|$)`,
      "i"
    );
    const openMatch = cleaned.match(openRe);
    if (openMatch && openMatch[1]?.trim()) {
      result[id] = openMatch[1].trim();
    }
  }
  return result;
}

function tokenizeForOverlap(text: string): string[] {
  return text
    .replace(/⟦[TX]\d+⟧/g, " ")
    .replace(/\[\d+(?:\s*[-–,]\s*\d+)*\]/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9\-']+/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^['\-]+|['\-]+$/g, ""))
    .filter((w) => w.length > 0);
}

/**
 * Computes n-gram containment overlap (%) and longest consecutive matching word run
 * between original and rewritten text.
 */
export function computeShingleOverlap(
  original: string,
  rewritten: string,
  n = 5
): {
  overlapPct: number;
  maxConsecutiveMatch: number;
  overlappingPhrases: string[];
} {
  const origWords = tokenizeForOverlap(original);
  const newWords = tokenizeForOverlap(rewritten);

  if (origWords.length === 0 || newWords.length === 0) {
    return { overlapPct: 0, maxConsecutiveMatch: 0, overlappingPhrases: [] };
  }

  // Longest contiguous common word run (sliding index lookup)
  const positions = new Map<string, number[]>();
  for (let i = 0; i < origWords.length; i++) {
    const w = origWords[i];
    const arr = positions.get(w);
    if (arr) arr.push(i);
    else positions.set(w, [i]);
  }

  let maxConsecutiveMatch = 0;
  let bestPhrase = "";
  const longPhrases = new Set<string>();

  for (let j = 0; j < newWords.length; j++) {
    const starts = positions.get(newWords[j]);
    if (!starts) continue;
    for (const i of starts) {
      // Only extend from run starts to avoid O(n^2) redundant work
      if (i > 0 && j > 0 && origWords[i - 1] === newWords[j - 1]) continue;
      let len = 0;
      while (
        i + len < origWords.length &&
        j + len < newWords.length &&
        origWords[i + len] === newWords[j + len]
      ) {
        len++;
      }
      if (len > maxConsecutiveMatch) {
        maxConsecutiveMatch = len;
        bestPhrase = newWords.slice(j, j + len).join(" ");
      }
      if (len >= Math.max(5, n)) {
        longPhrases.add(newWords.slice(j, j + Math.min(len, 10)).join(" "));
      }
    }
  }

  // N-gram containment overlap
  if (origWords.length < n || newWords.length < n) {
    const overlapPct =
      maxConsecutiveMatch >= Math.min(origWords.length, newWords.length)
        ? 100
        : Math.round((maxConsecutiveMatch / Math.max(1, newWords.length)) * 1000) / 10;
    return {
      overlapPct,
      maxConsecutiveMatch,
      overlappingPhrases: bestPhrase && maxConsecutiveMatch >= 4 ? [bestPhrase] : [],
    };
  }

  const origShingles = new Set<string>();
  for (let i = 0; i <= origWords.length - n; i++) {
    origShingles.add(origWords.slice(i, i + n).join(" "));
  }

  let matches = 0;
  const totalNewShingles = newWords.length - n + 1;
  const matchedSamples: string[] = [];
  for (let j = 0; j <= newWords.length - n; j++) {
    const sh = newWords.slice(j, j + n).join(" ");
    if (origShingles.has(sh)) {
      matches++;
      if (matchedSamples.length < 8) {
        matchedSamples.push(sh);
      }
    }
  }

  const overlapPct = Math.round((matches / Math.max(1, totalNewShingles)) * 1000) / 10;
  const overlappingPhrases = Array.from(
    new Set([...longPhrases, ...matchedSamples])
  ).slice(0, 8);

  return { overlapPct, maxConsecutiveMatch, overlappingPhrases };
}

function extractCitations(text: string): string[] {
  const withoutTokens = text.replace(/⟦[TX]\d+⟧/g, " ");
  const numericCites = withoutTokens.match(/\[\d+(?:\s*[-–,]\s*\d+)*\]/g) || [];
  const authorYearCites =
    withoutTokens.match(/\([A-Z][a-zA-Z\-']+(?:\s+(?:et\s+al\.?|&|and)\s+[A-Z]?[a-zA-Z\-'.]*)?,\s*\d{4}[a-z]?\)/g) ||
    [];
  return Array.from(new Set([...numericCites, ...authorYearCites].map((c) => c.trim())));
}

function extractKeyNumbers(text: string): string[] {
  // Remove tokens & bracketed citations before extracting empirical numeric values
  const cleaned = text
    .replace(/⟦[TX]\d+⟧/g, " ")
    .replace(/\[\d+(?:\s*[-–,]\s*\d+)*\]/g, " ")
    .replace(/\(?\b(?:19|20)\d{2}[a-z]?\)?/g, (m) => m); // keep years too
  const matches = cleaned.match(/(?<![a-zA-Z0-9_])[-+]?\d+(?:,\d{3})*(?:\.\d+)?%?(?![a-zA-Z0-9_])/g) || [];
  return Array.from(
    new Set(
      matches
        .map((m) => m.replace(/,/g, ""))
        .filter((m) => m.length >= 1)
    )
  );
}

/**
 * Deterministically audits a rewritten prose block against its original:
 * - 5-gram overlap <= 10%
 * - max consecutive matching word run < 6
 * - 100% inline vault token retention (⟦T...⟧ and ⟦X...⟧)
 * - 100% citation retention
 * - numeric fidelity
 * - length sanity (0.55 <= ratio <= 1.75)
 */
export function auditRewrittenBlock(
  original: string,
  rewritten: string,
  requiredTokens: string[] = [],
  blockId = "B0"
): BlockAuditResult {
  const cleanOrig = (original || "").trim();
  const cleanNew = (rewritten || "").trim();
  const reasons: string[] = [];

  if (!cleanNew) {
    return {
      id: blockId,
      passed: false,
      needsSecondPass: true,
      overlapPct: 100,
      maxConsecutiveMatch: countPlainWords(cleanOrig),
      overlappingPhrases: [],
      missingTokens: [...requiredTokens],
      missingCitations: extractCitations(cleanOrig),
      numbersPreservedPct: 0,
      wordRatio: 0,
      reasons: ["Empty rewrite returned"],
    };
  }

  const { overlapPct, maxConsecutiveMatch, overlappingPhrases } =
    computeShingleOverlap(cleanOrig, cleanNew, 5);

  const missingTokens = requiredTokens.filter((tok) => !cleanNew.includes(tok));
  const origCitations = extractCitations(cleanOrig);
  const missingCitations = origCitations.filter((c) => !cleanNew.includes(c));

  const origNumbers = extractKeyNumbers(cleanOrig);
  const normalizedNewForNums = cleanNew.replace(/,/g, "");
  let preservedNums = 0;
  for (const num of origNumbers) {
    const escaped = num.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const numRe = new RegExp(`(?<![a-zA-Z0-9.])${escaped}(?![a-zA-Z0-9.])`);
    if (numRe.test(normalizedNewForNums)) preservedNums++;
  }
  const numbersPreservedPct =
    origNumbers.length === 0
      ? 100
      : Math.round((preservedNums / origNumbers.length) * 1000) / 10;

  const origWords = Math.max(1, countPlainWords(cleanOrig));
  const newWords = countPlainWords(cleanNew);
  const wordRatio = Math.round((newWords / origWords) * 100) / 100;

  if (overlapPct > 10) reasons.push(`5-gram overlap ${overlapPct}% exceeds 10%`);
  if (maxConsecutiveMatch >= 6) {
    reasons.push(`Longest consecutive match is ${maxConsecutiveMatch} words (max allowed: 5)`);
  }
  if (missingTokens.length > 0) {
    reasons.push(`Missing protected inline tokens: ${missingTokens.join(", ")}`);
  }
  if (missingCitations.length > 0) {
    reasons.push(`Missing citations: ${missingCitations.join(", ")}`);
  }
  if (numbersPreservedPct < 100 && origNumbers.length > 0) {
    reasons.push(`Only ${numbersPreservedPct}% of original numbers preserved`);
  }
  if (origWords >= 12 && (wordRatio < 0.55 || wordRatio > 1.75)) {
    reasons.push(`Word ratio ${wordRatio}x outside safe range (0.55x–1.75x)`);
  }

  const passed = reasons.length === 0;
  return {
    id: blockId,
    passed,
    needsSecondPass: !passed,
    overlapPct,
    maxConsecutiveMatch,
    overlappingPhrases,
    missingTokens,
    missingCitations,
    numbersPreservedPct,
    wordRatio,
    reasons,
  };
}

/**
 * Reassembles a document from ParsedDocBlock[] and rewrittenMap,
 * guaranteeing that every locked block is byte-for-byte identical to the source.
 */
export function reassembleDocumentBlocks(
  blocks: ParsedDocBlock[],
  rewrittenMap: Record<string, string>
): string {
  return blocks
    .map((block) => {
      if (block.kind === "locked") return block.raw;
      const replacement = rewrittenMap[block.id];
      return typeof replacement === "string" && replacement.trim().length > 0
        ? replacement.trim()
        : block.raw;
    })
    .filter((s) => s.length > 0)
    .join("\n\n");
}

/**
 * Aggregates per-block audit results into a document-level verified report.
 */
export function computeDocumentPlagiarismReport(params: {
  mode: "docx_lossless" | "pdf_vault" | "canvas_vault";
  audits: BlockAuditResult[];
  secondPassBlocks: number;
  fallbackOriginalBlocks: number;
  tablesLocked: number;
  diagramsLocked: number;
  imagesLocked: number;
  equationsLocked: number;
  referencesLocked: number;
}): PlagiarismAuditReport {
  const totalProseBlocks = params.audits.length;
  const rewrittenBlocks = Math.max(0, totalProseBlocks - params.fallbackOriginalBlocks);

  const avgOverlapPct =
    totalProseBlocks === 0
      ? 0
      : Math.round(
          (params.audits.reduce((sum, a) => sum + a.overlapPct, 0) / totalProseBlocks) * 10
        ) / 10;

  const maxConsecutiveMatch = params.audits.reduce(
    (max, a) => Math.max(max, a.maxConsecutiveMatch),
    0
  );

  const originalityScorePct = Math.max(0, Math.min(100, Math.round((100 - avgOverlapPct) * 10) / 10));
  const allIntegrityChecksPassed =
    params.fallbackOriginalBlocks === 0 &&
    params.audits.every((a) => a.missingTokens.length === 0 && a.missingCitations.length === 0);

  return {
    mode: params.mode,
    totalProseBlocks,
    rewrittenBlocks,
    secondPassBlocks: params.secondPassBlocks,
    fallbackOriginalBlocks: params.fallbackOriginalBlocks,
    avgOverlapPct,
    maxConsecutiveMatch,
    originalityScorePct,
    tablesLocked: params.tablesLocked,
    diagramsLocked: params.diagramsLocked,
    imagesLocked: params.imagesLocked,
    equationsLocked: params.equationsLocked,
    referencesLocked: params.referencesLocked,
    allIntegrityChecksPassed,
    completedAt: new Date().toISOString(),
  };
}
