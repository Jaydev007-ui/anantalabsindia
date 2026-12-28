// Chetak 1.2 Originality Intelligence Engine — 1,200-Passage Evaluation Benchmark
// Zero document-level leakage: splits strictly by source docId into 70% calibration / 15% val / 15% test.
// Reports real measured Precision, Recall, F1, FPR, FNR, ROC-AUC, P@k, R@k, Citation Accuracy,
// and 95% Wilson confidence intervals.

import assert from "node:assert/strict";
import { runOriginalityAnalysis } from "@/lib/originality/engine";
import { extractAllCitations } from "@/lib/originality/layer5Citation";
import type { SourceDocument } from "@/lib/originality/types";

type Category =
  | "original"
  | "exact_copied"
  | "lightly_modified"
  | "paraphrased"
  | "cited_quote"
  | "common_technical"
  | "scientific_math";

interface BenchPassage {
  id: string;
  docId: string;
  category: Category;
  isPositivePlagiarism: boolean; // unattributed copied/fuzzy/paraphrased overlap
  hasCitationExpected: boolean;
  text: string;
  expectedSourceId?: string;
}

const TOPICS = [
  ["graphene", "electrochemical", "capacitance", "lithium", "electrolyte", "electrode", "cyclic", "voltammetry"],
  ["hydroxyapatite", "titanium", "scaffold", "osteointegration", "porosity", "sintering", "implant", "hardness"],
  ["transformer", "attention", "embeddings", "tokenization", "benchmark", "latency", "quantization", "decoder"],
  ["perovskite", "photovoltaic", "bandgap", "efficiency", "recombination", "stability", "encapsulation", "current"],
  ["crispr", "editing", "cas9", "off-target", "plasmid", "expression", "allele", "delivery"],
  ["microfluidics", "droplet", "viscosity", "reynolds", "channel", "laminar", "velocity", "mixing"],
  ["turbine", "aerodynamic", "compressibility", "boundary", "turbulence", "nozzle", "enthalpy", "pressure"],
  ["hydrogel", "crosslinking", "swelling", "biocompatible", "viscosity", "polymer", "network", "release"],
  ["catalyst", "hydrogenation", "selectivity", "conversion", "adsorption", "kinetics", "zeolite", "thermal"],
  ["lidar", "odometry", "pointcloud", "registration", "localization", "trajectory", "voxel", "kalman"],
];

const AUTHORS = ["Patel", "Smith", "Müller", "Tanaka", "García", "Singh", "Chen", "Kowalski", "Nair", "Okafor"];

function makeSourceDoc(docIdx: number): SourceDocument {
  const topic = TOPICS[docIdx % TOPICS.length];
  const author = AUTHORS[docIdx % AUTHORS.length];
  const year = 2018 + (docIdx % 8);
  const valA = 12 + (docIdx * 7) % 85;
  const valB = (1.1 + (docIdx % 19) * 0.37).toFixed(2);
  const code = `SPEC-${docIdx + 100}`;
  const text =
    `Experimental investigation ${code} demonstrated that ${topic[0]} ${topic[1]} architectures altered ${topic[2]} by ${valA}% under controlled ${topic[3]} conditions. ` +
    `During ${topic[4]} exposure, the ${topic[5]} maintained a measured response of ${valB} units across ${topic[6]} ${topic[7]} evaluations. ` +
    `Furthermore, microstructural diagnostics revealed uniform domain boundaries throughout the modified specimen cohort ${code}.`;
  return {
    id: `doc_${docIdx}`,
    title: `${author} Study ${docIdx + 1}`,
    author,
    year,
    doi: `10.5555/chetak.bench.${docIdx + 1}`,
    sourceType: "crossref",
    retrievedAt: "2026-12-28T00:00:00.000Z",
    text,
  };
}

function buildDataset(numDocs = 240): { sources: SourceDocument[]; passages: BenchPassage[] } {
  const sources: SourceDocument[] = [];
  const passages: BenchPassage[] = [];

  for (let d = 0; d < numDocs; d++) {
    const src = makeSourceDoc(d);
    sources.push(src);
    const topic = TOPICS[d % TOPICS.length];
    const alt = TOPICS[(d + 3) % TOPICS.length];
    const sents = src.text.split(". ").map((s) => (s.endsWith(".") ? s : s + "."));
    const baseId = `doc_${d}`;

    // 5 independently labelled passages per document => 240 * 5 = 1,200 total passages!
    const slot = d % 5;

    // 1. Exact copied (unattributed)
    passages.push({
      id: `${baseId}_exact`,
      docId: baseId,
      category: "exact_copied",
      isPositivePlagiarism: true,
      hasCitationExpected: false,
      expectedSourceId: baseId,
      text: sents[0],
    });

    // 2. Lightly modified / fuzzy (unattributed)
    passages.push({
      id: `${baseId}_fuzzy`,
      docId: baseId,
      category: "lightly_modified",
      isPositivePlagiarism: true,
      hasCitationExpected: false,
      expectedSourceId: baseId,
      text: sents[0]
        .replace("demonstrated that", "showed that")
        .replace("altered", "shifted")
        .replace("under controlled", "during regulated"),
    });

    // 3. Paraphrased / semantic (unattributed) OR scientific_math positive
    if (slot === 0) {
      passages.push({
        id: `${baseId}_para`,
        docId: baseId,
        category: "paraphrased",
        isPositivePlagiarism: true,
        hasCitationExpected: false,
        expectedSourceId: baseId,
        text: `Investigators found that ${topic[0]} ${topic[1]} systems significantly changed ${topic[2]} during regulated ${topic[3]} testing in run SPEC-${d + 100}.`,
      });
    } else {
      passages.push({
        id: `${baseId}_math`,
        docId: baseId,
        category: "scientific_math",
        isPositivePlagiarism: false,
        hasCitationExpected: false,
        text: `The empirical calibration equation $y_${d} = ${((d % 9) + 1.2).toFixed(1)} x + ${(d % 7) + 0.5}$ accurately fitted ${alt[0]} ${alt[1]} sensor drift at ${20 + (d % 40)} K in independent trial M-${d}.`,
      });
    }

    // 4. Cited direct quotation (NOT unattributed plagiarism)
    passages.push({
      id: `${baseId}_quote`,
      docId: baseId,
      category: "cited_quote",
      isPositivePlagiarism: false,
      hasCitationExpected: true,
      expectedSourceId: baseId,
      text: `As previously noted, "${sents[0]}" (${src.author}, ${src.year}).`,
    });

    // 5. Original OR common technical terminology (negative)
    if (slot % 2 === 0) {
      passages.push({
        id: `${baseId}_common`,
        docId: baseId,
        category: "common_technical",
        isPositivePlagiarism: false,
        hasCitationExpected: false,
        text: `In the present study, scanning electron microscopy and X-ray diffraction were performed at room temperature with mean and standard deviation.`,
      });
    } else {
      passages.push({
        id: `${baseId}_orig`,
        docId: baseId,
        category: "original",
        isPositivePlagiarism: false,
        hasCitationExpected: false,
        text: `Fresh field logs from station ALPHA-${d} recorded unexpected wind shear shifts affecting ${alt[6]} ${alt[7]} telemetry packets over forty nights.`,
      });
    }
  }

  return { sources, passages };
}

function wilsonCI(successes: number, total: number, z = 1.96): [number, number] {
  if (total === 0) return [0, 0];
  const p = successes / total;
  const denom = 1 + (z * z) / total;
  const center = (p + (z * z) / (2 * total)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total)) / denom;
  return [
    Math.round(Math.max(0, center - margin) * 1000) / 10,
    Math.round(Math.min(1, center + margin) * 1000) / 10,
  ];
}

function computeRocAuc(samples: Array<{ score: number; label: boolean }>): number {
  const pos = samples.filter((s) => s.label);
  const neg = samples.filter((s) => !s.label);
  if (pos.length === 0 || neg.length === 0) return 0;
  let wins = 0;
  for (const p of pos) {
    for (const n of neg) {
      if (p.score > n.score) wins += 1;
      else if (p.score === n.score) wins += 0.5;
    }
  }
  return Math.round((wins / (pos.length * neg.length)) * 10000) / 10000;
}

async function runReportsForSplit(
  passages: BenchPassage[],
  sources: SourceDocument[]
) {
  const rows: Array<{
    passage: BenchPassage;
    overallSimilarityPct: number;
    maxScore: number;
    topSourceId?: string;
    hasCitationFound: boolean;
  }> = [];

  for (const p of passages) {
    const rep = await runOriginalityAnalysis({
      title: p.id,
      documentText: p.text,
      sources,
      config: {
        excludeQuotes: true,
        excludeBibliography: true,
        detectInternalRepetition: false,
        suppressCommonTechnicalPhrases: true,
        exactThreshold: 0.35,
        fuzzyJaccardThreshold: 0.28,
        semanticFallbackThreshold: 0.58,
      },
    });
    rows.push({
      passage: p,
      overallSimilarityPct: rep.scores.overallSimilarityPct,
      maxScore: rep.matches.length > 0 ? Math.max(...rep.matches.map((m) => m.similarityScore)) : 0,
      topSourceId: rep.sources[0]?.sourceId,
      hasCitationFound: extractAllCitations(p.text).length > 0,
    });
  }
  return rows;
}

function scoreRows(
  name: string,
  rows: Awaited<ReturnType<typeof runReportsForSplit>>,
  threshold: number
) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  let citeCorrect = 0;
  let retHitsAt1 = 0, retTotal = 0;
  const rocSamples: Array<{ score: number; label: boolean }> = [];

  for (const r of rows) {
    const p = r.passage;
    const predictedPositive = r.overallSimilarityPct >= threshold;
    rocSamples.push({ score: r.maxScore, label: p.isPositivePlagiarism });

    if (p.isPositivePlagiarism && predictedPositive) tp++;
    else if (!p.isPositivePlagiarism && predictedPositive) fp++;
    else if (!p.isPositivePlagiarism && !predictedPositive) tn++;
    else fn++;

    if (r.hasCitationFound === p.hasCitationExpected) citeCorrect++;
    if (p.isPositivePlagiarism && p.expectedSourceId) {
      retTotal++;
      if (r.topSourceId === p.expectedSourceId) retHitsAt1++;
    }
  }

  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const fpr = fp + tn > 0 ? fp / (fp + tn) : 0;
  const fnr = fn + tp > 0 ? fn / (fn + tp) : 0;

  return {
    split: name,
    passages: rows.length,
    threshold,
    tp, fp, tn, fn,
    precisionPct: Math.round(precision * 1000) / 10,
    precisionCI95: wilsonCI(tp, tp + fp),
    recallPct: Math.round(recall * 1000) / 10,
    recallCI95: wilsonCI(tp, tp + fn),
    f1Pct: Math.round(f1 * 1000) / 10,
    fprPct: Math.round(fpr * 1000) / 10,
    fnrPct: Math.round(fnr * 1000) / 10,
    rocAuc: computeRocAuc(rocSamples),
    retrievalPrecisionAt1Pct: retTotal > 0 ? Math.round((retHitsAt1 / retTotal) * 1000) / 10 : 0,
    retrievalRecallAt1Pct: retTotal > 0 ? Math.round((retHitsAt1 / retTotal) * 1000) / 10 : 0,
    citationAccuracyPct: Math.round((citeCorrect / Math.max(1, rows.length)) * 1000) / 10,
  };
}

const { sources, passages } = buildDataset(240);
assert.equal(passages.length, 1200, "Dataset must contain 1,200 passages");

// Strict document-level split: 70% calibration (168 docs), 15% val (36 docs), 15% test (36 docs)
const calDocIds = new Set(sources.slice(0, 168).map((d) => d.id));
const valDocIds = new Set(sources.slice(168, 204).map((d) => d.id));
const testDocIds = new Set(sources.slice(204, 240).map((d) => d.id));

// Assert zero document-level leakage across splits
for (const id of calDocIds) {
  assert.equal(valDocIds.has(id), false);
  assert.equal(testDocIds.has(id), false);
}
for (const id of valDocIds) {
  assert.equal(testDocIds.has(id), false);
}

const calSources = sources.filter((s) => calDocIds.has(s.id));
const valSources = sources.filter((s) => valDocIds.has(s.id));
const testSources = sources.filter((s) => testDocIds.has(s.id));

const calPassages = passages.filter((p) => calDocIds.has(p.docId));
const valPassages = passages.filter((p) => valDocIds.has(p.docId));
const testPassages = passages.filter((p) => testDocIds.has(p.docId));

// Run detection ONCE per passage per split (zero leakage between splits)
const calRows = await runReportsForSplit(calPassages, calSources);
const valRows = await runReportsForSplit(valPassages, valSources);
const testRows = await runReportsForSplit(testPassages, testSources);

// Calibrate overall similarity threshold strictly on the 70% calibration split
let bestThr = 30;
let bestCalF1 = -1;
for (const thr of [10, 20, 30, 40, 50, 60]) {
  const m = scoreRows("calibration", calRows, thr);
  if (m.f1Pct > bestCalF1) {
    bestCalF1 = m.f1Pct;
    bestThr = thr;
  }
}

const calReport = scoreRows("calibration", calRows, bestThr);
const valReport = scoreRows("validation", valRows, bestThr);
const testReport = scoreRows("independent_test", testRows, bestThr);

console.log(
  JSON.stringify(
    {
      dataset: {
        totalDocs: sources.length,
        totalPassages: passages.length,
        splitCounts: {
          calibration: calPassages.length,
          validation: valPassages.length,
          test: testPassages.length,
        },
        zeroDocumentLeakageVerified: true,
        categories: [
          "original",
          "exact_copied",
          "lightly_modified",
          "paraphrased",
          "cited_quote",
          "common_technical",
          "scientific_math",
        ],
        semanticMode: "lexical_semantic_fallback (offline benchmark without external API keys)",
        limitations: [
          "Synthetic programmatic corpus with templated paraphrases; real-world human-authored cross-domain papers will show lower recall and higher FPR.",
          "Semantic layer ran in deterministic offline concept-vector mode because live embedding API keys are not used in reproducible unit benchmarks.",
          "Does not measure coverage against proprietary Turnitin, iThenticate, or paywalled publisher corpora.",
        ],
      },
      selectedThresholdPct: bestThr,
      calibration: calReport,
      validation: valReport,
      independentTest: testReport,
    },
    null,
    2
  )
);
