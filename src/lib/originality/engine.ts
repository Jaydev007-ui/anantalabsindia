// Chetak 1.2 — Multi-Layer Originality Intelligence Orchestrator
// Runs Layers 1 (Exact), 2 (Fuzzy/MinHash/LSH), 3 (Semantic), optional Layer 4 candidates,
// and Layer 5 (Citation & Attribution Analysis), deduplicating spans cleanly (`exact` > `fuzzy` > `semantic`).

import { runLayer1ExactMatching } from "./layer1Exact";
import { runLayer2FuzzyMatching } from "./layer2Fuzzy";
import { runLayer3SemanticMatching } from "./layer3Semantic";
import { analyzeCitations } from "./layer5Citation";
import { verifyFactualIntegrity } from "./factualIntegrity";
import { computeOriginalityScores } from "./scorer";
import { detectExcludedSpans } from "./textNormalizer";
import type {
  DetectionConfig,
  MatchType,
  OriginalityReport,
  OriginalitySourceSummary,
  SourceDocument,
  SourceMatch,
} from "./types";

const TYPE_PRIORITY: Record<MatchType, number> = {
  exact: 3,
  fuzzy: 2,
  semantic: 1,
};

function generateReportId(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, "0");
  return `CHK-ORG-${y}${m}${d}-${rand}`;
}

function deduplicateMatches(raw: SourceMatch[]): SourceMatch[] {
  // Sort by priority (exact > fuzzy > semantic), then highest similarityScore, then longest span
  const sorted = [...raw].sort((a, b) => {
    const pDiff = TYPE_PRIORITY[b.matchType] - TYPE_PRIORITY[a.matchType];
    if (pDiff !== 0) return pDiff;
    if (b.similarityScore !== a.similarityScore) return b.similarityScore - a.similarityScore;
    return b.endOffset - b.startOffset - (a.endOffset - a.startOffset);
  });

  const kept: SourceMatch[] = [];
  for (const cand of sorted) {
    const len = Math.max(1, cand.endOffset - cand.startOffset);
    const heavilyOverlaps = kept.some((k) => {
      const lo = Math.max(cand.startOffset, k.startOffset);
      const hi = Math.min(cand.endOffset, k.endOffset);
      if (hi <= lo) return false;
      const overlap = hi - lo;
      return overlap / len >= 0.6;
    });
    if (!heavilyOverlaps) {
      kept.push(cand);
    }
  }

  return kept.sort((a, b) => a.startOffset - b.startOffset);
}

function buildSourceSummaries(
  matches: SourceMatch[],
  sources: SourceDocument[]
): OriginalitySourceSummary[] {
  const docMap = new Map(sources.map((s) => [s.id, s]));
  const summaryMap = new Map<string, OriginalitySourceSummary>();

  for (const m of matches) {
    const doc = docMap.get(m.sourceId);
    let sum = summaryMap.get(m.sourceId);
    if (!sum) {
      sum = {
        sourceId: m.sourceId,
        sourceTitle: m.sourceTitle,
        sourceAuthor: m.sourceAuthor ?? doc?.author,
        year: doc?.year,
        doi: m.doi ?? doc?.doi,
        sourceUrl: m.sourceUrl ?? doc?.url,
        sourceType: doc?.sourceType ?? (m.sourceId === "internal:self" ? "internal" : "user_text"),
        retrievedAt: doc?.retrievedAt ?? new Date().toISOString(),
        matchCount: 0,
        exactCount: 0,
        fuzzyCount: 0,
        semanticCount: 0,
        maxSimilarity: 0,
        matchedChars: 0,
      };
      summaryMap.set(m.sourceId, sum);
    }
    sum.matchCount += 1;
    if (m.matchType === "exact") sum.exactCount += 1;
    else if (m.matchType === "fuzzy") sum.fuzzyCount += 1;
    else sum.semanticCount += 1;
    if (m.similarityScore > sum.maxSimilarity) sum.maxSimilarity = m.similarityScore;
    sum.matchedChars += Math.max(0, m.endOffset - m.startOffset);
  }

  return Array.from(summaryMap.values()).sort(
    (a, b) => b.matchedChars - a.matchedChars || b.maxSimilarity - a.maxSimilarity
  );
}

export async function runOriginalityAnalysis(params: {
  title?: string;
  documentText: string;
  sources: SourceDocument[];
  config?: DetectionConfig;
  originalBeforeRewrite?: string;
  requiredTokens?: string[];
  extraWarnings?: string[];
  usedLayer4Index?: boolean;
}): Promise<OriginalityReport> {
  const title = (params.title || "Manuscript").trim() || "Manuscript";
  const text = params.documentText || "";
  const sources = params.sources || [];
  const cfg = params.config || {};
  const warnings = [...(params.extraWarnings || [])];

  const exclusions = detectExcludedSpans(text, {
    excludeBibliography: cfg.excludeBibliography ?? true,
    excludeQuotes: cfg.excludeQuotes ?? true,
  });

  const layersExecuted: Array<1 | 2 | 3 | 4 | 5> = [1, 2, 3, 5];
  if (params.usedLayer4Index) layersExecuted.splice(3, 0, 4);

  // Layer 1: Exact Text Matching
  const layer1Matches = runLayer1ExactMatching(text, sources, {
    ngramSize: cfg.exactNgramSize ?? 4,
    threshold: cfg.exactThreshold ?? 0.35,
    minSequenceWords: 4,
    suppressCommonTechnicalPhrases: cfg.suppressCommonTechnicalPhrases ?? true,
    detectInternalRepetition: cfg.detectInternalRepetition ?? true,
    excludedSpans: exclusions.excludedSpans,
  });

  const exactSpans = layer1Matches.map((m) => ({ start: m.startOffset, end: m.endOffset }));

  // Layer 2: Fuzzy Matching (Levenshtein + Jaccard + MinHash + LSH)
  const layer2Matches = runLayer2FuzzyMatching(text, sources, {
    wordShingleSize: cfg.fuzzyWordShingleSize ?? 3,
    jaccardThreshold: cfg.fuzzyJaccardThreshold ?? 0.28,
    levenshteinThreshold: cfg.fuzzyLevenshteinThreshold ?? 0.55,
    minSentenceWords: cfg.minSentenceWords ?? 5,
    suppressCommonTechnicalPhrases: cfg.suppressCommonTechnicalPhrases ?? true,
    excludedSpans: exclusions.excludedSpans,
    skipSpans: exactSpans,
  });

  const exactOrFuzzySpans = [
    ...exactSpans,
    ...layer2Matches.map((m) => ({ start: m.startOffset, end: m.endOffset })),
  ];

  // Layer 3: Semantic Similarity (Dense embeddings if provided, else concept-vector fallback)
  const layer3Res = await runLayer3SemanticMatching(text, sources, {
    semanticThreshold: cfg.semanticThreshold ?? 0.82,
    semanticFallbackThreshold: cfg.semanticFallbackThreshold ?? 0.58,
    minSentenceWords: cfg.minSentenceWords ?? 5,
    suppressCommonTechnicalPhrases: cfg.suppressCommonTechnicalPhrases ?? true,
    excludedSpans: exclusions.excludedSpans,
    skipSpans: exactOrFuzzySpans,
    embedder: cfg.embedder,
  });
  warnings.push(...layer3Res.warnings);

  const matches = deduplicateMatches([
    ...layer1Matches,
    ...layer2Matches,
    ...layer3Res.matches,
  ]);

  // Layer 5: Citation & Attribution Analysis
  const citationAnalysis = analyzeCitations(text, matches, exclusions.excludedSpans);

  // Separate non-additive scores
  const scores = computeOriginalityScores({ matches, exclusions, citationAnalysis });

  // Optional Factual Integrity verification (when comparing rewrite vs original)
  const factualIntegrity =
    typeof params.originalBeforeRewrite === "string"
      ? verifyFactualIntegrity(params.originalBeforeRewrite, text, params.requiredTokens || [])
      : undefined;

  const docWords = text.trim() ? text.trim().split(/\s+/).filter(Boolean).length : 0;

  return {
    reportId: generateReportId(),
    generatedAt: new Date().toISOString(),
    title,
    scores,
    exclusions,
    matches,
    sources: buildSourceSummaries(matches, sources),
    citationAnalysis,
    factualIntegrity,
    semanticMode: layer3Res.semanticMode,
    layersExecuted,
    warnings,
    documentLengthChars: text.length,
    documentWordCount: docWords,
  };
}
