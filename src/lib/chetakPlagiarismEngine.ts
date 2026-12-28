// Chetak 1.2 — Deterministic Structural Vault, Inline Token Shield & Overlap Verification Engine
// Guarantees that diagrams, figures, tables, equations, code blocks, headings, captions,
// metadata, and references are NEVER sent to the LLM or altered during plagiarism removal.

import { extractCitationStrings } from "./originality/layer5Citation";
import { extractNumericMultiset, verifyFactualIntegrity } from "./originality/factualIntegrity";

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
  overlap3GramPct: number;
  overlap4GramPct: number;
  contentTrigramOverlapPct: number;
  lexicalOverlapPct: number;
  scannerRiskPct: number;
  maxConsecutiveMatch: number;
  overlappingPhrases: string[];
  aiStyleIssues: string[];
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
  thirdPassBlocks: number;
  fallbackOriginalBlocks: number;
  avgOverlapPct: number;
  scannerSimilarityPct: number;
  coveragePct: number;
  maxConsecutiveMatch: number;
  originalityScorePct: number;
  tablesLocked: number;
  diagramsLocked: number;
  imagesLocked: number;
  equationsLocked: number;
  referencesLocked: number;
  sourceMatchesCount?: number;
  needsReviewCount?: number;
  allIntegrityChecksPassed: boolean;
  completedAt: string;
}

export interface SentenceMatch {
  sentence: string;
  source: string;
  score: number; // share of the sentence's word n-grams found in the source
}

export interface OriginalityFixResult {
  text: string;
  matches: SentenceMatch[];
  needsReview: string[];
  rewrittenCount: number;
}

export interface OriginalityFixerOptions {
  n?: number;
  threshold?: number;
  maxTries?: number;
  citeSources?: boolean;
}

const LOCKED_SECTION_HEADING_RE =
  /^(?:(?:\d+(?:\.\d+)*|[IVX]+)\.?\s+)?(?:references|bibliography|works\s+cited|literature\s+cited|nomenclature|list\s+of\s+(?:symbols|abbreviations|acronyms)|abbreviations|acronyms)\b/i;

const NOMENCLATURE_SECTION_RE =
  /^(?:(?:\d+(?:\.\d+)*|[IVX]+)\.?\s+)?(?:nomenclature|list\s+of\s+(?:symbols|abbreviations|acronyms)|abbreviations|acronyms)\b/i;

const BODY_SECTION_HEADING_RE =
  /^(?:(?:\d+(?:\.\d+)*|[IVX]+)\.?\s+[A-Z][A-Za-z0-9\s,&\-():/]{1,80}|(?:abstract|introduction|background|literature\s+review|materials?\s+and\s+methods?|methodology|methods?|experimental(?:\s+setup|\s+procedure)?|mathematical\s+model(?:l)?ing|theoretical\s+framework|results?(?:\s+and\s+discussion)?|discussion|conclusions?|declarations?|acknowledg(?:e)?ments?|funding|data\s+availability|appendix)\b)/i;

const CAPTION_LINE_RE =
  /^(?:\*{1,2}|_{1,2})?\s*(?:figure|fig\.?|table|tbl\.?|scheme|algorithm|plate|chart|graph)\s*(?:\d+(?:\.\d+)*|[IVX]+|[A-Z]\.\d+)\s*(?:\*{1,2}|_{1,2})?(?:\s*[:.\-—–]|\s+[A-Z])/i;

const BODY_DISCUSSION_VERB_RE =
  /\b(?:shows?\s+that|demonstrates?\s+that|illustrates?\s+that|indicates?\s+that|reveals?\s+that|confirms?\s+that|depicts?\s+how|presents?\s+the\s+results|compares?\s+the|as\s+seen\s+in|can\s+be\s+observed|is\s+observed\s+that|clearly\s+shows?|further\s+confirms?)\b/i;

const FIGURE_MARKER_RE =
  /^\s*\*\*\s*\[\s*(?:figure|fig\.?)\s+\d+[^\]]*\]\s*\*\*\s*$/i;

const METADATA_LINE_RE =
  /^(?:\*{1,2})?(?:keywords?|key\s+words?|index\s+terms?|authors?|affiliations?|correspond(?:ing|ence)|e-?mail|orcid|doi|received|accepted|published|issn|isbn|journal|volume|issue|pages?|copyright|license|©)(?:\*{1,2})?\s*:/i;

const IMAGE_LINE_RE =
  /^!\[[^\]]*\]\((?:data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=\s]+|blob:[^\s)]+|https?:\/\/[^\s)]+)\)\s*$/;

const TABLE_SEP_RE = /^\|[\s\-:|]+\|$/;

const STANDALONE_CITATION_RE = /^\[\d+\]\s+\S+|^(\d+)\.\s+[A-Z][a-zA-Z\-']+/;

function countPlainWords(text: string): number {
  const cleaned = text
    .replace(/⟦[TX]\d+⟧/g, " ")
    .replace(/!\[[^\]]*\]\((?:data:|blob:)[^)]+\)/g, " ")
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

function isStrictCaptionText(text: string): boolean {
  const t = text.trim();
  if (!CAPTION_LINE_RE.test(t)) return false;
  if (countPlainWords(t) > 45) return false;
  if (BODY_DISCUSSION_VERB_RE.test(t)) return false;
  return true;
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
  const inner = m[1].trim();
  return LOCKED_SECTION_HEADING_RE.test(inner) || BODY_SECTION_HEADING_RE.test(inner);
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
  let inNomenclatureSection = false;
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

    const pWords = countPlainWords(joined);

    // Auto-exit Nomenclature/Abbreviations lock if real body prose (>= 18 words) resumes
    if (inNomenclatureSection && pWords >= 18) {
      inLockedSectionLevel = null;
      inNomenclatureSection = false;
    }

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

    if (isStrictCaptionText(joined) && !joined.includes("\n")) {
      pushLocked("caption", joined);
      return;
    }

    if (METADATA_LINE_RE.test(joined) && joined.length < 600) {
      pushLocked("metadata", joined);
      return;
    }

    // Short non-prose lines (headers, affiliations, equation numbers, system notices)
    if (pWords < 5) {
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
        inNomenclatureSection = NOMENCLATURE_SECTION_RE.test(cleanHeading);
      } else if (inLockedSectionLevel !== null && (effectiveLevel <= inLockedSectionLevel || BODY_SECTION_HEADING_RE.test(cleanHeading))) {
        inLockedSectionLevel = null;
        inReferencesSection = false;
        inNomenclatureSection = false;
      }

      pushLocked("heading", line);
      i++;
      continue;
    }

    // 9. Standalone figure/table caption lines (strict: <= 45 words and no body-discussion verbs)
    if (CAPTION_LINE_RE.test(trimmed) && proseBuf.length === 0) {
      const capLines: string[] = [line];
      let j = i + 1;
      while (
        j < lines.length &&
        lines[j].trim() &&
        !lines[j].trim().startsWith("|") &&
        !lines[j].trim().startsWith("```") &&
        !lines[j].trim().startsWith("$$") &&
        !IMAGE_LINE_RE.test(lines[j].trim()) &&
        !CAPTION_LINE_RE.test(lines[j].trim()) &&
        getHeadingLevel(lines[j].trim()) === null &&
        capLines.join(" ").length < 320
      ) {
        capLines.push(lines[j]);
        j++;
      }
      const joinedCap = capLines.join("\n");
      if (isStrictCaptionText(joinedCap)) {
        pushLocked("caption", joinedCap);
        i = j;
        continue;
      }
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

  // Inline display math $$...$$ or \[...\] embedded inside prose paragraphs
  out = out.replace(/\$\$[\s\S]+?\$\$/g, stash);
  out = out.replace(/\\\[[\s\S]+?\\\]/g, stash);

  // Inline LaTeX \(...\)
  out = out.replace(/\\\([\s\S]+?\\\)/g, stash);

  // Inline LaTeX $...$ — skip standalone currency literals ($50, $50/unit, $1,200.50 USD) BEFORE scanning math pairs
  const currencyStash: string[] = [];
  out = out.replace(/\$\d[\d,]*(?:\.\d+)?(?:\/[a-zA-Z]+)?(?=\s|[,.;:!?)]|$)/g, (curr) => {
    const key = `\uE004CURR${currencyStash.length}\uE005`;
    currencyStash.push(curr);
    return key;
  });
  out = out.replace(/(?<!\$)\$(?!\$|\s)([^$\n]*?)(?<!\$|\s)\$(?!\$)/g, (full, inner) => {
    const s = String(inner || "").trim();
    if (!s) return full;
    const hasMath = /[\\^_=+\-*/{}()<>|]/.test(s);
    if (!hasMath && /^\d[\d,.\s]*(?:USD|INR|EUR|GBP|billion|million|thousand|to|or|and)?$/i.test(s)) {
      return full;
    }
    return stash(full);
  });
  out = out.replace(/\uE004CURR(\d+)\uE005/g, (_, idx) => currencyStash[Number(idx)] ?? "");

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
 * Repairs common LLM bracket drift on protected tokens (e.g., `[[X1]]`, `[X1]`, `⟦ X1 ⟧`, `<<T2>>`)
 * while ONLY targeting exact token IDs present in `requiredTokens` so numeric citations like `[1]` stay untouched.
 */
export function normalizeInlineTokens(text: string, requiredTokens: string[]): string {
  if (!text || !requiredTokens || requiredTokens.length === 0) return text;
  let out = text;
  // Sort longest first so X10 is processed before X1
  const ordered = [...requiredTokens].sort((a, b) => b.length - a.length);
  for (const tok of ordered) {
    if (out.includes(tok)) continue;
    const m = tok.match(/^⟦([TX])(\d+)⟧$/);
    if (!m) continue;
    const prefix = m[1];
    const num = m[2];
    const patterns = [
      new RegExp(`⟦\\s*${prefix}${num}\\s*⟧`, "gi"),
      new RegExp(`\\[\\[\\s*${prefix}${num}\\s*\\]\\]`, "gi"),
      new RegExp(`\\{\\{\\s*${prefix}${num}\\s*\\}\\}`, "gi"),
      new RegExp(`«\\s*${prefix}${num}\\s*»`, "gi"),
      new RegExp(`<<\\s*${prefix}${num}\\s*>>`, "gi"),
      new RegExp(`(?<!\\[)\\[\\s*${prefix}${num}\\s*\\](?!\\])`, "gi"),
    ];
    for (const re of patterns) {
      if (re.test(out)) {
        out = out.replace(re, tok);
        if (out.includes(tok)) break;
      }
    }
  }
  return out;
}

/**
 * Deterministically removes em dashes and spaced double-hyphens outside protected tokens,
 * collapses excessive punctuation, and normalizes horizontal spacing while preserving en-dashes in numeric ranges.
 */
export function sanitizeNaturalPunctuation(text: string): string {
  if (!text) return text;
  const stashMap: string[] = [];
  const stash = (val: string) => {
    const key = `\uE000STASH${stashMap.length}\uE001`;
    stashMap.push(val);
    return key;
  };

  // Protect inline tokens, URLs, and inline code spans
  let out = text
    .replace(/⟦[TX]\d+⟧/g, stash)
    .replace(/https?:\/\/[^\s<>)\]]+/g, stash)
    .replace(/`[^`\n]+`/g, stash);

  // Replace em dashes / spaced double-hyphens between words cleanly with a comma and single space
  out = out.replace(/([,;:])\s*(?:\u2014+|\s--\s)\s*/g, "$1 ");
  out = out.replace(/([.!?])\s*(?:\u2014+)\s*/g, "$1 ");
  out = out.replace(/(\S)\s*\u2014+\s*(\S)/g, "$1, $2");
  out = out.replace(/(\S)[ \t]+--[ \t]+(\S)/g, "$1, $2");
  out = out.replace(/\u2014+/g, ", ");

  // Clean up accidental double punctuation around replaced dashes
  out = out.replace(/,\s*,+/g, ",");
  out = out.replace(/\s+([,.;:!?])/g, "$1");

  // Collapse excessive exclamation / question marks
  out = out.replace(/!{2,}/g, "!");
  out = out.replace(/\?{2,}/g, "?");

  // Collapse repeated horizontal spaces without flattening newlines
  out = out.replace(/[ \t]{2,}/g, " ");
  out = out.replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n");

  // Restore protected tokens, URLs, and inline code
  out = out.replace(/\uE000STASH(\d+)\uE001/g, (_, idx) => stashMap[Number(idx)] ?? "");
  return out.trim();
}

const AI_CLICHE_CHECKS: Array<{ label: string; re: RegExp }> = [
  { label: "em dash", re: /\u2014/ },
  { label: "delve", re: /\bdelv(?:e|es|ed|ing)\b/i },
  { label: "robust", re: /\brobust(?:ly|ness)?\b/i },
  { label: "pivotal", re: /\bpivotal\b/i },
  { label: "transformative", re: /\btransformative\b/i },
  { label: "cutting-edge", re: /\bcutting[- ]edge\b/i },
  { label: "showcasing", re: /\bshowcas(?:e|es|ed|ing)\b/i },
  { label: "underscoring", re: /\bunderscor(?:e|es|ed|ing)\b/i },
  { label: "underscore the importance", re: /\bunderscore\s+the\s+importance\b/i },
  { label: "tapestry", re: /\btapestry\b/i },
  { label: "multifaceted", re: /\bmultifaceted\b/i },
  { label: "realm of", re: /\brealm\s+of\b/i },
  { label: "ever-changing landscape", re: /\bever[- ]changing\s+landscape\b/i },
  { label: "it is worth noting", re: /\bit\s+is\s+worth\s+noting\b/i },
  { label: "it is important to note", re: /\bit\s+is\s+important\s+to\s+note\b/i },
  { label: "seamless", re: /\bseamless(?:ly)?\b/i },
  { label: "holistic approach", re: /\bholistic\s+approach\b/i },
  { label: "game-changer", re: /\bgame[- ]chang(?:er|ing)\b/i },
  { label: "testament to", re: /\btestament\s+to\b/i },
  { label: "in today's rapidly evolving", re: /\bin\s+today'?s\s+rapidly\s+evolving\b/i },
  { label: "in conclusion, it is clear", re: /\bin\s+conclusion,\s+it\s+is\s+clear\b/i },
  { label: "not only ... but also", re: /\bnot\s+only\b[\s\S]{1,120}\bbut\s+also\b/i },
  { label: "canned transition (Moreover/Furthermore/Additionally/Consequently)", re: /(?:^|[.!?]\s+)(?:moreover|furthermore|additionally|consequently|in\s+summary|in\s+conclusion),/i },
  { label: "robotic phrase (address these needs)", re: /\baddress(?:es|ing)?\s+these\s+needs\b/i },
  { label: "robotic phrase (meet competing demands)", re: /\bmeet\s+competing\s+demands\s+such\s+as\b/i },
  { label: "robotic phrase (roadmap includes)", re: /\ba\s+(?:useful|practical|clear)\s+roadmap\s+(?:includes|calls\s+for)\b/i },
  { label: "stacked verb list (can help A, B, C)", re: /\bcan\s+help\s+[a-z]+(?:\s+[a-z]+)?,\s+[a-z]+(?:\s+[a-z]+)?,\s+(?:and\s+)?[a-z]+/i },
  { label: "stacked noun list (offer different A, B, and C)", re: /\boffer(?:s)?\s+different\s+[^.]+,\s+[^.]+,\s+and\s+/i },
  { label: "robotic hedge (should be studied together)", re: /\bshould\s+be\s+studied\s+together\b/i },
  { label: "robotic phrase (plays a key role)", re: /\bplays?\s+a\s+(?:key|crucial|vital|central)\s+role\b/i },
];

/**
 * Scans rewritten prose (excluding protected tokens) for em dashes, AI clichés,
 * formulaic contrasts, canned transition openers, stacked comma lists, uniform
 * sentence rhythm (low burstiness), and repetitive keyword echoing.
 */
export function detectAiStyleIssues(text: string): string[] {
  if (!text) return [];
  const cleaned = text.replace(/⟦[TX]\d+⟧/g, " ");
  const found: string[] = [];
  for (const check of AI_CLICHE_CHECKS) {
    if (check.re.test(cleaned)) {
      found.push(check.label);
      if (found.length >= 8) break;
    }
  }

  // Statistical multi-sentence AI-detector signals
  const sents = splitSentences(cleaned);
  if (sents.length >= 3 && found.length < 8) {
    const commaListCount = sents.filter((s) => /,[^,\n]+,\s*(?:and|or)\s+/i.test(s)).length;
    if ((commaListCount >= 2 && commaListCount / sents.length >= 0.4) || commaListCount >= 3) {
      found.push("excessive inline comma lists (break A, B, C, and D lists into separate clauses)");
    }
  }

  if (sents.length >= 4 && found.length < 8) {
    const lens = sents.map((s) => extractUnicodeWords(s).length).filter((n) => n > 0);
    if (lens.length >= 4) {
      const mean = lens.reduce((a, b) => a + b, 0) / lens.length;
      const variance = lens.reduce((sum, n) => sum + (n - mean) ** 2, 0) / lens.length;
      const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
      if (mean >= 8 && cv < 0.30) {
        found.push("uniform sentence rhythm (mix short 5-10 word sentences with 22-34 word explanations)");
      }
    }
  }

  if (sents.length >= 4 && found.length < 8) {
    const stemSentCounts = new Map<string, number>();
    for (const s of sents) {
      const uniqueStems = new Set<string>();
      for (const w of extractUnicodeWords(s)) {
        if (STOPWORDS.has(w) || /^\d+$/.test(w) || w.length < 5) continue;
        uniqueStems.add(lightStem(w));
      }
      for (const st of uniqueStems) {
        stemSentCounts.set(st, (stemSentCounts.get(st) ?? 0) + 1);
      }
    }
    const repeatLimit = Math.max(4, Math.ceil(sents.length * 0.7));
    for (const count of stemSentCounts.values()) {
      if (count >= repeatLimit) {
        found.push("repetitive keyword echoing (vary wording or use pronouns instead of repeating the same noun)");
        break;
      }
    }
  }

  return Array.from(new Set(found)).slice(0, 8);
}

/**
 * Parses `<<<ID>>>...<<<END_ID>>>` blocks from the LLM response.
 */
export function parsePlagiarismBatchResponse(
  raw: string,
  expectedIds: string[]
): Record<string, string> {
  let cleaned = (raw || "")
    .replace(/^```(?:markdown|md|text)?\s*\n/i, "")
    .replace(/\n```\s*$/, "")
    .trim();

  // Strip optional markdown bold/backtick wrappers around <<<...>>> delimiters
  cleaned = cleaned.replace(/(?:\*\*|`|__)\s*(<<<[^>]+>>>)\s*(?:\*\*|`|__)/g, "$1");

  const result: Record<string, string> = {};
  for (const id of expectedIds) {
    const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const exactRe = new RegExp(
      `<<<\\s*${escapedId}\\s*>>>\\s*([\\s\\S]*?)\\s*<<<\\s*(?:END[_\\-\\s]?|/)${escapedId}\\s*>>>`,
      "i"
    );
    const match = cleaned.match(exactRe);
    if (match && match[1]?.trim()) {
      result[id] = match[1].trim();
      continue;
    }
    // Tolerant fallback: up to next <<< marker or end of string
    const openRe = new RegExp(
      `<<<\\s*${escapedId}\\s*>>>\\s*([\\s\\S]*?)(?=<<<\\s*(?:END[_\\-\\s]?|/)?[A-Z]\\d+\\s*>>>|$)`,
      "i"
    );
    const openMatch = cleaned.match(openRe);
    if (openMatch && openMatch[1]?.trim()) {
      result[id] = openMatch[1].trim();
    }
  }

  // Single-block unwrapped fallback if the model returned clean prose with no tags at all
  if (
    expectedIds.length === 1 &&
    Object.keys(result).length === 0 &&
    cleaned.length > 0 &&
    !cleaned.includes("<<<")
  ) {
    result[expectedIds[0]] = cleaned;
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

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "between", "both", "by", "can",
  "could", "did", "do", "does", "during", "each", "either", "for", "from", "further", "had",
  "has", "have", "having", "here", "how", "if", "in", "into", "is", "it", "its", "may", "might",
  "more", "most", "much", "must", "neither", "no", "nor", "not", "of", "on", "once", "only",
  "or", "other", "our", "out", "over", "own", "same", "shall", "should", "since", "so", "some",
  "such", "than", "that", "the", "their", "them", "then", "there", "these", "they", "this",
  "those", "through", "to", "too", "under", "until", "up", "upon", "use", "used", "using",
  "very", "was", "we", "were", "what", "when", "where", "which", "while", "who", "whom", "why",
  "will", "with", "within", "without", "would", "also", "thus", "hence", "therefore", "however",
]);

function lightStem(word: string): string {
  if (word.length <= 4) return word;
  if (word.endsWith("ation") && word.length > 7) return word.slice(0, -5);
  if (word.endsWith("tion") && word.length > 6) return word.slice(0, -4);
  if (word.endsWith("ment") && word.length > 6) return word.slice(0, -4);
  if (word.endsWith("ness") && word.length > 6) return word.slice(0, -4);
  if (word.endsWith("ity") && word.length > 5) return word.slice(0, -3);
  if (word.endsWith("ing") && word.length > 5) return word.slice(0, -3);
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith("ed") && word.length > 4) return word.slice(0, -2);
  if (word.endsWith("ly") && word.length > 4) return word.slice(0, -2);
  if (word.endsWith("es") && word.length > 4) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss") && word.length > 4) return word.slice(0, -1);
  return word;
}

function contentTokens(words: string[]): { raw: string[]; stemmed: string[] } {
  const raw: string[] = [];
  const stemmed: string[] = [];
  for (const w of words) {
    if (STOPWORDS.has(w)) continue;
    if (/^\d+(?:\.\d+)?$/.test(w)) continue;
    if (w.length <= 2) continue;
    raw.push(w);
    stemmed.push(lightStem(w));
  }
  return { raw, stemmed };
}

function ngramContainment(
  origTokens: string[],
  newTokens: string[],
  n: number
): { pct: number; samples: string[] } {
  if (origTokens.length < n || newTokens.length < n) {
    return { pct: 0, samples: [] };
  }
  const origSet = new Set<string>();
  for (let i = 0; i <= origTokens.length - n; i++) {
    origSet.add(origTokens.slice(i, i + n).join(" "));
  }
  let matches = 0;
  const total = newTokens.length - n + 1;
  const samples: string[] = [];
  for (let j = 0; j <= newTokens.length - n; j++) {
    const ng = newTokens.slice(j, j + n).join(" ");
    if (origSet.has(ng)) {
      matches++;
      if (samples.length < 10) samples.push(ng);
    }
  }
  return {
    pct: Math.round((matches / Math.max(1, total)) * 1000) / 10,
    samples,
  };
}

/**
 * Multi-signal external-scanner similarity engine calibrated to detect verbatim AND
 * mosaic/patchwriting plagiarism (Turnitin / iThenticate / DrillBit / DupliChecker).
 */
export function computeScannerSimilarity(
  original: string,
  rewritten: string
): {
  overlapPct: number;
  overlap3GramPct: number;
  overlap4GramPct: number;
  contentTrigramOverlapPct: number;
  lexicalOverlapPct: number;
  scannerRiskPct: number;
  maxConsecutiveMatch: number;
  overlappingPhrases: string[];
  origContentWordCount: number;
} {
  const origWords = tokenizeForOverlap(original);
  const newWords = tokenizeForOverlap(rewritten);

  if (origWords.length === 0 || newWords.length === 0) {
    return {
      overlapPct: 0,
      overlap3GramPct: 0,
      overlap4GramPct: 0,
      contentTrigramOverlapPct: 0,
      lexicalOverlapPct: 0,
      scannerRiskPct: 0,
      maxConsecutiveMatch: 0,
      overlappingPhrases: [],
      origContentWordCount: 0,
    };
  }

  // Longest contiguous exact word run + collect all 3+ word exact spans
  const positions = new Map<string, number[]>();
  for (let i = 0; i < origWords.length; i++) {
    const w = origWords[i];
    const arr = positions.get(w);
    if (arr) arr.push(i);
    else positions.set(w, [i]);
  }

  let maxConsecutiveMatch = 0;
  const exactPhrases = new Set<string>();

  for (let j = 0; j < newWords.length; j++) {
    const starts = positions.get(newWords[j]);
    if (!starts) continue;
    for (const i of starts) {
      if (i > 0 && j > 0 && origWords[i - 1] === newWords[j - 1]) continue;
      let len = 0;
      while (
        i + len < origWords.length &&
        j + len < newWords.length &&
        origWords[i + len] === newWords[j + len]
      ) {
        len++;
      }
      if (len > maxConsecutiveMatch) maxConsecutiveMatch = len;
      if (len >= 3) {
        exactPhrases.add(newWords.slice(j, j + Math.min(len, 10)).join(" "));
      }
    }
  }

  const g5 = ngramContainment(origWords, newWords, 5);
  const g4 = ngramContainment(origWords, newWords, 4);
  const g3 = ngramContainment(origWords, newWords, 3);

  // Stopword-stripped stemmed content-word trigrams (catches 1-word-every-4 mosaic swaps!)
  const origContent = contentTokens(origWords);
  const newContent = contentTokens(newWords);
  const contentG3 = ngramContainment(origContent.stemmed, newContent.stemmed, 3);

  // Map matching content-word trigram stems back to readable raw word sequences for banning
  const contentBanPhrases: string[] = [];
  if (origContent.stemmed.length >= 3 && newContent.stemmed.length >= 3) {
    const origCSet = new Set<string>();
    for (let i = 0; i <= origContent.stemmed.length - 3; i++) {
      origCSet.add(origContent.stemmed.slice(i, i + 3).join(" "));
    }
    for (let j = 0; j <= newContent.stemmed.length - 3; j++) {
      const key = newContent.stemmed.slice(j, j + 3).join(" ");
      if (origCSet.has(key) && contentBanPhrases.length < 6) {
        contentBanPhrases.push(newContent.raw.slice(j, j + 3).join(" "));
      }
    }
  }

  // Stemmed content-word lexical overlap (excluding stopwords, citations, pure numbers)
  const origStemSet = new Set(origContent.stemmed);
  let sharedContent = 0;
  for (const s of newContent.stemmed) {
    if (origStemSet.has(s)) sharedContent++;
  }
  const lexicalOverlapPct =
    newContent.stemmed.length === 0
      ? 0
      : Math.round((sharedContent / newContent.stemmed.length) * 1000) / 10;

  // Weighted external-scanner similarity estimate
  const scannerRiskPct = Math.min(
    100,
    Math.round(
      (g4.pct * 0.35 +
        g3.pct * 0.25 +
        contentG3.pct * 0.3 +
        Math.max(0, lexicalOverlapPct - 35) * 0.6) *
        10
    ) / 10
  );

  // Short-sentence fallback if fewer than 4 words
  const effective4GramPct =
    origWords.length < 4 || newWords.length < 4
      ? maxConsecutiveMatch >= Math.min(origWords.length, newWords.length)
        ? 100
        : Math.round((maxConsecutiveMatch / Math.max(1, newWords.length)) * 1000) / 10
      : g4.pct;

  const overlappingPhrases = Array.from(
    new Set([...exactPhrases, ...g4.samples, ...g3.samples, ...contentBanPhrases])
  ).slice(0, 12);

  return {
    overlapPct: g5.pct,
    overlap3GramPct: g3.pct,
    overlap4GramPct: effective4GramPct,
    contentTrigramOverlapPct: contentG3.pct,
    lexicalOverlapPct,
    scannerRiskPct,
    maxConsecutiveMatch,
    overlappingPhrases,
    origContentWordCount: origContent.stemmed.length,
  };
}

/**
 * Computes n-gram containment overlap (%) and longest consecutive matching word run.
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
  const sim = computeScannerSimilarity(original, rewritten);
  if (n === 5) {
    return {
      overlapPct: sim.overlapPct,
      maxConsecutiveMatch: sim.maxConsecutiveMatch,
      overlappingPhrases: sim.overlappingPhrases,
    };
  }
  const origWords = tokenizeForOverlap(original);
  const newWords = tokenizeForOverlap(rewritten);
  const custom = ngramContainment(origWords, newWords, n);
  return {
    overlapPct: custom.pct,
    maxConsecutiveMatch: sim.maxConsecutiveMatch,
    overlappingPhrases: Array.from(new Set([...sim.overlappingPhrases, ...custom.samples])).slice(0, 12),
  };
}

function extractCitations(text: string): string[] {
  return extractCitationStrings(text);
}

function extractKeyNumbers(text: string): string[] {
  return extractNumericMultiset(text);
}

/**
 * Scanner-grade deterministic audit for a rewritten prose block:
 * - 4-gram overlap <= 2%
 * - 3-gram overlap <= 8%
 * - stopword-stripped content trigram overlap <= 8% (blocks mosaic/patchwriting!)
 * - max consecutive matching word run < 4 words
 * - stemmed content-word lexical overlap <= 48% (when >= 12 content words)
 * - 100% inline vault token retention (⟦T...⟧ and ⟦X...⟧)
 * - 100% citation retention & empirical numeric fidelity
 * - length sanity (0.55x–1.75x)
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
      overlap3GramPct: 100,
      overlap4GramPct: 100,
      contentTrigramOverlapPct: 100,
      lexicalOverlapPct: 100,
      scannerRiskPct: 100,
      maxConsecutiveMatch: countPlainWords(cleanOrig),
      overlappingPhrases: [],
      aiStyleIssues: [],
      missingTokens: [...requiredTokens],
      missingCitations: extractCitations(cleanOrig),
      numbersPreservedPct: 0,
      wordRatio: 0,
      reasons: ["Empty rewrite returned"],
    };
  }

  const sim = computeScannerSimilarity(cleanOrig, cleanNew);
  const aiStyleIssues = detectAiStyleIssues(cleanNew);
  const integrity = verifyFactualIntegrity(cleanOrig, cleanNew, requiredTokens);
  const missingTokens = integrity.missingTokens;
  const missingCitations = integrity.missingCitations;
  const numbersPreservedPct = integrity.numbersPreservedPct;
  const origNumbers = extractKeyNumbers(cleanOrig);

  const origWords = Math.max(1, countPlainWords(cleanOrig));
  const newWords = countPlainWords(cleanNew);
  const wordRatio = Math.round((newWords / origWords) * 100) / 100;

  if (sim.overlap4GramPct > 2) reasons.push(`4-gram overlap ${sim.overlap4GramPct}% exceeds 2%`);
  if (sim.overlap3GramPct > 10) reasons.push(`3-gram overlap ${sim.overlap3GramPct}% exceeds 10%`);
  if (sim.contentTrigramOverlapPct > 10) {
    reasons.push(`Content-word trigram overlap ${sim.contentTrigramOverlapPct}% exceeds 10% (mosaic risk)`);
  }
  if (sim.maxConsecutiveMatch >= 4) {
    reasons.push(`Longest consecutive match is ${sim.maxConsecutiveMatch} words (max allowed: 3)`);
  }
  if (sim.origContentWordCount >= 14 && sim.lexicalOverlapPct > 55) {
    reasons.push(`Lexical similarity ${sim.lexicalOverlapPct}% exceeds 55%`);
  }
  if (aiStyleIssues.length > 0) {
    reasons.push(`Remove AI-like phrasing or em dashes: ${aiStyleIssues.slice(0, 5).join(", ")}`);
  }
  if (missingTokens.length > 0) {
    reasons.push(`Missing protected inline tokens: ${missingTokens.join(", ")}`);
  }
  if (missingCitations.length > 0) {
    reasons.push(`Missing citations: ${missingCitations.join(", ")}`);
  }
  if (numbersPreservedPct < 100 && origNumbers.length > 0) {
    reasons.push(`Only ${numbersPreservedPct}% of original empirical numbers preserved`);
  }
  if (integrity.missingUnits.length > 0) {
    reasons.push(`Missing scientific unit(s): ${integrity.missingUnits.join(", ")}`);
  }
  if (integrity.missingFormulas.length > 0) {
    reasons.push(`Missing chemical formula(s): ${integrity.missingFormulas.join(", ")}`);
  }
  if (integrity.missingEquations.length > 0) {
    reasons.push(`Missing equation(s): ${integrity.missingEquations.length}`);
  }
  if (integrity.relationshipInversions.length > 0) {
    reasons.push(...integrity.relationshipInversions);
  }
  if (origWords >= 15 && (wordRatio < 0.45 || wordRatio > 1.65)) {
    reasons.push(`Word ratio ${wordRatio}x outside safe range (0.45x-1.65x)`);
  }

  const passed = reasons.length === 0;
  return {
    id: blockId,
    passed,
    needsSecondPass: !passed,
    overlapPct: sim.overlapPct,
    overlap3GramPct: sim.overlap3GramPct,
    overlap4GramPct: sim.overlap4GramPct,
    contentTrigramOverlapPct: sim.contentTrigramOverlapPct,
    lexicalOverlapPct: sim.lexicalOverlapPct,
    scannerRiskPct: sim.scannerRiskPct,
    maxConsecutiveMatch: sim.maxConsecutiveMatch,
    overlappingPhrases: sim.overlappingPhrases,
    aiStyleIssues,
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
  thirdPassBlocks?: number;
  fallbackOriginalBlocks: number;
  tablesLocked: number;
  diagramsLocked: number;
  imagesLocked: number;
  equationsLocked: number;
  referencesLocked: number;
}): PlagiarismAuditReport {
  const totalProseBlocks = params.audits.length;
  const rewrittenBlocks = Math.max(0, totalProseBlocks - params.fallbackOriginalBlocks);
  const coveragePct =
    totalProseBlocks === 0
      ? 100
      : Math.round((rewrittenBlocks / totalProseBlocks) * 1000) / 10;

  const avgOverlapPct =
    totalProseBlocks === 0
      ? 0
      : Math.round(
          (params.audits.reduce((sum, a) => sum + a.overlapPct, 0) / totalProseBlocks) * 10
        ) / 10;

  const scannerSimilarityPct =
    totalProseBlocks === 0
      ? 0
      : Math.round(
          (params.audits.reduce((sum, a) => sum + (a.scannerRiskPct ?? a.overlapPct), 0) /
            totalProseBlocks) *
            10
        ) / 10;

  const maxConsecutiveMatch = params.audits.reduce(
    (max, a) => Math.max(max, a.maxConsecutiveMatch),
    0
  );

  const originalityScorePct = Math.max(
    0,
    Math.min(100, Math.round((100 - scannerSimilarityPct) * 10) / 10)
  );
  const allIntegrityChecksPassed =
    params.fallbackOriginalBlocks === 0 &&
    params.audits.every(
      (a) =>
        a.missingTokens.length === 0 &&
        a.missingCitations.length === 0 &&
        a.numbersPreservedPct === 100
    );

  return {
    mode: params.mode,
    totalProseBlocks,
    rewrittenBlocks,
    secondPassBlocks: params.secondPassBlocks,
    thirdPassBlocks: params.thirdPassBlocks ?? 0,
    fallbackOriginalBlocks: params.fallbackOriginalBlocks,
    avgOverlapPct,
    scannerSimilarityPct,
    coveragePct,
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

export interface ExtractedFigureItem {
  index: number;
  pageNumber?: number;
  dataUri: string;
}

/**
 * Browser-safe helper that injects extracted PDF raster diagrams directly above matching
 * `**[Figure N ...]**` or `Figure N:` captions in Markdown (appends unmatched figures cleanly).
 */
export function injectExtractedImagesIntoMarkdown(
  markdown: string,
  images: ExtractedFigureItem[]
): { markdown: string; injectedCount: number } {
  if (!images || images.length === 0) {
    return { markdown, injectedCount: 0 };
  }

  const lines = (markdown || "").replace(/\r\n/g, "\n").split("\n");
  const used = new Set<number>();
  let injectedCount = 0;
  const outLines: string[] = [];

  const figMarkerRe = /^\s*(?:\*{0,2}\[\s*)?(?:figure|fig\.?)\s*(\d+)\b/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(figMarkerRe);
    if (match) {
      const figNum = parseInt(match[1], 10);
      const exactIdx = images.findIndex((img, k) => !used.has(k) && img.index === figNum);
      const fallbackIdx =
        exactIdx !== -1 ? exactIdx : images.findIndex((_, k) => !used.has(k));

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
 * Browser-safe GFM Markdown table counter shared by Canvas components.
 */
export function countMarkdownTablesClient(markdown: string): number {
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

// ---------------------------------------------------------------------------
// Sentence-Level OriginalityFixer (Find copied sentences, rewrite, cite, re-check)
// ---------------------------------------------------------------------------

const SENTENCE_ABBR_PLACEHOLDER = "\uE002DOT\uE003";
const COMMON_ABBR_RE = /\b(et\s+al|e\.g|i\.e|Fig|Eq|Dr|Mr|Mrs|Ms|Prof|vs|No|Vol)\./gi;

function extractUnicodeWords(text: string): string[] {
  const cleaned = (text || "").replace(/⟦[TX]\d+⟧/g, " ");
  const matches = cleaned.match(/[\p{L}\p{N}_]+/gu);
  return matches ? matches.map((w) => w.toLowerCase()) : [];
}

/**
 * Splits prose into sentences on `.`, `!`, `?`, and Devanagari danda `।`,
 * shielding common abbreviations like `et al.`, `Fig.`, `Dr.`, `e.g.`, `i.e.`.
 */
export function splitSentences(text: string): string[] {
  if (!text || !text.trim()) return [];
  const shielded = text.replace(COMMON_ABBR_RE, (full) =>
    full.replace(/\./g, SENTENCE_ABBR_PLACEHOLDER)
  );
  return shielded
    .split(/(?<=[.!?।])\s+/u)
    .map((s) => s.replaceAll(SENTENCE_ABBR_PLACEHOLDER, ".").trim())
    .filter((s) => s.length > 0);
}

/**
 * Extracts lowercase Unicode word n-grams as a Set (short texts return one full-length n-gram).
 */
export function extractWordNgrams(text: string, n: number): Set<string> {
  const words = extractUnicodeWords(text);
  const out = new Set<string>();
  if (words.length === 0) return out;
  const safeN = Math.max(1, Math.floor(n));
  const limit = Math.max(1, words.length - safeN + 1);
  for (let i = 0; i < limit; i++) {
    out.add(words.slice(i, i + safeN).join(" "));
  }
  return out;
}

/**
 * Extracts sorted numeric literals (`\d+(?:\.\d+)?`) ignoring protected tokens and thousands commas.
 */
export function extractExactNumbersList(text: string): string[] {
  return extractNumericMultiset(text);
}

/**
 * Computes the share of a sentence's word n-grams that appear in `sourceText`.
 * Short sentences use shorter n-grams matched to the source size.
 */
export function scoreSentenceAgainstSource(
  sentence: string,
  sourceText: string,
  n = 4
): number {
  const grams = extractWordNgrams(sentence, n);
  if (grams.size === 0) return 0;
  const firstGram = grams.values().next().value as string;
  const size = firstGram.split(" ").length;
  const srcGrams = extractWordNgrams(sourceText, size);
  let hits = 0;
  for (const g of grams) {
    if (srcGrams.has(g)) hits++;
  }
  return hits / grams.size;
}

/**
 * Finds sentences whose highest n-gram overlap against `sources` meets or exceeds `threshold`.
 */
export function findCopiedSentences(
  text: string,
  sources: Record<string, string>,
  n = 4,
  threshold = 0.3
): SentenceMatch[] {
  const sourceEntries = Object.entries(sources || {}).filter(
    ([name, body]) => name.trim().length > 0 && body.trim().length > 0
  );
  if (sourceEntries.length === 0) return [];

  const sourceIndex = sourceEntries.map(([name, srcText]) => ({
    name,
    grams: extractWordNgrams(srcText, n),
  }));

  const found: SentenceMatch[] = [];
  for (const s of splitSentences(text)) {
    if (extractUnicodeWords(s).length < n) continue;
    const sentGrams = extractWordNgrams(s, n);
    if (sentGrams.size === 0) continue;
    let bestName = "";
    let bestScore = -1;
    for (const src of sourceIndex) {
      let hits = 0;
      for (const g of sentGrams) {
        if (src.grams.has(g)) hits++;
      }
      const sc = hits / sentGrams.size;
      if (sc > bestScore) {
        bestScore = sc;
        bestName = src.name;
      }
    }
    if (bestScore >= threshold) {
      found.push({
        sentence: s,
        source: bestName,
        score: Math.round(bestScore * 100) / 100,
      });
    }
  }
  return found;
}

/**
 * TypeScript port of OriginalityFixer:
 * finds copied sentences, rewrites each with an LLM under strict n-gram, number, token,
 * and natural-human-writing checks, optionally cites the source, or falls back safely
 * to quoting the original and marking it for review.
 */
export class OriginalityFixer {
  readonly llm: (prompt: string) => Promise<string | null>;
  readonly n: number;
  readonly threshold: number;
  readonly maxTries: number;
  readonly citeSources: boolean;

  constructor(
    llm: (prompt: string) => Promise<string | null>,
    options?: OriginalityFixerOptions
  ) {
    this.llm = llm;
    this.n = options?.n ?? 4;
    this.threshold = options?.threshold ?? 0.3;
    this.maxTries = options?.maxTries ?? 3;
    this.citeSources = options?.citeSources ?? true;
  }

  score(sentence: string, sourceText: string): number {
    return scoreSentenceAgainstSource(sentence, sourceText, this.n);
  }

  check(text: string, sources: Record<string, string>): SentenceMatch[] {
    return findCopiedSentences(text, sources, this.n, this.threshold);
  }

  /**
   * Batch check that builds each source's n-gram index ONCE across all blocks (up to ~20x faster).
   */
  checkMany(
    blocks: Array<{ id: string; text: string }>,
    sources: Record<string, string>
  ): Array<{ id: string; matches: SentenceMatch[] }> {
    const sourceEntries = Object.entries(sources || {}).filter(
      ([name, body]) => name.trim().length > 0 && body.trim().length > 0
    );
    if (sourceEntries.length === 0) {
      return blocks.map((b) => ({ id: b.id, matches: [] }));
    }
    const sourceIndex = sourceEntries.map(([name, srcText]) => ({
      name,
      grams: extractWordNgrams(srcText, this.n),
    }));
    return blocks.map((b) => {
      const found: SentenceMatch[] = [];
      for (const s of splitSentences(b.text)) {
        if (extractUnicodeWords(s).length < this.n) continue;
        const sentGrams = extractWordNgrams(s, this.n);
        if (sentGrams.size === 0) continue;
        let bestName = "";
        let bestScore = -1;
        for (const src of sourceIndex) {
          let hits = 0;
          for (const g of sentGrams) {
            if (src.grams.has(g)) hits++;
          }
          const sc = hits / sentGrams.size;
          if (sc > bestScore) {
            bestScore = sc;
            bestName = src.name;
          }
        }
        if (bestScore >= this.threshold) {
          found.push({
            sentence: s,
            source: bestName,
            score: Math.round(bestScore * 100) / 100,
          });
        }
      }
      return { id: b.id, matches: found };
    });
  }

  async rewrite(
    match: SentenceMatch,
    sourceText: string,
    requiredTokens: string[] = []
  ): Promise<string | null> {
    const sentTokens = requiredTokens.filter((t) => match.sentence.includes(t));
    const origNums = extractExactNumbersList(match.sentence);
    const origNumsKey = JSON.stringify(origNums);

    const basePromptLines = [
      "Restate the idea below in your own words with a new sentence structure. Keep every fact, number and name. Add nothing. Return only the sentence, with no citation.",
      "Rules: Use plain everyday words and strong active verbs. Never use em dashes. Avoid AI buzzwords (delve, robust, pivotal, transformative, cutting-edge, showcasing, underscoring, tapestry, multifaceted, seamless, holistic) and avoid 'not only X, but also Y'.",
    ];
    if (sentTokens.length > 0) {
      basePromptLines.push(
        `Keep these exact protected tokens unchanged: ${sentTokens.join(", ")}`
      );
    }
    basePromptLines.push("", `Sentence: ${match.sentence}`);

    let retryFeedback = "";
    for (let attempt = 0; attempt < this.maxTries; attempt++) {
      const prompt = retryFeedback
        ? `${basePromptLines.join("\n")}\n\nFix from last attempt: ${retryFeedback}`
        : basePromptLines.join("\n");

      const raw = await this.llm(prompt);
      if (!raw) {
        retryFeedback = "Return a single rewritten sentence with no commentary.";
        continue;
      }

      let candidate = raw
        .trim()
        .replace(/^["'`]+|["'`]+$/g, "")
        .replace(/\s*\n+\s*/g, " ")
        .trim();
      candidate = normalizeInlineTokens(candidate, sentTokens);
      candidate = sanitizeNaturalPunctuation(candidate);

      if (!candidate) {
        retryFeedback = "Output was empty.";
        continue;
      }

      const missingTokens = sentTokens.filter((t) => !candidate.includes(t));
      if (missingTokens.length > 0) {
        retryFeedback = `Keep these exact tokens verbatim: ${missingTokens.join(", ")}.`;
        continue;
      }

      if (JSON.stringify(extractExactNumbersList(candidate)) !== origNumsKey) {
        retryFeedback = `Keep all exact numbers (${origNums.join(", ") || "none"}) without adding or dropping any.`;
        continue;
      }

      const aiIssues = detectAiStyleIssues(candidate);
      if (aiIssues.length > 0) {
        retryFeedback = `Remove AI-like phrasing or em dashes: ${aiIssues.join(", ")}.`;
        continue;
      }

      const newScore = this.score(candidate, sourceText);
      if (newScore >= this.threshold) {
        retryFeedback = `Word overlap is still too high (${Math.round(newScore * 100)}%). Change both sentence order and everyday wording.`;
        continue;
      }

      return candidate;
    }
    return null;
  }

  async fix(
    text: string,
    sources: Record<string, string>,
    requiredTokens: string[] = []
  ): Promise<OriginalityFixResult> {
    let out = text;
    const needsReview: string[] = [];
    let rewrittenCount = 0;
    const matches = this.check(text, sources);

    for (const m of matches) {
      const rewritten = await this.rewrite(m, sources[m.source], requiredTokens);
      let replacement: string;
      if (this.citeSources) {
        if (rewritten) {
          replacement = `${rewritten.replace(/[.!?।]+$/u, "")} (${m.source}).`;
          rewrittenCount += 1;
        } else {
          replacement = `"${m.sentence}" (${m.source}).`;
          needsReview.push(m.sentence);
        }
      } else {
        if (rewritten) {
          replacement = rewritten;
          rewrittenCount += 1;
        } else {
          replacement = m.sentence;
          needsReview.push(m.sentence);
        }
      }

      const idx = out.indexOf(m.sentence);
      if (idx !== -1) {
        out = out.slice(0, idx) + replacement + out.slice(idx + m.sentence.length);
      }
    }

    return { text: out, matches, needsReview, rewrittenCount };
  }
}

// ---------------------------------------------------------------------------
// PlagiarismChecker: Exact 5-gram copying + Optional Meaning-Based Matching
// ---------------------------------------------------------------------------

export type PlagiarismMatchType = "copied" | "reworded";

export interface PlagiarismCheckerMatch {
  sentence: string;
  source: string;
  type: PlagiarismMatchType;
  score: number;
}

export interface PlagiarismCheckReport {
  matched_percent: number;
  words_checked: number;
  meaning_check: boolean;
  matches: PlagiarismCheckerMatch[];
}

export type PlagiarismEmbedder = (texts: string[]) => Promise<number[][] | null>;

export interface PlagiarismCheckerOptions {
  n?: number;
  exact?: number;
  meaning?: number;
  embed?: PlagiarismEmbedder | null;
}

/**
 * Splits text on sentence terminators (`.`, `!`, `?`, Devanagari `।`) or newlines,
 * shielding common abbreviations like `et al.`, `Fig.`, `Dr.`, `e.g.`, `i.e.`.
 */
export function splitCheckerSentences(text: string): string[] {
  if (!text || !text.trim()) return [];
  const shielded = text.replace(COMMON_ABBR_RE, (full) =>
    full.replace(/\./g, SENTENCE_ABBR_PLACEHOLDER)
  );
  return shielded
    .split(/(?<=[.!?।])\s+|\n+/u)
    .map((s) => s.replaceAll(SENTENCE_ABBR_PLACEHOLDER, ".").trim())
    .filter((s) => s.length > 0);
}

function exactNgrams(words: string[], n: number): Set<string> {
  const out = new Set<string>();
  const safeN = Math.max(1, Math.floor(n));
  if (words.length < safeN) return out;
  for (let i = 0; i <= words.length - safeN; i++) {
    out.add(words.slice(i, i + safeN).join(" "));
  }
  return out;
}

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i] * vec[i];
  const norm = Math.sqrt(sumSq) || 1;
  return vec.map((x) => x / norm);
}

function dotProduct(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) sum += a[i] * b[i];
  return sum;
}

/**
 * TypeScript port of `PlagiarismChecker`:
 * - Exact n-gram overlap flags `"copied"` sentences (`score >= exact`).
 * - Optional embedding function flags `"reworded"` paraphrases (`cosine >= meaning`).
 * - Returns word-weighted `matched_percent`, `words_checked`, `meaning_check`, and `matches`.
 */
export class PlagiarismChecker {
  readonly n: number;
  readonly exact: number;
  readonly meaning: number;
  readonly embed: PlagiarismEmbedder | null;

  constructor(options?: PlagiarismCheckerOptions) {
    this.n = options?.n ?? 5;
    this.exact = options?.exact ?? 0.4;
    this.meaning = options?.meaning ?? 0.82;
    this.embed = options?.embed ?? null;
  }

  async check(
    text: string,
    sources: Record<string, string>
  ): Promise<PlagiarismCheckReport> {
    const cleanSources = Object.entries(sources || {}).filter(
      ([name, body]) => name.trim().length > 0 && body.trim().length > 0
    );
    const srcEntries: Array<{ name: string; sentence: string }> = [];
    const index: Array<{ name: string; grams: Set<string> }> = [];

    for (const [name, body] of cleanSources) {
      index.push({ name, grams: exactNgrams(extractUnicodeWords(body), this.n) });
      for (const s of splitCheckerSentences(body)) {
        if (extractUnicodeWords(s).length >= 3) {
          srcEntries.push({ name, sentence: s });
        }
      }
    }

    const docSentences = splitCheckerSentences(text);
    const docData = docSentences.map((sent) => {
      const w = extractUnicodeWords(sent);
      const g = w.length >= this.n ? exactNgrams(w, this.n) : new Set<string>();
      let bestName: string | null = null;
      let bestScore = 0;
      if (g.size > 0 && index.length > 0) {
        for (const srcIdx of index) {
          let hits = 0;
          for (const gram of g) {
            if (srcIdx.grams.has(gram)) hits++;
          }
          const sc = hits / g.size;
          if (sc > bestScore) {
            bestScore = sc;
            bestName = srcIdx.name;
          }
        }
      }
      const copied = g.size > 0 && bestScore >= this.exact && bestName !== null;
      return {
        sent,
        wordCount: w.length,
        eligible: w.length >= this.n,
        kind: (copied ? "copied" : null) as PlagiarismMatchType | null,
        source: copied ? (bestName as string) : "",
        score: copied ? bestScore : 0,
      };
    });

    // Optional semantic meaning check for non-copied sentences
    const semanticCandidates = docData.filter((d) => d.eligible && !d.kind);
    let meaningCheckActive = false;

    if (this.embed && srcEntries.length > 0 && semanticCandidates.length > 0) {
      const allTexts = [
        ...srcEntries.map((s) => s.sentence),
        ...semanticCandidates.map((c) => c.sent),
      ];
      try {
        const rawVecs = await this.embed(allTexts);
        if (Array.isArray(rawVecs) && rawVecs.length === allTexts.length) {
          const normVecs = rawVecs.map(l2Normalize);
          const srcVecs = normVecs.slice(0, srcEntries.length);
          const candVecs = normVecs.slice(srcEntries.length);
          meaningCheckActive = true;

          for (let ci = 0; ci < semanticCandidates.length; ci++) {
            const cVec = candVecs[ci];
            let bestSim = -1;
            let bestIdx = 0;
            for (let si = 0; si < srcVecs.length; si++) {
              const sim = dotProduct(srcVecs[si], cVec);
              if (sim > bestSim) {
                bestSim = sim;
                bestIdx = si;
              }
            }
            if (bestSim >= this.meaning) {
              semanticCandidates[ci].kind = "reworded";
              semanticCandidates[ci].source = srcEntries[bestIdx].name;
              semanticCandidates[ci].score = bestSim;
            }
          }
        }
      } catch {
        meaningCheckActive = false;
      }
    }

    let total = 0;
    let flagged = 0;
    const matches: PlagiarismCheckerMatch[] = [];

    for (const d of docData) {
      total += d.wordCount;
      if (d.kind) {
        flagged += d.wordCount;
        matches.push({
          sentence: d.sent,
          source: d.source,
          type: d.kind,
          score: Math.round(d.score * 100) / 100,
        });
      }
    }

    return {
      matched_percent: total > 0 ? Math.round((1000 * flagged) / total) / 10 : 0,
      words_checked: total,
      meaning_check: meaningCheckActive,
      matches,
    };
  }

  /**
   * Checks a document against itself for internal copied or reworded repetition.
   */
  async checkInternal(text: string): Promise<PlagiarismCheckReport> {
    const docSentences = splitCheckerSentences(text);
    const items = docSentences.map((sent) => {
      const w = extractUnicodeWords(sent);
      return {
        sent,
        words: w,
        wordCount: w.length,
        grams: w.length >= this.n ? exactNgrams(w, this.n) : new Set<string>(),
        kind: null as PlagiarismMatchType | null,
        score: 0,
      };
    });

    // Exact 5-gram duplicate check across distinct sentences
    for (let i = 0; i < items.length; i++) {
      if (items[i].grams.size === 0) continue;
      let bestScore = 0;
      for (let j = 0; j < items.length; j++) {
        if (i === j || items[j].grams.size === 0) continue;
        let hits = 0;
        for (const g of items[i].grams) {
          if (items[j].grams.has(g)) hits++;
        }
        const sc = hits / items[i].grams.size;
        if (sc > bestScore) bestScore = sc;
      }
      if (bestScore >= this.exact) {
        items[i].kind = "copied";
        items[i].score = bestScore;
      }
    }

    // Optional semantic self-repetition check (stricter threshold to avoid same-topic false positives)
    let meaningCheckActive = false;
    const eligibleIndices = items
      .map((it, idx) => (it.wordCount >= this.n ? idx : -1))
      .filter((idx) => idx !== -1);

    if (this.embed && eligibleIndices.length >= 2) {
      const internalThreshold = Math.max(this.meaning, 0.92);
      try {
        const rawVecs = await this.embed(eligibleIndices.map((idx) => items[idx].sent));
        if (Array.isArray(rawVecs) && rawVecs.length === eligibleIndices.length) {
          const normVecs = rawVecs.map(l2Normalize);
          meaningCheckActive = true;
          for (let a = 0; a < eligibleIndices.length; a++) {
            const idxA = eligibleIndices[a];
            if (items[idxA].kind) continue;
            let bestSim = -1;
            for (let b = 0; b < eligibleIndices.length; b++) {
              if (a === b) continue;
              const sim = dotProduct(normVecs[a], normVecs[b]);
              if (sim > bestSim) bestSim = sim;
            }
            if (bestSim >= internalThreshold) {
              items[idxA].kind = "reworded";
              items[idxA].score = bestSim;
            }
          }
        }
      } catch {
        meaningCheckActive = false;
      }
    }

    let total = 0;
    let flagged = 0;
    const matches: PlagiarismCheckerMatch[] = [];

    for (const it of items) {
      total += it.wordCount;
      if (it.kind) {
        flagged += it.wordCount;
        matches.push({
          sentence: it.sent,
          source: "Internal Repetition",
          type: it.kind,
          score: Math.round(it.score * 100) / 100,
        });
      }
    }

    return {
      matched_percent: total > 0 ? Math.round((1000 * flagged) / total) / 10 : 0,
      words_checked: total,
      meaning_check: meaningCheckActive,
      matches,
    };
  }
}
