// Chetak 1.2 — Deduplicated Span-Based Originality Scoring Engine
// Never sums layer percentages. Computes overall similarity from merged deduplicated spans
// divided by eligible document length (with transparent exclusion reporting).

import { mergeIntervals } from "./textNormalizer";
import type {
  CitationAnalysisReport,
  ExclusionSummary,
  OriginalityScores,
  SourceMatch,
} from "./types";

function pct(num: number, denom: number): number {
  if (denom <= 0) return 0;
  return Math.round(Math.max(0, Math.min(100, (num / denom) * 100)) * 10) / 10;
}

function sumMergedChars(
  matches: SourceMatch[],
  excluded: ExclusionSummary["excludedSpans"]
): number {
  if (matches.length === 0) return 0;
  const rawSpans = matches.map((m) => ({ start: m.startOffset, end: m.endOffset }));
  const merged = mergeIntervals(rawSpans);
  let total = 0;
  for (const sp of merged) {
    let len = sp.end - sp.start;
    if (len <= 0) continue;
    for (const ex of excluded) {
      const lo = Math.max(sp.start, ex.start);
      const hi = Math.min(sp.end, ex.end);
      if (hi > lo) len -= hi - lo;
    }
    if (len > 0) total += len;
  }
  return total;
}

/**
 * Computes separate, non-additive similarity metrics plus overall deduplicated similarity percentage.
 */
export function computeOriginalityScores(params: {
  matches: SourceMatch[];
  exclusions: ExclusionSummary;
  citationAnalysis: CitationAnalysisReport;
}): OriginalityScores {
  const { matches, exclusions, citationAnalysis } = params;
  const denom = Math.max(1, exclusions.eligibleChars);

  const exactMatches = matches.filter((m) => m.matchType === "exact");
  const fuzzyMatches = matches.filter((m) => m.matchType === "fuzzy");
  const semanticMatches = matches.filter((m) => m.matchType === "semantic");

  const exactChars = sumMergedChars(exactMatches, exclusions.excludedSpans);
  const fuzzyChars = sumMergedChars(fuzzyMatches, exclusions.excludedSpans);
  const semanticChars = sumMergedChars(semanticMatches, exclusions.excludedSpans);
  const overallChars = sumMergedChars(matches, exclusions.excludedSpans);

  return {
    exactMatchPct: pct(exactChars, denom),
    fuzzyMatchPct: pct(fuzzyChars, denom),
    semanticSimilarityPct: pct(semanticChars, denom),
    citationCoveragePct: citationAnalysis.citationCoveragePct,
    sourceAttributionCoveragePct: citationAnalysis.sourceAttributionCoveragePct,
    overallSimilarityPct: pct(overallChars, denom),
    disclaimer:
      "Similarity percentage measures text/meaning overlap against checked sources only. It is not a definitive plagiarism probability and does not include Turnitin or iThenticate proprietary databases.",
  };
}
