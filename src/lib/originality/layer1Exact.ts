// Chetak 1.2 — Layer 1: Exact Text Matching Engine
// Word-level, n-gram, 4-word sequence, normalized sentence/paragraph matching, and repeated passage detection.

import {
  type OffsetSegment,
  commonPhraseCoverage,
  isCommonTechnicalPhrase,
  isSpanExcluded,
  segmentParagraphsWithOffsets,
  segmentSentencesWithOffsets,
  tokenizeWordsWithOffsets,
} from "./textNormalizer";
import {
  MAX_BRIDGE_GAP,
  MIN_RUN_WORDS,
  buildDocIndex,
  findSourceRuns,
  tokenizeDocument,
  tokenizeSource,
} from "./turnitinMatcher";
import type { SourceDocument, SourceMatch, TextSpan } from "./types";

interface IndexedSource {
  doc: SourceDocument;
  tokens: Array<{ norm: string; start: number; end: number }>;
  seq4Map: Map<string, number[]>; // 4-word sequence -> token start indexes
  ngramSet: Set<string>;
  sentenceNormMap: Map<string, string>; // normalized sentence -> raw text
  paragraphNormMap: Map<string, string>; // normalized paragraph -> raw text
}

function buildSeqKey(tokens: Array<{ norm: string }>, startIdx: number, size: number): string {
  let key = tokens[startIdx].norm;
  for (let i = 1; i < size; i++) {
    key += " " + tokens[startIdx + i].norm;
  }
  return key;
}

function indexSource(doc: SourceDocument, ngramSize: number): IndexedSource {
  const tokens = tokenizeWordsWithOffsets(doc.text);
  const seq4Map = new Map<string, number[]>();
  const ngramSet = new Set<string>();

  for (let i = 0; i <= tokens.length - 4; i++) {
    const key = buildSeqKey(tokens, i, 4);
    const existing = seq4Map.get(key);
    if (existing) {
      if (existing.length < 16) existing.push(i);
    } else {
      seq4Map.set(key, [i]);
    }
  }

  for (let i = 0; i <= tokens.length - ngramSize; i++) {
    ngramSet.add(buildSeqKey(tokens, i, ngramSize));
  }

  const sentenceNormMap = new Map<string, string>();
  for (const s of segmentSentencesWithOffsets(doc.text)) {
    if (s.tokens.length >= 4) sentenceNormMap.set(s.norm, s.text);
  }

  const paragraphNormMap = new Map<string, string>();
  for (const p of segmentParagraphsWithOffsets(doc.text)) {
    if (p.tokens.length >= 8) paragraphNormMap.set(p.norm, p.text);
  }

  return { doc, tokens, seq4Map, ngramSet, sentenceNormMap, paragraphNormMap };
}

export interface Layer1Options {
  ngramSize?: number;
  threshold?: number;
  minSequenceWords?: number;
  suppressCommonTechnicalPhrases?: boolean;
  detectInternalRepetition?: boolean;
  excludedSpans?: TextSpan[];
}

export function runLayer1ExactMatching(
  documentText: string,
  sources: SourceDocument[],
  options?: Layer1Options
): SourceMatch[] {
  const ngramSize = Math.max(3, Math.floor(options?.ngramSize ?? 4));
  const threshold = options?.threshold ?? 0.35;
  const minSeqWords = Math.max(4, Math.floor(options?.minSequenceWords ?? 4));
  const suppressCommon = options?.suppressCommonTechnicalPhrases ?? true;
  const detectInternal = options?.detectInternalRepetition ?? true;
  const excludedSpans = options?.excludedSpans ?? [];

  const matches: SourceMatch[] = [];
  const docSentences = segmentSentencesWithOffsets(documentText);
  const docParagraphs = segmentParagraphsWithOffsets(documentText);
  const indexedSources = sources
    .filter((s) => s.text && s.text.trim().length > 0)
    .map((s) => indexSource(s, ngramSize));

  // Track exact paragraph matches to avoid emitting redundant sub-sentence duplicates
  const matchedParaSpans: Array<{ start: number; end: number }> = [];

  if (indexedSources.length > 0) {
    // 1. Exact normalized paragraph matching
    for (const para of docParagraphs) {
      if (para.tokens.length < 8) continue;
      if (isSpanExcluded(para.start, para.end, excludedSpans)) continue;
      for (const idx of indexedSources) {
        const srcPara = idx.paragraphNormMap.get(para.norm);
        if (srcPara) {
          matchedParaSpans.push({ start: para.start, end: para.end });
          matches.push({
            sourceId: idx.doc.id,
            sourceTitle: idx.doc.title,
            sourceAuthor: idx.doc.author,
            sourceUrl: idx.doc.url,
            doi: idx.doc.doi,
            matchedText: srcPara,
            originalText: para.text,
            matchType: "exact",
            similarityScore: 1,
            startOffset: para.start,
            endOffset: para.end,
            attributionStatus: "uncertain",
            explanation: `Exact normalized paragraph match (${para.tokens.length} words).`,
            layer: 1,
          });
          break;
        }
      }
    }

    // 2. Sentence-level exact + n-gram + 4-word contiguous sequence matching
    for (const sent of docSentences) {
      if (sent.tokens.length < minSeqWords) continue;
      if (isSpanExcluded(sent.start, sent.end, excludedSpans)) continue;
      if (matchedParaSpans.some((p) => sent.start >= p.start && sent.end <= p.end)) continue;

      if (suppressCommon && isCommonTechnicalPhrase(sent.text)) continue;

      let bestMatch: SourceMatch | null = null;
      let bestScore = 0;

      for (const idx of indexedSources) {
        // Direct normalized sentence exact match
        const exactSrcSent = idx.sentenceNormMap.get(sent.norm);
        if (exactSrcSent) {
          bestScore = 1;
          bestMatch = {
            sourceId: idx.doc.id,
            sourceTitle: idx.doc.title,
            sourceAuthor: idx.doc.author,
            sourceUrl: idx.doc.url,
            doi: idx.doc.doi,
            matchedText: exactSrcSent,
            originalText: sent.text,
            matchType: "exact",
            similarityScore: 1,
            startOffset: sent.start,
            endOffset: sent.end,
            attributionStatus: "uncertain",
            explanation: `Exact normalized sentence match (${sent.tokens.length} words).`,
            layer: 1,
          };
          break;
        }

        // N-gram overlap score
        const totalGrams = Math.max(0, sent.tokens.length - ngramSize + 1);
        let gramHits = 0;
        if (totalGrams > 0) {
          const seen = new Set<string>();
          for (let i = 0; i <= sent.tokens.length - ngramSize; i++) {
            const g = buildSeqKey(sent.tokens, i, ngramSize);
            if (seen.has(g)) continue;
            seen.add(g);
            if (idx.ngramSet.has(g)) gramHits++;
          }
        }
        const gramScore = totalGrams > 0 ? gramHits / totalGrams : 0;

        // Longest contiguous >= 4-word sequence match
        let longestLen = 0;
        let longestDocStartIdx = -1;
        let longestSrcStartIdx = -1;
        for (let i = 0; i <= sent.tokens.length - 4; i++) {
          const key4 = buildSeqKey(sent.tokens, i, 4);
          const starts = idx.seq4Map.get(key4);
          if (!starts) continue;
          for (const sIdx of starts) {
            let run = 4;
            while (
              i + run < sent.tokens.length &&
              sIdx + run < idx.tokens.length &&
              sent.tokens[i + run].norm === idx.tokens[sIdx + run].norm
            ) {
              run++;
            }
            if (run > longestLen) {
              longestLen = run;
              longestDocStartIdx = i;
              longestSrcStartIdx = sIdx;
            }
          }
        }

        const seqCoverage = longestLen / sent.tokens.length;
        const effectiveScore = Math.max(gramScore, seqCoverage);

        // Suppress short technical boilerplate 4-grams
        const hasSubstantiveRun = longestLen >= 6 || (longestLen >= 4 && gramScore >= threshold);
        const triggersExact =
          gramScore >= threshold ||
          (hasSubstantiveRun && effectiveScore >= threshold);

        if (!triggersExact || longestDocStartIdx === -1) continue;

        const docRunStart = sent.tokens[longestDocStartIdx].start;
        const docRunEnd = sent.tokens[longestDocStartIdx + longestLen - 1].end;
        const docRunText = documentText.slice(docRunStart, docRunEnd);

        if (suppressCommon && longestLen <= 6 && commonPhraseCoverage(docRunText) >= 0.75) {
          continue;
        }

        const srcRunStart = idx.tokens[longestSrcStartIdx].start;
        const srcRunEnd = idx.tokens[longestSrcStartIdx + longestLen - 1].end;
        const srcRunText = idx.doc.text.slice(srcRunStart, srcRunEnd);

        if (effectiveScore > bestScore) {
          bestScore = effectiveScore;
          const isFullSentence = gramScore >= threshold && effectiveScore >= 0.6;
          bestMatch = {
            sourceId: idx.doc.id,
            sourceTitle: idx.doc.title,
            sourceAuthor: idx.doc.author,
            sourceUrl: idx.doc.url,
            doi: idx.doc.doi,
            matchedText: isFullSentence ? srcRunText : srcRunText,
            originalText: isFullSentence ? sent.text : docRunText,
            matchType: "exact",
            similarityScore: Math.round(Math.min(1, effectiveScore) * 1000) / 1000,
            startOffset: isFullSentence ? sent.start : docRunStart,
            endOffset: isFullSentence ? sent.end : docRunEnd,
            attributionStatus: "uncertain",
            explanation: `Exact ${ngramSize}-gram overlap ${Math.round(gramScore * 100)}% with a ${longestLen}-word contiguous matching sequence.`,
            layer: 1,
          };
        }
      }

      if (bestMatch) matches.push(bestMatch);
    }

    // 2b. Bridged 5-shingle diagonal run matching (catches 1-2 word mosaic edits inside 7+ word copied runs)
    const cleanForBridge = sources.filter((s) => s.text && s.text.trim().length > 0);
    if (cleanForBridge.length > 0) {
      const tokDoc = tokenizeDocument(documentText, { excludeQuotes: false });
      const tokIndex = buildDocIndex(tokDoc);
      for (const srcDoc of cleanForBridge) {
        const srcIds = tokenizeSource(srcDoc.text, tokDoc);
        const runs = findSourceRuns(tokDoc, tokIndex, srcIds, {
          minRun: MIN_RUN_WORDS,
          maxGap: MAX_BRIDGE_GAP,
        });
        for (const run of runs) {
          const start = tokDoc.starts[run.start];
          const end = tokDoc.ends[run.end - 1];
          if (isSpanExcluded(start, end, excludedSpans)) continue;
          const runLen = Math.max(1, end - start);
          const alreadyCovered = matches.some((m) => {
            const lo = Math.max(start, m.startOffset);
            const hi = Math.min(end, m.endOffset);
            return hi > lo && (hi - lo) / runLen >= 0.55;
          });
          if (alreadyCovered) continue;
          const excerpt = documentText.slice(start, end);
          if (suppressCommon && run.end - run.start <= 8 && commonPhraseCoverage(excerpt) >= 0.75) {
            continue;
          }
          matches.push({
            sourceId: srcDoc.id,
            sourceTitle: srcDoc.title,
            sourceAuthor: srcDoc.author,
            sourceUrl: srcDoc.url,
            doi: srcDoc.doi,
            matchedText: excerpt,
            originalText: excerpt,
            matchType: "exact",
            similarityScore: Math.round(Math.min(1, 0.72 + ((run.end - run.start) / 60)) * 1000) / 1000,
            startOffset: start,
            endOffset: end,
            attributionStatus: "uncertain",
            explanation: `Bridged 5-shingle matching run (${run.end - run.start} words; tolerates up to ${MAX_BRIDGE_GAP} edited words).`,
            layer: 1,
          });
        }
      }
    }
  }

  // 3. Internal repeated passage detection (within document itself)
  if (detectInternal) {
    const seenSent = new Map<string, OffsetSegment>();
    for (const sent of docSentences) {
      if (sent.tokens.length < 8) continue;
      if (isSpanExcluded(sent.start, sent.end, excludedSpans)) continue;
      if (suppressCommon && isCommonTechnicalPhrase(sent.text)) continue;

      const prev = seenSent.get(sent.norm);
      if (prev) {
        // Avoid duplicating if already matched against an external source at the same offset
        const already = matches.some((m) => m.startOffset === sent.start && m.endOffset === sent.end);
        if (!already) {
          matches.push({
            sourceId: "internal:self",
            sourceTitle: "Internal Document Repetition",
            matchedText: prev.text,
            originalText: sent.text,
            matchType: "exact",
            similarityScore: 1,
            startOffset: sent.start,
            endOffset: sent.end,
            attributionStatus: "uncertain",
            explanation: `Repeated passage matching an earlier sentence at offset ${prev.start}-${prev.end}.`,
            layer: 1,
          });
        }
      } else {
        seenSent.set(sent.norm, sent);
      }
    }
  }

  return matches;
}
