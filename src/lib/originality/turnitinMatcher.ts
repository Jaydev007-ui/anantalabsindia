// Chetak 1.2 — Turnitin-Style 5-Shingle Bridged Run Matcher & Segment Planner
// Adapted in TypeScript from cu-sanjay/Free-Turnitin-Plagiarism-Checker (Apache-2.0 License)
// https://github.com/cu-sanjay/Free-Turnitin-Plagiarism-Checker
// All tokens retain exact UTF-16 character offsets into the original document.

export const SHINGLE_SIZE = 5;
export const MIN_RUN_WORDS = 7;
export const MAX_BRIDGE_GAP = 2;
const MAX_POSITIONS_PER_SHINGLE = 12;

const WORD_RE = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
const CITATION_MARKER_RE =
  /\[(?:\d{1,3}(?:\s*[,–-]\s*\d{1,3})*|[a-z]|citation needed|note \d{1,3}|clarification needed|edit|when\?|who\?|verification needed|according to whom\?)\]/gi;
const QUOTE_RES = [/"[^"\n]{1,800}"/g, /\u201C[^\u201D\n]{1,800}\u201D/g];
const CITATION_PAREN_RE = /\((?:[^()\n]{1,160})\)/g;

const STOP_WORDS = new Set(
  (
    "a an and are as at be been but by can could did do does for from had has have he her his i if in into is it its " +
    "may more most no not of on or our she should so some such than that the their them then there these they this " +
    "to was we were what when where which who will with would you your about after all also any been being both each " +
    "other over than too very while one two"
  ).split(/\s+/)
);

export interface TokenizedDocument {
  text: string;
  count: number;
  counted: number;
  excludedCount: number;
  starts: Int32Array;
  ends: Int32Array;
  ids: Int32Array;
  excluded: Uint8Array;
  vocab: Map<string, number>;
  vocabWords: string[];
}

export interface DocumentShingleIndex {
  size: number;
  matchIds: Int32Array;
  map: Map<number, number[]>;
}

export interface RawWordRun {
  start: number; // inclusive token index
  end: number; // exclusive token index
  srcStart: number;
  srcEnd: number;
}

export interface SourceRunInput {
  key: string;
  title?: string;
  author?: string;
  year?: number;
  doi?: string;
  url?: string;
  sourceType?: string;
  text?: string;
  sourceIds?: Int32Array;
  runs: RawWordRun[];
}

export interface ResolvedSpan {
  start: number; // UTF-16 char start
  end: number; // UTF-16 char end
  tokenStart: number;
  tokenEnd: number;
  words: number;
  sourceId: number; // 1-based display number
  sourceKey: string;
  sourceTitle: string;
  sourceUrl?: string;
  doi?: string;
  srcStart?: number;
  srcEnd?: number;
}

export interface ResolvedSourceSummary {
  id: number;
  key: string;
  title: string;
  author?: string;
  year?: number;
  doi?: string;
  url?: string;
  sourceType?: string;
  matchedWords: number;
  percent: number;
  spanCount: number;
}

export interface ResolvedMatchStats {
  overallPercent: number;
  matchedWords: number;
  countedWords: number;
  totalWords: number;
  excludedWords: number;
  matchedChars: number;
  totalChars: number;
  charPercent: number;
  longestMatchWords: number;
  spanCount: number;
}

export interface SegmentWindow {
  start: number;
  score: number;
}

export interface DocumentSegment {
  index: number;
  start: number;
  end: number;
  primary: SegmentWindow | null;
  alternate: SegmentWindow | null;
}

export interface HighlightRun {
  text: string;
  sourceId: number | null;
  marker: number | null;
}

export function normalizeTokenWord(word: string): string {
  let value = word.toLowerCase().replace(/['’]/g, "");
  if (/[^\u0000-\u007f]/.test(value)) {
    value = value.normalize("NFD").replace(/\p{M}/gu, "");
  }
  return value;
}

function roundTo(value: number, places = 1): number {
  const f = 10 ** places;
  return Math.round(value * f) / f;
}

function markRanges(text: string, regexes: RegExp[], ranges: Array<[number, number]>): void {
  for (const re of regexes) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      ranges.push([match.index, match.index + match[0].length]);
    }
  }
}

function inAnyRange(
  sortedRanges: Array<[number, number]>,
  position: number,
  cursor: number
): { cursor: number; hit: boolean } {
  let c = cursor;
  while (c < sortedRanges.length && sortedRanges[c][1] <= position) c++;
  return {
    cursor: c,
    hit: c < sortedRanges.length && sortedRanges[c][0] <= position,
  };
}

export function tokenizeDocument(
  text: string,
  options?: { excludeQuotes?: boolean }
): TokenizedDocument {
  const source = String(text || "");
  const excludeQuotes = options?.excludeQuotes ?? false;

  const skipRanges: Array<[number, number]> = [];
  markRanges(source, [CITATION_MARKER_RE], skipRanges);
  skipRanges.sort((a, b) => a[0] - b[0]);

  const excludeRanges: Array<[number, number]> = [];
  if (excludeQuotes) {
    markRanges(source, QUOTE_RES, excludeRanges);
    CITATION_PAREN_RE.lastIndex = 0;
    let pm: RegExpExecArray | null;
    while ((pm = CITATION_PAREN_RE.exec(source)) !== null) {
      if (/\b(?:1[5-9]|20)\d{2}\b|et\s+al\./i.test(pm[0])) {
        excludeRanges.push([pm.index, pm.index + pm[0].length]);
      }
    }
    excludeRanges.sort((a, b) => a[0] - b[0]);
  }

  const vocab = new Map<string, number>();
  const vocabWords: string[] = [];
  let capacity = Math.max(64, Math.ceil(source.length / 5));
  let starts = new Int32Array(capacity);
  let ends = new Int32Array(capacity);
  let ids = new Int32Array(capacity);
  let excluded = new Uint8Array(capacity);
  let count = 0;
  let skipCursor = 0;
  let excludeCursor = 0;

  WORD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WORD_RE.exec(source)) !== null) {
    const start = match.index;
    if (skipRanges.length > 0) {
      const skip = inAnyRange(skipRanges, start, skipCursor);
      skipCursor = skip.cursor;
      if (skip.hit) continue;
    }
    const norm = normalizeTokenWord(match[0]);
    if (!norm) continue;
    let id = vocab.get(norm);
    if (id === undefined) {
      id = vocabWords.length;
      vocab.set(norm, id);
      vocabWords.push(norm);
    }
    if (count === capacity) {
      capacity *= 2;
      const growI = (arr: Int32Array) => {
        const next = new Int32Array(capacity);
        next.set(arr);
        return next;
      };
      const growU = (arr: Uint8Array) => {
        const next = new Uint8Array(capacity);
        next.set(arr);
        return next;
      };
      starts = growI(starts);
      ends = growI(ends);
      ids = growI(ids);
      excluded = growU(excluded);
    }
    starts[count] = start;
    ends[count] = start + match[0].length;
    ids[count] = id;
    if (excludeRanges.length > 0) {
      const hit = inAnyRange(excludeRanges, start, excludeCursor);
      excludeCursor = hit.cursor;
      excluded[count] = hit.hit ? 1 : 0;
    }
    count++;
  }

  let excludedCount = 0;
  for (let i = 0; i < count; i++) excludedCount += excluded[i];

  return {
    text: source,
    count,
    counted: count - excludedCount,
    excludedCount,
    starts: starts.subarray(0, count),
    ends: ends.subarray(0, count),
    ids: ids.subarray(0, count),
    excluded: excluded.subarray(0, count),
    vocab,
    vocabWords,
  };
}

function shingleHash(ids: Int32Array, offset: number, size: number): number {
  let hash = 17;
  for (let j = 0; j < size; j++) {
    hash = (Math.imul(hash, 1000003) + ids[offset + j] + 1) | 0;
  }
  return hash;
}

export function buildDocIndex(doc: TokenizedDocument, size = SHINGLE_SIZE): DocumentShingleIndex {
  const matchIds = new Int32Array(doc.count);
  for (let i = 0; i < doc.count; i++) {
    matchIds[i] = doc.excluded[i] ? -1 : doc.ids[i];
  }
  const map = new Map<number, number[]>();
  for (let i = 0; i + size <= doc.count; i++) {
    let valid = true;
    for (let j = 0; j < size; j++) {
      if (matchIds[i + j] < 0) {
        valid = false;
        break;
      }
    }
    if (!valid) continue;
    const key = shingleHash(matchIds, i, size);
    const bucket = map.get(key);
    if (!bucket) map.set(key, [i]);
    else if (bucket.length < MAX_POSITIONS_PER_SHINGLE) bucket.push(i);
  }
  return { size, matchIds, map };
}

export function tokenizeSource(sourceText: string, doc: TokenizedDocument): Int32Array {
  const text = String(sourceText || "").replace(CITATION_MARKER_RE, " ");
  let capacity = Math.max(64, Math.ceil(text.length / 5));
  let ids = new Int32Array(capacity);
  let count = 0;
  WORD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WORD_RE.exec(text)) !== null) {
    const norm = normalizeTokenWord(match[0]);
    if (!norm) continue;
    if (count === capacity) {
      capacity *= 2;
      const next = new Int32Array(capacity);
      next.set(ids);
      ids = next;
    }
    const id = doc.vocab.get(norm);
    ids[count++] = id === undefined ? -1 : id;
  }
  return ids.subarray(0, count);
}

export function contentWordCount(doc: TokenizedDocument, start: number, end: number): number {
  let n = 0;
  for (let i = start; i < end; i++) {
    const word = doc.vocabWords[doc.ids[i]];
    if (word.length >= 3 && !STOP_WORDS.has(word) && !/^\d+$/.test(word)) n++;
  }
  return n;
}

/**
 * Finds maximal exact word runs shared between doc and sourceIds, bridging gaps of up to
 * `maxGap` edited words so a 1-2 word swap inside a copied passage stays connected.
 */
export function findSourceRuns(
  doc: TokenizedDocument,
  docIndex: DocumentShingleIndex,
  sourceIds: Int32Array,
  options?: { minRun?: number; maxGap?: number }
): RawWordRun[] {
  const minRun = options?.minRun ?? MIN_RUN_WORDS;
  const maxGap = options?.maxGap ?? MAX_BRIDGE_GAP;
  const size = docIndex.size;
  const matchIds = docIndex.matchIds;

  const active = new Map<number, { start: number; end: number; srcStart: number; srcEnd: number; lastDoc: number }>();
  const raw: RawWordRun[] = [];

  for (let s = 0; s + size <= sourceIds.length; s++) {
    let valid = true;
    for (let j = 0; j < size; j++) {
      if (sourceIds[s + j] < 0) {
        valid = false;
        s += j;
        break;
      }
    }
    if (!valid) continue;
    const bucket = docIndex.map.get(shingleHash(sourceIds, s, size));
    if (!bucket) continue;

    for (const d of bucket) {
      let equal = true;
      for (let j = 0; j < size; j++) {
        if (matchIds[d + j] !== sourceIds[s + j]) {
          equal = false;
          break;
        }
      }
      if (!equal) continue;
      const diagonal = s - d;
      const run = active.get(diagonal);
      if (run && run.lastDoc + 1 === d) {
        run.lastDoc = d;
        run.end = d + size;
        run.srcEnd = s + size;
      } else {
        const next = { start: d, end: d + size, srcStart: s, srcEnd: s + size, lastDoc: d };
        active.set(diagonal, next);
        raw.push(next);
      }
    }
  }

  raw.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: RawWordRun[] = [];
  for (const run of raw) {
    let target: RawWordRun | null = null;
    for (let i = merged.length - 1; i >= 0 && i >= merged.length - 6; i--) {
      const prev = merged[i];
      const docGap = run.start - prev.end;
      const srcGap = run.srcStart - prev.srcEnd;
      if (docGap >= 0 && docGap <= maxGap && srcGap >= 0 && srcGap <= maxGap + 2) {
        let gapClean = true;
        for (let t = prev.end; t < run.start; t++) {
          if (doc.excluded[t]) {
            gapClean = false;
            break;
          }
        }
        if (gapClean) {
          target = prev;
          break;
        }
      }
    }
    if (target) {
      target.end = Math.max(target.end, run.end);
      target.srcEnd = Math.max(target.srcEnd, run.srcEnd);
    } else {
      merged.push({ start: run.start, end: run.end, srcStart: run.srcStart, srcEnd: run.srcEnd });
    }
  }

  return merged.filter((run) => run.end - run.start >= minRun && contentWordCount(doc, run.start, run.end) >= 3);
}

function unionLength(runs: RawWordRun[]): number {
  const sorted = [...runs].sort((a, b) => a.start - b.start);
  let total = 0;
  let cursor = -1;
  for (const run of sorted) {
    const from = Math.max(run.start, cursor);
    if (run.end > from) total += run.end - from;
    cursor = Math.max(cursor, run.end);
  }
  return total;
}

/**
 * Attributes each document word to at most ONE primary source (largest coverage first),
 * so mirror pages never inflate or split credit.
 */
export function resolveSpans(
  doc: TokenizedDocument,
  sourceRuns: SourceRunInput[],
  options?: { minRun?: number }
): { spans: ResolvedSpan[]; sources: ResolvedSourceSummary[]; stats: ResolvedMatchStats } {
  const minRun = options?.minRun ?? MIN_RUN_WORDS;
  const ranked = sourceRuns
    .filter((entry) => entry.runs && entry.runs.length > 0)
    .map((entry) => ({ entry, totalWords: unionLength(entry.runs) }))
    .sort((a, b) => b.totalWords - a.totalWords);

  const claimed = new Uint8Array(doc.count);
  const rawSpans: Array<{
    tokenStart: number;
    tokenEnd: number;
    entry: SourceRunInput;
    srcStart: number;
    srcEnd: number;
  }> = [];

  for (const { entry } of ranked) {
    const sortedRuns = [...entry.runs].sort((a, b) => a.start - b.start);
    for (const run of sortedRuns) {
      let segStart = -1;
      for (let i = run.start; i <= run.end; i++) {
        const usable = i < run.end && !claimed[i] && !doc.excluded[i];
        if (usable && segStart === -1) {
          segStart = i;
        } else if (!usable && segStart !== -1) {
          const segLen = i - segStart;
          if (segLen >= minRun && contentWordCount(doc, segStart, i) >= 3) {
            for (let k = segStart; k < i; k++) claimed[k] = 1;
            const offset = segStart - run.start;
            rawSpans.push({
              tokenStart: segStart,
              tokenEnd: i,
              entry,
              srcStart: run.srcStart + offset,
              srcEnd: run.srcStart + offset + segLen,
            });
          }
          segStart = -1;
        }
      }
    }
  }

  rawSpans.sort((a, b) => a.tokenStart - b.tokenStart);

  // Number sources in order of total claimed words
  const sourceWords = new Map<string, { entry: SourceRunInput; words: number; spanCount: number }>();
  for (const sp of rawSpans) {
    const w = sp.tokenEnd - sp.tokenStart;
    const prev = sourceWords.get(sp.entry.key);
    if (prev) {
      prev.words += w;
      prev.spanCount += 1;
    } else {
      sourceWords.set(sp.entry.key, { entry: sp.entry, words: w, spanCount: 1 });
    }
  }

  const orderedSources = Array.from(sourceWords.values()).sort((a, b) => b.words - a.words);
  const keyToNum = new Map<string, number>();
  const sources: ResolvedSourceSummary[] = orderedSources.map((s, idx) => {
    const num = idx + 1;
    keyToNum.set(s.entry.key, num);
    return {
      id: num,
      key: s.entry.key,
      title: s.entry.title || s.entry.key,
      author: s.entry.author,
      year: s.entry.year,
      doi: s.entry.doi,
      url: s.entry.url,
      sourceType: s.entry.sourceType,
      matchedWords: s.words,
      percent: doc.counted > 0 ? roundTo((s.words / doc.counted) * 100, 1) : 0,
      spanCount: s.spanCount,
    };
  });

  let matchedWords = 0;
  let matchedChars = 0;
  let longest = 0;

  const spans: ResolvedSpan[] = rawSpans.map((sp) => {
    const start = doc.starts[sp.tokenStart];
    const end = doc.ends[sp.tokenEnd - 1];
    const words = sp.tokenEnd - sp.tokenStart;
    matchedWords += words;
    matchedChars += end - start;
    if (words > longest) longest = words;
    return {
      start,
      end,
      tokenStart: sp.tokenStart,
      tokenEnd: sp.tokenEnd,
      words,
      sourceId: keyToNum.get(sp.entry.key) || 1,
      sourceKey: sp.entry.key,
      sourceTitle: sp.entry.title || sp.entry.key,
      sourceUrl: sp.entry.url,
      doi: sp.entry.doi,
      srcStart: sp.srcStart,
      srcEnd: sp.srcEnd,
    };
  });

  return {
    spans,
    sources,
    stats: {
      overallPercent: doc.counted > 0 ? roundTo((matchedWords / doc.counted) * 100, 1) : 0,
      matchedWords,
      countedWords: doc.counted,
      totalWords: doc.count,
      excludedWords: doc.excludedCount,
      matchedChars,
      totalChars: doc.text.length,
      charPercent: doc.text.length > 0 ? roundTo((matchedChars / doc.text.length) * 100, 1) : 0,
      longestMatchWords: longest,
      spanCount: spans.length,
    },
  };
}

function windowScore(doc: TokenizedDocument, start: number, length: number): number {
  const seen = new Set<string>();
  let score = 0;
  for (let i = start; i < start + length; i++) {
    if (doc.excluded[i]) return -1;
    const word = doc.vocabWords[doc.ids[i]];
    if (STOP_WORDS.has(word) || seen.has(word)) continue;
    seen.add(word);
    if (/^\d+$/.test(word)) score += 0.4;
    else if (word.length >= 8) score += 3;
    else if (word.length >= 5) score += 2;
    else if (word.length >= 3) score += 1;
  }
  return seen.size >= 4 ? score : -1;
}

export function planSegments(
  doc: TokenizedDocument,
  options?: { segmentWords?: number; queryWords?: number }
): DocumentSegment[] {
  const segmentWords = options?.segmentWords ?? 35;
  const queryWords = options?.queryWords ?? 10;
  const segments: DocumentSegment[] = [];
  if (doc.count < queryWords) return segments;

  const segmentCount = Math.max(1, Math.round(doc.count / segmentWords));
  for (let s = 0; s < segmentCount; s++) {
    const start = Math.floor((s * doc.count) / segmentCount);
    const end = Math.floor(((s + 1) * doc.count) / segmentCount);
    const windows: SegmentWindow[] = [];
    const upper = Math.min(doc.count, Math.max(end, start + queryWords));
    for (let w = start; w + queryWords <= upper; w += 2) {
      const score = windowScore(doc, w, queryWords);
      if (score >= 0) windows.push({ start: w, score });
    }
    windows.sort((a, b) => b.score - a.score || a.start - b.start);
    const primary = windows[0] || null;
    const alternate = primary
      ? windows.find((win) => Math.abs(win.start - primary.start) >= queryWords - 2) || null
      : null;
    segments.push({ index: s, start, end, primary, alternate });
  }
  return segments;
}

export function queryForWindow(
  doc: TokenizedDocument,
  window: SegmentWindow,
  queryWords = 10
): string {
  const words: string[] = [];
  for (let i = window.start; i < Math.min(doc.count, window.start + queryWords); i++) {
    words.push(doc.text.slice(doc.starts[i], doc.ends[i]));
  }
  return words.join(" ");
}

/**
 * van der Corput low-discrepancy permutation so any prefix of queries covers the entire manuscript evenly.
 */
export function spreadOrder(n: number): number[] {
  const reverse = (value: number) => {
    let result = 0;
    let fraction = 0.5;
    let v = value;
    while (v > 0) {
      if (v & 1) result += fraction;
      fraction /= 2;
      v >>= 1;
    }
    return result;
  };
  return Array.from({ length: n }, (_, i) => i).sort((a, b) => reverse(a) - reverse(b) || a - b);
}

export function buildHighlightRuns(text: string, spans: ResolvedSpan[]): HighlightRun[] {
  const source = String(text || "");
  const ordered = [...(spans || [])]
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const runs: HighlightRun[] = [];
  let cursor = 0;
  for (const span of ordered) {
    const start = Math.max(0, Math.min(source.length, span.start));
    const end = Math.max(start, Math.min(source.length, span.end));
    if (start > cursor) runs.push({ text: source.slice(cursor, start), sourceId: null, marker: null });
    if (end > start) {
      runs.push({ text: source.slice(start, end), sourceId: span.sourceId, marker: span.sourceId });
    }
    cursor = Math.max(cursor, end);
  }
  if (cursor < source.length) runs.push({ text: source.slice(cursor), sourceId: null, marker: null });
  return runs;
}
