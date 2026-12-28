// Chetak 1.2 — Layer 3: Semantic Similarity Engine
// Supports Gemini dense embeddings (x-goog-api-key header, never URL param)
// plus a deterministic offline stemmed-concept + synonym-expanded cosine vector fallback.

import {
  STOPWORDS,
  commonPhraseCoverage,
  isCommonTechnicalPhrase,
  isSpanExcluded,
  lightStem,
  segmentSentencesWithOffsets,
} from "./textNormalizer";
import type { SourceDocument, SourceMatch, TextSpan } from "./types";

// Lightweight academic synonym canonicalization map for offline semantic fallback
const CONCEPT_GROUPS: Record<string, string> = {
  // verbs
  improve: "c_enhance", enhance: "c_enhance", boost: "c_enhance", strengthen: "c_enhance", elevate: "c_enhance",
  increase: "c_rise", rise: "c_rise", climb: "c_rise", grow: "c_rise", expand: "c_rise",
  decrease: "c_drop", reduce: "c_drop", decline: "c_drop", lower: "c_drop", diminish: "c_drop", drop: "c_drop",
  show: "c_demonstrate", demonstrate: "c_demonstrate", reveal: "c_demonstrate", indicate: "c_demonstrate", exhibit: "c_demonstrate", display: "c_demonstrate",
  study: "c_investigate", investigate: "c_investigate", examine: "c_investigate", evaluate: "c_investigate", assess: "c_investigate", analyze: "c_investigate",
  create: "c_produce", produce: "c_produce", synthesize: "c_produce", fabricate: "c_produce", manufacture: "c_produce", generate: "c_produce", build: "c_produce",
  use: "c_apply", utilize: "c_apply", apply: "c_apply", employ: "c_apply", adopt: "c_apply",
  predict: "c_forecast", forecast: "c_forecast", estimate: "c_forecast", model: "c_forecast",
  prevent: "c_inhibit", inhibit: "c_inhibit", suppress: "c_inhibit", block: "c_inhibit",
  // nouns / adjectives
  method: "c_approach", approach: "c_approach", technique: "c_approach", strategy: "c_approach", procedure: "c_approach",
  result: "c_outcome", outcome: "c_outcome", finding: "c_outcome", observation: "c_outcome",
  energy: "c_power", power: "c_power", sunlight: "c_solar", solar: "c_solar", illumination: "c_solar",
  food: "c_nutrient", nutrient: "c_nutrient", glucose: "c_nutrient",
  plant: "c_flora", foliage: "c_flora", vegetation: "c_flora", leaf: "c_flora",
  scaffold: "c_matrix", implant: "c_implant", prosthesis: "c_implant",
  bone: "c_osseous", osteointegration: "c_osseous", osseointegration: "c_osseous",
  hardness: "c_stiffness", stiffness: "c_stiffness", rigid: "c_stiffness",
  accuracy: "c_precision", precision: "c_precision", performance: "c_perf",
  fast: "c_rapid", rapid: "c_rapid", quick: "c_rapid", swift: "c_rapid",
  significant: "c_notable", substantial: "c_notable", notable: "c_notable", considerable: "c_notable",
  material: "c_substrate", composite: "c_composite", blend: "c_composite", hybrid: "c_composite",
  patient: "c_subject", clinical: "c_clinical", biomedical: "c_biomed", medical: "c_biomed",
};

function canonicalizeToken(raw: string): string {
  const st = lightStem(raw);
  return CONCEPT_GROUPS[raw] || CONCEPT_GROUPS[st] || st;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i] * vec[i];
  const norm = Math.sqrt(sumSq) || 1;
  return vec.map((v) => v / norm);
}

/**
 * Sparse deterministic semantic vector using canonicalized content stems & concept groups.
 */
function buildConceptVector(normTokens: string[]): Map<string, number> {
  const vec = new Map<string, number>();
  const concepts: string[] = [];
  for (const w of normTokens) {
    if (w.length <= 2 || STOPWORDS.has(w)) continue;
    const c = canonicalizeToken(w);
    concepts.push(c);
    vec.set(c, (vec.get(c) ?? 0) + 1.0);
  }
  // Add concept bigrams with lower weight to capture paraphrased phrase meaning
  for (let i = 0; i < concepts.length - 1; i++) {
    const bg = `${concepts[i]}_${concepts[i + 1]}`;
    vec.set(bg, (vec.get(bg) ?? 0) + 0.5);
  }
  return vec;
}

function sparseCosine(a: Map<string, number>, b: Map<string, number>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [k, va] of a.entries()) {
    na += va * va;
    const vb = b.get(k);
    if (vb !== undefined) dot += va * vb;
  }
  for (const vb of b.values()) nb += vb * vb;
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Dense embedding helper using Gemini `gemini-embedding-001` with key strictly in `x-goog-api-key` header.
 */
export async function embedTextsWithGemini(
  texts: string[],
  options?: { maxTexts?: number; outputDimensionality?: number; timeoutMs?: number }
): Promise<{ vectors: number[][] | null; truncated: boolean }> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  const maxTexts = options?.maxTexts ?? 360;
  const outputDimensionality = options?.outputDimensionality ?? 768;
  const timeoutMs = options?.timeoutMs ?? 15000;

  if (!apiKey || texts.length === 0) {
    return { vectors: null, truncated: false };
  }
  if (texts.length > maxTexts) {
    return { vectors: null, truncated: true };
  }

  const CHUNK_SIZE = 90;
  const allVectors: number[][] = [];

  for (let i = 0; i < texts.length; i += CHUNK_SIZE) {
    const slice = texts.slice(i, i + CHUNK_SIZE);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents",
        {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            requests: slice.map((t) => ({
              model: "models/gemini-embedding-001",
              content: { parts: [{ text: t.slice(0, 1500) }] },
              taskType: "SEMANTIC_SIMILARITY",
              outputDimensionality,
            })),
          }),
        }
      );
      clearTimeout(timer);
      if (!res.ok) return { vectors: null, truncated: false };
      const data = (await res.json()) as { embeddings?: Array<{ values?: number[] }> };
      if (!Array.isArray(data?.embeddings) || data.embeddings.length !== slice.length) {
        return { vectors: null, truncated: false };
      }
      for (const emb of data.embeddings) {
        if (!Array.isArray(emb?.values) || emb.values.length === 0) {
          return { vectors: null, truncated: false };
        }
        allVectors.push(l2Normalize(emb.values));
      }
    } catch {
      clearTimeout(timer);
      return { vectors: null, truncated: false };
    }
  }

  return { vectors: allVectors, truncated: false };
}

export interface Layer3Options {
  semanticThreshold?: number;
  semanticFallbackThreshold?: number;
  minSentenceWords?: number;
  suppressCommonTechnicalPhrases?: boolean;
  excludedSpans?: TextSpan[];
  skipSpans?: Array<{ start: number; end: number }>;
  embedder?: (texts: string[]) => Promise<number[][] | null>;
}

export interface Layer3Result {
  matches: SourceMatch[];
  semanticMode: "dense_embedding" | "lexical_semantic_fallback" | "disabled";
  warnings: string[];
}

export async function runLayer3SemanticMatching(
  documentText: string,
  sources: SourceDocument[],
  options?: Layer3Options
): Promise<Layer3Result> {
  const denseThreshold = options?.semanticThreshold ?? 0.82;
  const fallbackThreshold = options?.semanticFallbackThreshold ?? 0.58;
  const minWords = Math.max(5, options?.minSentenceWords ?? 5);
  const suppressCommon = options?.suppressCommonTechnicalPhrases ?? true;
  const excludedSpans = options?.excludedSpans ?? [];
  const skipSpans = options?.skipSpans ?? [];
  const warnings: string[] = [];

  const cleanSources = sources.filter((s) => s.text && s.text.trim().length > 0);
  if (cleanSources.length === 0) {
    return { matches: [], semanticMode: "disabled", warnings };
  }

  const srcEntries: Array<{
    doc: SourceDocument;
    text: string;
    normTokens: string[];
  }> = [];

  for (const doc of cleanSources) {
    for (const s of segmentSentencesWithOffsets(doc.text)) {
      if (s.tokens.length < minWords) continue;
      srcEntries.push({
        doc,
        text: s.text,
        normTokens: s.tokens.map((t) => t.norm),
      });
    }
  }

  const docCandidates = segmentSentencesWithOffsets(documentText).filter((s) => {
    if (s.tokens.length < minWords) return false;
    if (isSpanExcluded(s.start, s.end, excludedSpans)) return false;
    if (skipSpans.some((sp) => s.start >= sp.start && s.end <= sp.end)) return false;
    if (suppressCommon && isCommonTechnicalPhrase(s.text)) return false;
    if (suppressCommon && commonPhraseCoverage(s.text) >= 0.72) return false;
    return true;
  });

  if (srcEntries.length === 0 || docCandidates.length === 0) {
    return { matches: [], semanticMode: "disabled", warnings };
  }

  const matches: SourceMatch[] = [];

  // Attempt dense embedding check when an embedder is explicitly provided
  if (options?.embedder) {
    const allTexts = [
      ...srcEntries.map((e) => e.text),
      ...docCandidates.map((c) => c.text),
    ];
    try {
      const rawVecs = await options.embedder(allTexts);
      if (Array.isArray(rawVecs) && rawVecs.length === allTexts.length) {
        const normVecs = rawVecs.map(l2Normalize);
        const srcVecs = normVecs.slice(0, srcEntries.length);
        const docVecs = normVecs.slice(srcEntries.length);

        for (let di = 0; di < docCandidates.length; di++) {
          const cand = docCandidates[di];
          const dv = docVecs[di];
          let bestIdx = -1;
          let bestSim = -1;
          for (let si = 0; si < srcVecs.length; si++) {
            const sim = cosineSimilarity(dv, srcVecs[si]);
            if (sim > bestSim) {
              bestSim = sim;
              bestIdx = si;
            }
          }
          if (bestIdx !== -1 && bestSim >= denseThreshold) {
            const src = srcEntries[bestIdx];
            matches.push({
              sourceId: src.doc.id,
              sourceTitle: src.doc.title,
              sourceAuthor: src.doc.author,
              sourceUrl: src.doc.url,
              doi: src.doc.doi,
              matchedText: src.text,
              originalText: cand.text,
              matchType: "semantic",
              similarityScore: Math.round(bestSim * 1000) / 1000,
              startOffset: cand.start,
              endOffset: cand.end,
              attributionStatus: "uncertain",
              explanation: `Dense semantic cosine similarity ${Math.round(bestSim * 100)}%. Semantic similarity alone is not proof of plagiarism; verify whether ideas are independent or need citation.`,
              layer: 3,
            });
          }
        }
        return { matches, semanticMode: "dense_embedding", warnings };
      }
    } catch {
      warnings.push("Dense embedding provider failed; fell back to deterministic concept-vector semantic comparison.");
    }
  }

  // Deterministic offline lexical-semantic concept cosine fallback
  const srcVectors = srcEntries.map((e) => buildConceptVector(e.normTokens));
  for (const cand of docCandidates) {
    const dv = buildConceptVector(cand.tokens.map((t) => t.norm));
    if (dv.size < 3) continue;
    let bestIdx = -1;
    let bestSim = -1;
    for (let si = 0; si < srcVectors.length; si++) {
      if (srcVectors[si].size < 3) continue;
      const sim = sparseCosine(dv, srcVectors[si]);
      if (sim > bestSim) {
        bestSim = sim;
        bestIdx = si;
      }
    }
    if (bestIdx !== -1 && bestSim >= fallbackThreshold) {
      const src = srcEntries[bestIdx];
      matches.push({
        sourceId: src.doc.id,
        sourceTitle: src.doc.title,
        sourceAuthor: src.doc.author,
        sourceUrl: src.doc.url,
        doi: src.doc.doi,
        matchedText: src.text,
        originalText: cand.text,
        matchType: "semantic",
        similarityScore: Math.round(bestSim * 1000) / 1000,
        startOffset: cand.start,
        endOffset: cand.end,
        attributionStatus: "uncertain",
        explanation: `Concept-vector semantic similarity ${Math.round(bestSim * 100)}% (offline fallback). Semantic similarity alone is not proof of plagiarism; review attribution context.`,
        layer: 3,
      });
    }
  }

  return { matches, semanticMode: "lexical_semantic_fallback", warnings };
}
