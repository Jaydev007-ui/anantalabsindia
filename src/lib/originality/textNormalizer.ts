// Chetak 1.2 — Text Normalization, Offset-Preserving Segmentation & Exclusion Detection
// Pure TypeScript (browser & server safe).

import type { ExclusionSummary, TextSpan } from "./types";

export interface OffsetToken {
  text: string;
  norm: string;
  start: number;
  end: number;
}

export interface OffsetSegment {
  text: string;
  norm: string;
  start: number;
  end: number;
  tokens: OffsetToken[];
}

export const COMMON_TECHNICAL_PHRASES: ReadonlySet<string> = new Set([
  "in the present study",
  "in this study we",
  "materials and methods",
  "results and discussion",
  "on the other hand",
  "as a result of",
  "it was found that",
  "was carried out using",
  "at room temperature",
  "scanning electron microscopy",
  "x ray diffraction",
  "fourier transform infrared",
  "differential scanning calorimetry",
  "energy dispersive spectroscopy",
  "transmission electron microscopy",
  "atomic force microscopy",
  "statistically significant difference",
  "one way analysis of variance",
  "mean and standard deviation",
  "values are expressed as",
  "all experiments were performed",
  "data availability statement",
  "conflict of interest",
  "competing financial interests",
  "ethical approval was obtained",
  "informed consent was obtained",
  "in accordance with the",
  "for the first time",
  "to the best of our knowledge",
  "functionally graded materials",
  "functionally graded material",
  "hydroxyapatite and stainless steel",
  "mechanical and biological properties",
  "mechanical properties of the",
  "machine learning and artificial intelligence",
  "artificial intelligence and machine learning",
  "convolutional neural network",
  "recurrent neural network",
  "natural language processing",
  "large language model",
  "support vector machine",
  "principal component analysis",
  "root mean square error",
  "receiver operating characteristic",
  "area under the curve",
  "standard deviation of the",
  "the results indicate that",
  "the results show that",
  "these findings suggest that",
  "further studies are needed",
  "further research is required",
  "in good agreement with",
  "is shown in figure",
  "as shown in table",
  "in the range of",
  "with respect to the",
  "as well as the",
  "play an important role",
  "plays an important role",
]);

export const STOPWORDS: ReadonlySet<string> = new Set([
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

export function normalizeText(raw: string): string {
  return (raw || "")
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015]/g, "-")
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, " ")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function lightStem(word: string): string {
  if (word.length <= 4) return word;
  if (word.endsWith("ization") && word.length > 9) return word.slice(0, -7) + "ize";
  if (word.endsWith("ational") && word.length > 9) return word.slice(0, -5);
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

export function isCommonTechnicalPhrase(text: string): boolean {
  const norm = normalizeText(text);
  if (!norm) return false;
  if (COMMON_TECHNICAL_PHRASES.has(norm)) return true;
  const words = norm.split(" ").filter(Boolean);
  if (words.length <= 6) {
    for (const phrase of COMMON_TECHNICAL_PHRASES) {
      if (norm === phrase) return true;
    }
  }
  return false;
}

/**
 * Checks whether a normalized sequence consists mostly of boilerplate technical phrases
 * (returns ratio 0..1 of tokens covered by COMMON_TECHNICAL_PHRASES).
 */
export function commonPhraseCoverage(text: string): number {
  const norm = normalizeText(text);
  if (!norm) return 0;
  const words = norm.split(" ").filter(Boolean);
  if (words.length === 0) return 0;
  const covered = new Uint8Array(words.length);
  for (const phrase of COMMON_TECHNICAL_PHRASES) {
    const idx = norm.indexOf(phrase);
    if (idx === -1) continue;
    const pWords = phrase.split(" ");
    for (let i = 0; i <= words.length - pWords.length; i++) {
      let ok = true;
      for (let k = 0; k < pWords.length; k++) {
        if (words[i + k] !== pWords[k]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        for (let k = 0; k < pWords.length; k++) covered[i + k] = 1;
      }
    }
  }
  let count = 0;
  for (let i = 0; i < covered.length; i++) count += covered[i];
  return count / words.length;
}

export function tokenizeWordsWithOffsets(text: string, baseOffset = 0): OffsetToken[] {
  const tokens: OffsetToken[] = [];
  const re = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = m[0];
    const norm = raw
      .normalize("NFKC")
      .toLowerCase()
      .replace(/['’\-]+/g, "");
    if (!norm) continue;
    tokens.push({
      text: raw,
      norm,
      start: baseOffset + m.index,
      end: baseOffset + m.index + raw.length,
    });
  }
  return tokens;
}

const ABBR_END_RE = /\b(?:et\s+al|e\.g|i\.e|fig|eq|dr|mr|mrs|ms|prof|vs|no|vol|pp|cf|ref|st|jr|sr)\.\s*$/i;

export function segmentSentencesWithOffsets(text: string): OffsetSegment[] {
  const segments: OffsetSegment[] = [];
  if (!text) return segments;

  let start = 0;
  const len = text.length;

  const pushSeg = (s: number, e: number) => {
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    if (e <= s) return;
    const raw = text.slice(s, e);
    const tokens = tokenizeWordsWithOffsets(raw, s);
    if (tokens.length === 0) return;
    segments.push({
      text: raw,
      norm: tokens.map((t) => t.norm).join(" "),
      start: s,
      end: e,
      tokens,
    });
  };

  for (let i = 0; i < len; i++) {
    const ch = text[i];
    if (ch === "\n") {
      // Blank line or hard newline splits paragraph/line cleanly
      if (i + 1 < len && text[i + 1] === "\n") {
        pushSeg(start, i);
        while (i < len && text[i] === "\n") i++;
        start = i;
        i--;
      } else if (i > start) {
        const lineEnd = text.slice(start, i).trim();
        // Split standalone headings or list items
        if (/^#{1,6}\s+/.test(lineEnd) || /^\[?\d+\]?\.\s+[A-Z]/.test(lineEnd)) {
          pushSeg(start, i);
          start = i + 1;
        }
      }
      continue;
    }

    if (ch === "." || ch === "!" || ch === "?" || ch === "।") {
      const next = text[i + 1];
      if (next !== undefined && !/\s/.test(next)) continue;
      // Avoid splitting decimal numbers or abbreviations like "et al." / "Fig."
      if (ch === ".") {
        const beforeSlice = text.slice(Math.max(0, i - 12), i + 1);
        if (ABBR_END_RE.test(beforeSlice)) continue;
        if (/\d\.\s*$/.test(beforeSlice) && next && /^\s*\d/.test(text.slice(i + 1, i + 4))) continue;
      }
      pushSeg(start, i + 1);
      start = i + 1;
    }
  }
  pushSeg(start, len);
  return segments;
}

export function segmentParagraphsWithOffsets(text: string): OffsetSegment[] {
  const paragraphs: OffsetSegment[] = [];
  if (!text) return paragraphs;
  const re = /\n\s*\n+/g;
  let last = 0;
  let m: RegExpExecArray | null;

  const pushPara = (s: number, e: number) => {
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    if (e <= s) return;
    const raw = text.slice(s, e);
    const tokens = tokenizeWordsWithOffsets(raw, s);
    if (tokens.length === 0) return;
    paragraphs.push({
      text: raw,
      norm: tokens.map((t) => t.norm).join(" "),
      start: s,
      end: e,
      tokens,
    });
  };

  while ((m = re.exec(text)) !== null) {
    pushPara(last, m.index);
    last = m.index + m[0].length;
  }
  pushPara(last, text.length);
  return paragraphs;
}

const BIB_HEADING_RE =
  /^\s*(?:#{1,6}\s+|\*{1,2})?(?:(?:\d+(?:\.\d+)*|[IVX]+)\.?\s+)?(?:references|bibliography|works\s+cited|literature\s+cited)\s*(?:\*{1,2})?\s*$/i;

const POST_BIB_HEADING_RE =
  /^\s*(?:#{1,6}\s+|\*{1,2})(?:appendix|acknowledg(?:e)?ments?|supplementary|author\s+contributions|funding)\b/i;

export function detectExcludedSpans(
  text: string,
  options?: { excludeBibliography?: boolean; excludeQuotes?: boolean }
): ExclusionSummary {
  const excludeBibliography = options?.excludeBibliography ?? true;
  const excludeQuotes = options?.excludeQuotes ?? true;
  const spans: TextSpan[] = [];
  let bibChars = 0;
  let quoteChars = 0;

  if (excludeBibliography && text) {
    const lines = text.split("\n");
    let offset = 0;
    let bibStart: number | null = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineStart = offset;
      offset += line.length + 1;
      if (bibStart === null && BIB_HEADING_RE.test(line)) {
        bibStart = lineStart;
      } else if (bibStart !== null && POST_BIB_HEADING_RE.test(line)) {
        spans.push({ start: bibStart, end: lineStart, reason: "bibliography" });
        bibStart = null;
      }
    }
    if (bibStart !== null) {
      spans.push({ start: bibStart, end: text.length, reason: "bibliography" });
    }
  }

  if (excludeQuotes && text) {
    const quoteRe = /(?:"([^"\n]{20,1200})"|\u201C([^\u201D\n]{20,1200})\u201D)/g;
    let m: RegExpExecArray | null;
    while ((m = quoteRe.exec(text)) !== null) {
      const qStart = m.index;
      const qEnd = m.index + m[0].length;
      const inner = m[1] || m[2] || "";
      if (inner.trim().split(/\s+/).length >= 5) {
        // Avoid double-counting inside bibliography
        const inBib = spans.some((s) => s.reason === "bibliography" && qStart >= s.start && qEnd <= s.end);
        if (!inBib) {
          spans.push({ start: qStart, end: qEnd, reason: "quote" });
        }
      }
    }
  }

  const merged = mergeIntervals(spans);
  for (const s of spans) {
    if (s.reason === "bibliography") bibChars += Math.max(0, s.end - s.start);
    if (s.reason === "quote") quoteChars += Math.max(0, s.end - s.start);
  }
  const excludedTotal = merged.reduce((sum, s) => sum + (s.end - s.start), 0);

  return {
    totalChars: text.length,
    eligibleChars: Math.max(0, text.length - excludedTotal),
    bibliographyExcludedChars: Math.min(text.length, bibChars),
    quotesExcludedChars: Math.min(text.length, quoteChars),
    excludedSpans: spans,
    excludeBibliography,
    excludeQuotes,
  };
}

export function mergeIntervals(intervals: Array<{ start: number; end: number }>): Array<{ start: number; end: number }> {
  if (intervals.length === 0) return [];
  const sorted = [...intervals]
    .filter((iv) => iv.end > iv.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (sorted.length === 0) return [];
  const out: Array<{ start: number; end: number }> = [{ start: sorted[0].start, end: sorted[0].end }];
  for (let i = 1; i < sorted.length; i++) {
    const prev = out[out.length - 1];
    const cur = sorted[i];
    if (cur.start <= prev.end) {
      prev.end = Math.max(prev.end, cur.end);
    } else {
      out.push({ start: cur.start, end: cur.end });
    }
  }
  return out;
}

export function isSpanExcluded(start: number, end: number, excluded: TextSpan[]): boolean {
  if (excluded.length === 0) return false;
  const len = Math.max(1, end - start);
  let overlap = 0;
  for (const ex of excluded) {
    const lo = Math.max(start, ex.start);
    const hi = Math.min(end, ex.end);
    if (hi > lo) overlap += hi - lo;
  }
  return overlap / len >= 0.7;
}
