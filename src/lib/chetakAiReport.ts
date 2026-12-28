// Chetak 1.2 — Pure-TS Deterministic AI Content % & Plagiarism Verification Analyzer
// Runs identically in Browser and Server (zero Node built-ins).

import {
  PlagiarismAuditReport,
  PlagiarismCheckReport,
  PlagiarismMatchType,
  detectAiStyleIssues,
  extractWordNgrams,
  findCopiedSentences,
  parseDocumentBlocks,
  splitSentences,
} from "./chetakPlagiarismEngine";

export interface SentenceAiItem {
  index: number;
  text: string;
  label: "human" | "mixed" | "likely_ai";
  aiScore: number;
  signals: string[];
}

export interface PlagiarismPassageMatch {
  sentence: string;
  source: string;
  score: number;
  type?: PlagiarismMatchType;
}

export interface ChetakVerificationReport {
  reportId: string;
  title: string;
  mode: "standalone_check" | "post_cleaning_audit";
  generatedAt: string;
  aiContentPct: number;
  humanContentPct: number;
  aiVerdict: "Likely Human-Written" | "Mixed Human & AI Signals" | "High AI-Like Patterns";
  detectedAiSignals: string[];
  plagiarismSimilarityPct: number;
  originalityPct: number;
  plagiarismScope: string;
  meaningCheckEnabled?: boolean;
  copiedMatchesCount?: number;
  rewordedMatchesCount?: number;
  maxConsecutiveMatch: number;
  matchedPassages: PlagiarismPassageMatch[];
  sentenceBreakdown: SentenceAiItem[];
  documentStats: {
    totalWords: number;
    totalSentences: number;
    proseBlocks: number;
    tablesCount: number;
    figuresCount: number;
    equationsCount: number;
    referencesCount: number;
    avgSentenceWords: number;
    burstinessCv: number;
    commaListRatioPct: number;
  };
  postCleanSummary?: {
    rewrittenBlocks: number;
    totalProseBlocks: number;
    coveragePct: number;
    fallbackOriginalBlocks: number;
    allIntegrityChecksPassed: boolean;
  };
  forensicSummary: string;
}

function generateReportId(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, "0");
  return `CHK-${y}${m}${d}-${rand}`;
}

function countWords(text: string): number {
  const cleaned = (text || "").replace(/⟦[TX]\d+⟧/g, " ").trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

function round1(val: number): number {
  return Math.round(Math.max(0, Math.min(100, val)) * 10) / 10;
}

function verdictFromAiPct(pct: number): ChetakVerificationReport["aiVerdict"] {
  if (pct >= 55) return "High AI-Like Patterns";
  if (pct >= 28) return "Mixed Human & AI Signals";
  return "Likely Human-Written";
}

const AI_SENTENCE_PATTERNS: Array<{ label: string; weight: number; re: RegExp }> = [
  { label: "em dash", weight: 28, re: /\u2014/ },
  { label: "AI buzzword", weight: 32, re: /\b(?:delv(?:e|es|ed|ing)|robust(?:ly|ness)?|pivotal|transformative|cutting[- ]edge|showcas(?:e|es|ed|ing)|underscor(?:e|es|ed|ing)|tapestry|multifaceted|realm\s+of|ever[- ]changing\s+landscape|seamless(?:ly)?|holistic\s+approach|game[- ]chang(?:er|ing)|testament\s+to)\b/i },
  { label: "filler opener", weight: 30, re: /(?:^|\s)(?:moreover|furthermore|additionally|consequently|in\s+summary|in\s+conclusion),/i },
  { label: "formulaic contrast", weight: 32, re: /\bnot\s+only\b[\s\S]{1,120}\bbut\s+also\b/i },
  { label: "robotic template", weight: 34, re: /\b(?:address(?:es|ing)?\s+these\s+needs|meet\s+competing\s+demands\s+such\s+as|a\s+(?:useful|practical|clear)\s+roadmap\s+(?:includes|calls\s+for)|should\s+be\s+studied\s+together|plays?\s+a\s+(?:key|crucial|vital|central)\s+role|it\s+is\s+(?:worth|important\s+to)\s+not(?:e|ing))\b/i },
  { label: "stacked list phrasing", weight: 26, re: /\b(?:can\s+help\s+[a-z]+(?:\s+[a-z]+)?,\s+[a-z]+(?:\s+[a-z]+)?,\s+(?:and\s+)?[a-z]+|offer(?:s)?\s+different\s+[^.]+,\s+[^.]+,\s+and\s+)\b/i },
];

const INLINE_COMMA_LIST_RE = /,[^,\n]+,\s*(?:and|or)\s+/i;
const PERSONAL_VOICE_RE = /\b(?:i|we|our|my|us|in\s+practice|the\s+catch\s+is|put\s+plainly|still,|yet\b|even\s+so|honestly|actually)\b/i;

function computeBurstinessCv(wordCounts: number[]): { mean: number; cv: number } {
  if (wordCounts.length === 0) return { mean: 0, cv: 0 };
  const mean = wordCounts.reduce((a, b) => a + b, 0) / wordCounts.length;
  if (wordCounts.length < 2 || mean === 0) return { mean, cv: 0 };
  const variance = wordCounts.reduce((sum, n) => sum + (n - mean) ** 2, 0) / wordCounts.length;
  return { mean, cv: Math.sqrt(variance) / mean };
}

function findInternalRepetitions(sentences: string[]): {
  matches: PlagiarismPassageMatch[];
  matchedWords: number;
  maxConsecutive: number;
} {
  const matches: PlagiarismPassageMatch[] = [];
  const seenGramToIdx = new Map<string, number>();
  const matchedSentenceIndices = new Set<number>();
  let maxConsecutive = 0;

  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i];
    const w = countWords(s);
    if (w < 6) continue;
    const grams5 = extractWordNgrams(s, 5);
    let hits = 0;
    for (const g of grams5) {
      const prevIdx = seenGramToIdx.get(g);
      if (prevIdx !== undefined && prevIdx !== i) {
        hits += 1;
        if (5 > maxConsecutive) maxConsecutive = 5;
      } else if (prevIdx === undefined) {
        seenGramToIdx.set(g, i);
      }
    }
    if (grams5.size > 0 && hits > 0) {
      const ratio = hits / grams5.size;
      if (ratio >= 0.2) {
        matchedSentenceIndices.add(i);
        matches.push({
          sentence: s,
          source: "Internal Repetition",
          score: Math.round(ratio * 100) / 100,
        });
      }
    }
  }

  let matchedWords = 0;
  for (const idx of matchedSentenceIndices) {
    matchedWords += countWords(sentences[idx]);
  }
  return { matches: matches.slice(0, 25), matchedWords, maxConsecutive };
}

function estimateMaxConsecutiveMatch(sentence: string, sourceText: string): number {
  const a = sentence.toLowerCase().replace(/[^a-z0-9\s]+/g, " ").split(/\s+/).filter(Boolean);
  const b = sourceText.toLowerCase().replace(/[^a-z0-9\s]+/g, " ").split(/\s+/).filter(Boolean);
  if (a.length === 0 || b.length === 0) return 0;
  const pos = new Map<string, number[]>();
  for (let i = 0; i < b.length; i++) {
    const arr = pos.get(b[i]);
    if (arr) arr.push(i);
    else pos.set(b[i], [i]);
  }
  let best = 0;
  for (let j = 0; j < a.length; j++) {
    const starts = pos.get(a[j]);
    if (!starts) continue;
    for (const i of starts) {
      let len = 0;
      while (i + len < b.length && j + len < a.length && b[i + len] === a[j + len]) len++;
      if (len > best) best = len;
    }
  }
  return best;
}

export interface AnalyzeDocumentParams {
  title?: string;
  content: string;
  mode?: "standalone_check" | "post_cleaning_audit";
  referenceSources?: Record<string, string>;
  plagiarismReport?: PlagiarismAuditReport | null;
  tableCountOverride?: number;
  imageCountOverride?: number;
  equationCountOverride?: number;
}

/**
 * Computes separate AI Content % and Plagiarism Similarity % reports deterministically.
 */
export function analyzeDocumentAiAndPlagiarism(
  params: AnalyzeDocumentParams
): ChetakVerificationReport {
  const now = new Date();
  const title = (params.title || "Manuscript").trim() || "Manuscript";
  const parsed = parseDocumentBlocks(params.content || "");
  const proseBlocks = parsed.blocks.filter(
    (b): b is { kind: "prose"; id: string; raw: string } => b.kind === "prose"
  );
  const proseText = proseBlocks.map((b) => b.raw).join("\n\n");
  const allSentences = proseBlocks.flatMap((b) => splitSentences(b.raw));
  const sentenceWordCounts = allSentences.map((s) => countWords(s));
  const totalWords = proseBlocks.reduce((sum, b) => sum + countWords(b.raw), 0);
  const { mean: avgSentenceWords, cv: burstinessCv } = computeBurstinessCv(sentenceWordCounts);

  const commaListSentences = allSentences.filter((s) => INLINE_COMMA_LIST_RE.test(s)).length;
  const commaListRatioPct =
    allSentences.length > 0 ? round1((commaListSentences / allSentences.length) * 100) : 0;

  // Paragraph-level AI pattern checks
  const globalAiSignals = new Set<string>();
  const flatParagraphTexts = new Set<string>();
  const echoingParagraphTexts = new Set<string>();

  for (const block of proseBlocks) {
    const issues = detectAiStyleIssues(block.raw);
    for (const iss of issues) {
      globalAiSignals.add(iss);
      if (iss.includes("uniform sentence rhythm")) {
        for (const s of splitSentences(block.raw)) flatParagraphTexts.add(s);
      }
      if (iss.includes("repetitive keyword echoing")) {
        for (const s of splitSentences(block.raw)) echoingParagraphTexts.add(s);
      }
    }
  }

  if (allSentences.length >= 4 && burstinessCv < 0.30) {
    globalAiSignals.add("uniform sentence rhythm (mix short 5-10 word sentences with 22-34 word explanations)");
  }
  if (allSentences.length >= 3 && commaListRatioPct >= 35) {
    globalAiSignals.add("excessive inline comma lists (break A, B, C, and D lists into separate clauses)");
  }

  // Sentence-by-sentence AI likelihood scoring
  const sentenceBreakdown: SentenceAiItem[] = [];
  let weightedAiSum = 0;
  let totalWeight = 0;

  for (let i = 0; i < allSentences.length; i++) {
    const s = allSentences[i];
    const wc = sentenceWordCounts[i];
    const signals: string[] = [];
    let score = 14; // modest baseline

    for (const pat of AI_SENTENCE_PATTERNS) {
      if (pat.re.test(s)) {
        score += pat.weight;
        signals.push(pat.label);
        globalAiSignals.add(pat.label);
      }
    }

    if (INLINE_COMMA_LIST_RE.test(s)) {
      score += 22;
      signals.push("inline comma list");
    }

    if (wc >= 11 && wc <= 24 && (flatParagraphTexts.has(s) || (allSentences.length >= 4 && burstinessCv < 0.30))) {
      score += 16;
      signals.push("uniform sentence length");
    }

    if (echoingParagraphTexts.has(s)) {
      score += 12;
      signals.push("keyword repetition");
    }

    // Human authenticity credits
    if (wc > 0 && wc <= 9) {
      score -= 10;
    } else if (wc >= 26) {
      score -= 6;
    }
    if (/\d/.test(s) && signals.length === 0) {
      score -= 8;
    }
    if (PERSONAL_VOICE_RE.test(s) && !signals.includes("AI buzzword") && !signals.includes("robotic template")) {
      score -= 10;
    }

    const clamped = Math.max(4, Math.min(96, Math.round(score)));
    const label: SentenceAiItem["label"] =
      clamped >= 60 ? "likely_ai" : clamped >= 30 ? "mixed" : "human";

    const w = Math.max(1, wc);
    weightedAiSum += clamped * w;
    totalWeight += w;

    if (sentenceBreakdown.length < 120) {
      sentenceBreakdown.push({
        index: i + 1,
        text: s,
        label,
        aiScore: clamped,
        signals: Array.from(new Set(signals)),
      });
    }
  }

  let aiContentPct = totalWeight > 0 ? weightedAiSum / totalWeight : 0;
  if (allSentences.length >= 3 && commaListRatioPct >= 50) aiContentPct += 10;
  else if (allSentences.length >= 3 && commaListRatioPct >= 35) aiContentPct += 6;
  if (allSentences.length >= 4 && burstinessCv < 0.25) aiContentPct += 6;
  aiContentPct = round1(aiContentPct);
  const humanContentPct = round1(100 - aiContentPct);
  const aiVerdict = verdictFromAiPct(aiContentPct);

  // Separate Plagiarism Similarity % calculation
  const refEntries = Object.entries(params.referenceSources || {}).filter(
    ([k, v]) => k.trim().length > 0 && typeof v === "string" && v.trim().length > 0
  );
  const hasRefSources = refEntries.length > 0;
  const mode: ChetakVerificationReport["mode"] =
    params.mode || (params.plagiarismReport ? "post_cleaning_audit" : "standalone_check");

  let plagiarismSimilarityPct = 0;
  let maxConsecutiveMatch = 0;
  let matchedPassages: PlagiarismPassageMatch[] = [];
  let plagiarismScope = "";
  let postCleanSummary: ChetakVerificationReport["postCleanSummary"];

  if (params.plagiarismReport) {
    plagiarismSimilarityPct = round1(params.plagiarismReport.scannerSimilarityPct);
    maxConsecutiveMatch = params.plagiarismReport.maxConsecutiveMatch;
    plagiarismScope =
      "Post-cleaning similarity measured against original uploaded prose (external web repositories not queried).";
    postCleanSummary = {
      rewrittenBlocks: params.plagiarismReport.rewrittenBlocks,
      totalProseBlocks: params.plagiarismReport.totalProseBlocks,
      coveragePct: params.plagiarismReport.coveragePct,
      fallbackOriginalBlocks: params.plagiarismReport.fallbackOriginalBlocks,
      allIntegrityChecksPassed: params.plagiarismReport.allIntegrityChecksPassed,
    };
  } else if (hasRefSources) {
    const cleanSources: Record<string, string> = Object.fromEntries(refEntries);
    const copied = findCopiedSentences(proseText, cleanSources, 5, 0.4);
    matchedPassages = copied.slice(0, 30).map((m) => ({ ...m, type: "copied" as const }));
    const matchedWords = copied.reduce((sum, m) => sum + countWords(m.sentence), 0);
    plagiarismSimilarityPct = totalWords > 0 ? round1((matchedWords / totalWords) * 100) : 0;
    for (const m of copied) {
      const mc = estimateMaxConsecutiveMatch(m.sentence, cleanSources[m.source] || "");
      if (mc > maxConsecutiveMatch) maxConsecutiveMatch = mc;
    }
    plagiarismScope = `Exact 5-gram check against ${refEntries.length} supplied reference source(s). External web databases were not queried.`;
  } else {
    const internal = findInternalRepetitions(allSentences);
    matchedPassages = internal.matches.map((m) => ({ ...m, type: "copied" as const }));
    maxConsecutiveMatch = internal.maxConsecutive;
    plagiarismSimilarityPct = totalWords > 0 ? round1((internal.matchedWords / totalWords) * 100) : 0;
    plagiarismScope =
      "Internal duplication & phrasing similarity check (add Reference Sources in Canvas to compare against external papers).";
  }

  const originalityPct = round1(100 - plagiarismSimilarityPct);
  const detectedAiSignals = Array.from(globalAiSignals).slice(0, 12);

  const tablesCount = Math.max(parsed.stats.tables, params.tableCountOverride ?? 0);
  const figuresCount = Math.max(
    parsed.stats.diagrams + parsed.stats.images,
    params.imageCountOverride ?? 0
  );
  const equationsCount = Math.max(parsed.stats.equations, params.equationCountOverride ?? 0);
  const referencesCount = parsed.stats.references;

  const forensicSummary =
    aiContentPct >= 55
      ? `Strong AI-like writing signals detected (${aiContentPct}% estimated AI). Main drivers include ${
          detectedAiSignals.slice(0, 3).join(", ") || "uniform phrasing and structure"
        }. Plagiarism similarity is reported separately at ${plagiarismSimilarityPct}%.`
      : aiContentPct >= 28
      ? `Mixed writing signals detected (${aiContentPct}% AI, ${humanContentPct}% human). Some sentences show flat rhythm or list patterns. Plagiarism similarity is ${plagiarismSimilarityPct}%.`
      : `Writing reads largely natural and human (${humanContentPct}% human, ${aiContentPct}% AI). Plagiarism similarity is ${plagiarismSimilarityPct}%.`;

  return {
    reportId: generateReportId(now),
    title,
    mode,
    generatedAt: now.toISOString(),
    aiContentPct,
    humanContentPct,
    aiVerdict,
    detectedAiSignals,
    plagiarismSimilarityPct,
    originalityPct,
    plagiarismScope,
    meaningCheckEnabled: false,
    copiedMatchesCount: matchedPassages.length,
    rewordedMatchesCount: 0,
    maxConsecutiveMatch,
    matchedPassages,
    sentenceBreakdown,
    documentStats: {
      totalWords,
      totalSentences: allSentences.length,
      proseBlocks: proseBlocks.length,
      tablesCount,
      figuresCount,
      equationsCount,
      referencesCount,
      avgSentenceWords: Math.round(avgSentenceWords * 10) / 10,
      burstinessCv: Math.round(burstinessCv * 100) / 100,
      commaListRatioPct,
    },
    postCleanSummary,
    forensicSummary,
  };
}

/**
 * Blends a forensic LLM AI % estimate (50/50) with the deterministic report.
 */
function normalizeSignalKey(raw: string): string {
  const s = raw.toLowerCase().trim();
  if (s.includes("comma list")) return "comma_list";
  if (s.includes("uniform sentence") || s.includes("sentence rhythm") || s.includes("repetitive sentence")) {
    return "uniform_rhythm";
  }
  if (s.includes("citation-heavy") || s.includes("citation heavy")) {
    return "ignore_citation_tone";
  }
  if (s.includes("personal voice")) return "lack_personal_voice";
  if (s.includes("robotic")) return "robotic_template";
  return s.replace(/\s+/g, " ");
}

export function blendLlmAiAssessment(
  base: ChetakVerificationReport,
  llm: { aiPct: number; signals?: string[]; summary?: string }
): ChetakVerificationReport {
  const safeLlmPct = Math.max(0, Math.min(100, Number(llm.aiPct)));
  if (!Number.isFinite(safeLlmPct)) return base;

  const blendedAi = round1(base.aiContentPct * 0.5 + safeLlmPct * 0.5);
  const blendedHuman = round1(100 - blendedAi);
  const seenKeys = new Set<string>();
  const mergedSignals: string[] = [];
  const rawList = [
    ...base.detectedAiSignals,
    ...(Array.isArray(llm.signals)
      ? llm.signals.map((s) => String(s || "").trim()).filter(Boolean)
      : []),
  ];
  for (const sig of rawList) {
    const key = normalizeSignalKey(sig);
    // Do not penalize legitimate citation density in academic/review papers
    if (key === "ignore_citation_tone") continue;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    mergedSignals.push(sig);
    if (mergedSignals.length >= 10) break;
  }
  const cleanSummary =
    typeof llm.summary === "string" && llm.summary.trim().length > 0
      ? llm.summary.replace(/\u2014/g, ", ").trim()
      : base.forensicSummary;

  return {
    ...base,
    aiContentPct: blendedAi,
    humanContentPct: blendedHuman,
    aiVerdict: verdictFromAiPct(blendedAi),
    detectedAiSignals: mergedSignals,
    forensicSummary: cleanSummary,
  };
}

/**
 * Applies a `PlagiarismChecker` result (exact 5-gram copied + semantic reworded matches)
 * onto a `ChetakVerificationReport` without altering the separate AI Content % score.
 */
export function applyPlagiarismCheckResult(
  base: ChetakVerificationReport,
  check: PlagiarismCheckReport,
  scopeLabel: string,
  sources?: Record<string, string>
): ChetakVerificationReport {
  const plagiarismSimilarityPct = round1(check.matched_percent);
  const originalityPct = round1(100 - plagiarismSimilarityPct);
  const copiedMatchesCount = check.matches.filter((m) => m.type === "copied").length;
  const rewordedMatchesCount = check.matches.filter((m) => m.type === "reworded").length;

  let maxConsecutiveMatch = base.maxConsecutiveMatch;
  if (sources && check.matches.length > 0) {
    maxConsecutiveMatch = 0;
    for (const m of check.matches) {
      if (m.type !== "copied") continue;
      const mc = estimateMaxConsecutiveMatch(m.sentence, sources[m.source] || "");
      if (mc > maxConsecutiveMatch) maxConsecutiveMatch = mc;
    }
  } else if (check.matches.length === 0) {
    maxConsecutiveMatch = 0;
  }

  return {
    ...base,
    plagiarismSimilarityPct,
    originalityPct,
    plagiarismScope: scopeLabel,
    meaningCheckEnabled: check.meaning_check,
    copiedMatchesCount,
    rewordedMatchesCount,
    maxConsecutiveMatch,
    matchedPassages: check.matches.slice(0, 40).map((m) => ({
      sentence: m.sentence,
      source: m.source,
      score: m.score,
      type: m.type,
    })),
    forensicSummary:
      base.aiContentPct >= 55
        ? `Strong AI-like writing signals detected (${base.aiContentPct}% estimated AI). Plagiarism similarity is reported separately at ${plagiarismSimilarityPct}% (${copiedMatchesCount} copied, ${rewordedMatchesCount} reworded).`
        : base.aiContentPct >= 28
        ? `Mixed writing signals detected (${base.aiContentPct}% AI, ${base.humanContentPct}% human). Plagiarism similarity is ${plagiarismSimilarityPct}% (${copiedMatchesCount} copied, ${rewordedMatchesCount} reworded).`
        : `Writing reads largely natural and human (${base.humanContentPct}% human, ${base.aiContentPct}% AI). Plagiarism similarity is ${plagiarismSimilarityPct}% (${copiedMatchesCount} copied, ${rewordedMatchesCount} reworded).`,
  };
}
