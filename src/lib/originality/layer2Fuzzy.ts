// Chetak 1.2 — Layer 2: Fuzzy Matching Engine
// Implements Levenshtein distance, Jaccard similarity, MinHash signatures, LSH candidate retrieval, and shingling.

import {
  STOPWORDS,
  commonPhraseCoverage,
  isCommonTechnicalPhrase,
  isSpanExcluded,
  lightStem,
  segmentSentencesWithOffsets,
} from "./textNormalizer";
import type { SourceDocument, SourceMatch, TextSpan } from "./types";

const MINHASH_NUM_HASHES = 64;
const LSH_BANDS = 16;
const LSH_ROWS = 4; // 16 * 4 === 64
const LARGE_PRIME = 2147483647; // 2^31 - 1

// Deterministic linear congruential hash parameters (a * h + b) % p
const HASH_A = Array.from({ length: MINHASH_NUM_HASHES }, (_, i) => ((i * 2654435761) % (LARGE_PRIME - 1)) + 1);
const HASH_B = Array.from({ length: MINHASH_NUM_HASHES }, (_, i) => ((i * 1597334677 + 12345) % LARGE_PRIME));

function fnv1a32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  // Guard extremely long inputs by using token-level edit distance
  const s1 = a.length > 600 ? a.slice(0, 600) : a;
  const s2 = b.length > 600 ? b.slice(0, 600) : b;

  const m = s1.length;
  const n = s2.length;
  let prev = new Int32Array(n + 1);
  let curr = new Int32Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ch1 = s1.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ch1 === s2.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

export function normalizedLevenshteinSimilarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  const dist = levenshteinDistance(a, b);
  return Math.max(0, 1 - dist / Math.min(maxLen, 600));
}

export function buildWordShingles(words: string[], k = 3): Set<string> {
  const out = new Set<string>();
  const safeK = Math.max(1, k);
  if (words.length < safeK) {
    if (words.length > 0) out.add(words.join(" "));
    return out;
  }
  for (let i = 0; i <= words.length - safeK; i++) {
    out.add(words.slice(i, i + safeK).join(" "));
  }
  return out;
}

export function buildCharShingles(normText: string, k = 5): Set<string> {
  const out = new Set<string>();
  const s = normText.replace(/\s+/g, " ").trim();
  if (s.length < k) {
    if (s.length > 0) out.add(s);
    return out;
  }
  for (let i = 0; i <= s.length - k; i++) {
    out.add(s.slice(i, i + k));
  }
  return out;
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let smaller = a;
  let larger = b;
  if (a.size > b.size) {
    smaller = b;
    larger = a;
  }
  let intersect = 0;
  for (const item of smaller) {
    if (larger.has(item)) intersect++;
  }
  const union = a.size + b.size - intersect;
  return union === 0 ? 0 : intersect / union;
}

export function computeMinHashSignature(shingles: Set<string>): Uint32Array {
  const sig = new Uint32Array(MINHASH_NUM_HASHES);
  sig.fill(LARGE_PRIME);
  if (shingles.size === 0) return sig;

  for (const sh of shingles) {
    const x = fnv1a32(sh) % LARGE_PRIME;
    for (let h = 0; h < MINHASH_NUM_HASHES; h++) {
      // Avoid 53-bit precision overflow using modular multiplication
      const val = ((HASH_A[h] * (x & 0xffff)) + HASH_B[h] + (((HASH_A[h] * ((x >>> 16) & 0xffff)) % LARGE_PRIME) * 65536)) % LARGE_PRIME;
      if (val < sig[h]) sig[h] = val;
    }
  }
  return sig;
}

export function estimateMinHashJaccard(sigA: Uint32Array, sigB: Uint32Array): number {
  const len = Math.min(sigA.length, sigB.length);
  if (len === 0) return 0;
  let equal = 0;
  for (let i = 0; i < len; i++) {
    if (sigA[i] === sigB[i]) equal++;
  }
  return equal / len;
}

export interface LshEntry<T> {
  item: T;
  signature: Uint32Array;
}

export class LshIndex<T> {
  private buckets: Array<Map<string, number[]>> = Array.from(
    { length: LSH_BANDS },
    () => new Map<string, number[]>()
  );
  private entries: LshEntry<T>[] = [];

  add(item: T, signature: Uint32Array): void {
    const id = this.entries.length;
    this.entries.push({ item, signature });
    for (let b = 0; b < LSH_BANDS; b++) {
      const start = b * LSH_ROWS;
      const key = `${signature[start]}:${signature[start + 1]}:${signature[start + 2]}:${signature[start + 3]}`;
      const bucket = this.buckets[b].get(key);
      if (bucket) bucket.push(id);
      else this.buckets[b].set(key, [id]);
    }
  }

  query(signature: Uint32Array, maxCandidates = 20): LshEntry<T>[] {
    const candidateIds = new Set<number>();
    for (let b = 0; b < LSH_BANDS; b++) {
      const start = b * LSH_ROWS;
      const key = `${signature[start]}:${signature[start + 1]}:${signature[start + 2]}:${signature[start + 3]}`;
      const bucket = this.buckets[b].get(key);
      if (!bucket) continue;
      for (const id of bucket) {
        candidateIds.add(id);
        if (candidateIds.size >= maxCandidates * 3) break;
      }
    }
    return Array.from(candidateIds)
      .slice(0, maxCandidates)
      .map((id) => this.entries[id]);
  }
}

interface SourceSentenceIndex {
  doc: SourceDocument;
  text: string;
  norm: string;
  stemmedWords: string[];
  contentSet: Set<string>;
  wordShingles: Set<string>;
  charShingles: Set<string>;
  sig: Uint32Array;
}

function getContentStemSet(words: string[]): Set<string> {
  const out = new Set<string>();
  for (const w of words) {
    if (w.length <= 2 || STOPWORDS.has(w)) continue;
    out.add(lightStem(w));
  }
  return out;
}

export interface Layer2Options {
  wordShingleSize?: number;
  jaccardThreshold?: number;
  levenshteinThreshold?: number;
  minSentenceWords?: number;
  suppressCommonTechnicalPhrases?: boolean;
  excludedSpans?: TextSpan[];
  skipSpans?: Array<{ start: number; end: number }>;
}

export function runLayer2FuzzyMatching(
  documentText: string,
  sources: SourceDocument[],
  options?: Layer2Options
): SourceMatch[] {
  const shingleSize = Math.max(2, options?.wordShingleSize ?? 3);
  const jaccardThreshold = options?.jaccardThreshold ?? 0.28;
  const levThreshold = options?.levenshteinThreshold ?? 0.55;
  const minWords = Math.max(5, options?.minSentenceWords ?? 5);
  const suppressCommon = options?.suppressCommonTechnicalPhrases ?? true;
  const excludedSpans = options?.excludedSpans ?? [];
  const skipSpans = options?.skipSpans ?? [];

  const cleanSources = sources.filter((s) => s.text && s.text.trim().length > 0);
  if (cleanSources.length === 0) return [];

  const lsh = new LshIndex<SourceSentenceIndex>();
  const allSrcItems: SourceSentenceIndex[] = [];

  for (const doc of cleanSources) {
    for (const s of segmentSentencesWithOffsets(doc.text)) {
      if (s.tokens.length < minWords) continue;
      const words = s.tokens.map((t) => t.norm);
      const stemmedWords = words.map(lightStem);
      const wordShingles = buildWordShingles(stemmedWords, shingleSize);
      const charShingles = buildCharShingles(s.norm, 5);
      const sig = computeMinHashSignature(charShingles);
      const entry: SourceSentenceIndex = {
        doc,
        text: s.text,
        norm: s.norm,
        stemmedWords,
        contentSet: getContentStemSet(words),
        wordShingles,
        charShingles,
        sig,
      };
      allSrcItems.push(entry);
      lsh.add(entry, sig);
    }
  }

  if (allSrcItems.length === 0) return [];

  const matches: SourceMatch[] = [];
  const docSentences = segmentSentencesWithOffsets(documentText);

  for (const sent of docSentences) {
    if (sent.tokens.length < minWords) continue;
    if (isSpanExcluded(sent.start, sent.end, excludedSpans)) continue;
    if (skipSpans.some((sp) => sent.start >= sp.start && sent.end <= sp.end)) continue;
    if (suppressCommon && isCommonTechnicalPhrase(sent.text)) continue;
    if (suppressCommon && commonPhraseCoverage(sent.text) >= 0.72) continue;

    const words = sent.tokens.map((t) => t.norm);
    const stemmedWords = words.map(lightStem);
    const contentSet = getContentStemSet(words);
    if (contentSet.size < 4) continue;

    const wordShingles = buildWordShingles(stemmedWords, shingleSize);
    const charShingles = buildCharShingles(sent.norm, 5);
    const sig = computeMinHashSignature(charShingles);

    // Retrieve candidates via LSH (with direct fallback when corpus is small <= 120 sentences)
    const lshCandidates = lsh.query(sig, 25).map((e) => e.item);
    const candidates =
      allSrcItems.length <= 120
        ? allSrcItems
        : lshCandidates.length > 0
        ? lshCandidates
        : [];

    let best: { src: SourceSentenceIndex; combined: number; wordJac: number; charJac: number; lev: number; minHashEst: number } | null = null;

    for (const src of candidates) {
      const minHashEst = estimateMinHashJaccard(sig, src.sig);
      const wordJac = jaccardSimilarity(wordShingles, src.wordShingles);
      const charJac = jaccardSimilarity(charShingles, src.charShingles);
      const contentJac = jaccardSimilarity(contentSet, src.contentSet);

      // Cheap pre-filter before expensive Levenshtein
      if (wordJac < jaccardThreshold * 0.6 && charJac < 0.32 && contentJac < 0.45 && minHashEst < 0.25) {
        continue;
      }

      const lev = normalizedLevenshteinSimilarity(sent.norm, src.norm);
      const combined = Math.min(1, wordJac * 0.35 + charJac * 0.25 + contentJac * 0.2 + lev * 0.2);

      // Require clear structural/word overlap so common technical vocabulary alone doesn't trigger
      const passes =
        (wordJac >= jaccardThreshold && contentJac >= 0.40) ||
        (charJac >= 0.45 && contentJac >= 0.45) ||
        (lev >= levThreshold && contentJac >= 0.45);

      if (!passes) continue;

      if (!best || combined > best.combined) {
        best = { src, combined, wordJac, charJac, lev, minHashEst };
      }
    }

    if (best) {
      // Skip near-identical exact matches (already handled by Layer 1)
      if (best.lev >= 0.96 && sent.norm === best.src.norm) continue;

      matches.push({
        sourceId: best.src.doc.id,
        sourceTitle: best.src.doc.title,
        sourceAuthor: best.src.doc.author,
        sourceUrl: best.src.doc.url,
        doi: best.src.doc.doi,
        matchedText: best.src.text,
        originalText: sent.text,
        matchType: "fuzzy",
        similarityScore: Math.round(best.combined * 1000) / 1000,
        startOffset: sent.start,
        endOffset: sent.end,
        attributionStatus: "uncertain",
        explanation: `Fuzzy modification detected (Word Jaccard ${Math.round(best.wordJac * 100)}%, Char Shingle Jaccard ${Math.round(best.charJac * 100)}%, Levenshtein ${Math.round(best.lev * 100)}%, MinHash ${Math.round(best.minHashEst * 100)}%).`,
        layer: 2,
      });
    }
  }

  return matches;
}
