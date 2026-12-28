// Chetak 1.2 — Enterprise Originality & Plagiarism Intelligence Engine Types
// Shared pure TypeScript types (browser & server safe, zero Node built-ins).

export type MatchType = "exact" | "fuzzy" | "semantic";
export type AttributionStatus = "attributed" | "missing" | "uncertain";

export interface SourceMatch {
  sourceId: string;
  sourceTitle: string;
  sourceAuthor?: string;
  sourceUrl?: string;
  doi?: string;
  matchedText: string;
  originalText: string;
  matchType: MatchType;
  similarityScore: number; // 0..1
  startOffset: number;
  endOffset: number;
  attributionStatus: AttributionStatus;
  explanation?: string;
  layer?: 1 | 2 | 3 | 4 | 5;
}

export interface SourceMetadata {
  id: string;
  title: string;
  author?: string;
  year?: number;
  doi?: string;
  url?: string;
  sourceType?: "user_text" | "pdf" | "docx" | "crossref" | "openalex" | "arxiv" | "web_url" | "internal";
  retrievedAt: string;
}

export interface SourceDocument extends SourceMetadata {
  text: string;
}

export interface TextSpan {
  start: number;
  end: number;
  reason?: "bibliography" | "quote";
}

export interface ExclusionSummary {
  totalChars: number;
  eligibleChars: number;
  bibliographyExcludedChars: number;
  quotesExcludedChars: number;
  excludedSpans: TextSpan[];
  excludeBibliography: boolean;
  excludeQuotes: boolean;
}

export interface CitationItem {
  raw: string;
  kind: "numeric" | "author_year" | "narrative";
  startOffset: number;
  endOffset: number;
  normalizedKey: string;
  numbers?: number[];
  author?: string;
  year?: string;
}

export interface CitationIssue {
  type:
    | "missing_citation"
    | "unattributed_quote"
    | "incomplete_reference"
    | "unused_reference"
    | "style_inconsistency"
    | "repeated_unattributed";
  severity: "high" | "medium" | "low";
  message: string;
  startOffset?: number;
  endOffset?: number;
  excerpt?: string;
}

export interface CitationAnalysisReport {
  citationsFound: CitationItem[];
  referencesDetected: number;
  dominantStyle: "numeric" | "author_year" | "mixed" | "none";
  missingCitationCount: number;
  unattributedQuoteCount: number;
  incompleteReferenceCount: number;
  styleInconsistencyCount: number;
  issues: CitationIssue[];
  citationCoveragePct: number;
  sourceAttributionCoveragePct: number;
}

export interface FactualIntegrityIssue {
  type:
    | "number_changed"
    | "unit_changed"
    | "formula_changed"
    | "equation_missing"
    | "citation_missing"
    | "relationship_inversion"
    | "token_missing"
    | "negation_flip";
  severity: "critical" | "high" | "medium";
  message: string;
  original?: string;
  rewritten?: string;
}

export interface FactualIntegrityReport {
  preserved: boolean;
  needsHumanReview: boolean;
  numbersPreservedPct: number;
  missingNumbers: string[];
  addedNumbers: string[];
  missingUnits: string[];
  missingFormulas: string[];
  missingEquations: string[];
  missingCitations: string[];
  missingTokens: string[];
  relationshipInversions: string[];
  issues: FactualIntegrityIssue[];
}

export interface OriginalityScores {
  exactMatchPct: number;
  fuzzyMatchPct: number;
  semanticSimilarityPct: number;
  citationCoveragePct: number;
  sourceAttributionCoveragePct: number;
  overallSimilarityPct: number;
  disclaimer: string;
}

export interface DetectionConfig {
  exactNgramSize?: number; // default 4
  exactThreshold?: number; // default 0.35
  fuzzyWordShingleSize?: number; // default 3
  fuzzyJaccardThreshold?: number; // default 0.28
  fuzzyLevenshteinThreshold?: number; // default 0.55
  semanticThreshold?: number; // default 0.82 (dense) or 0.58 (offline fallback)
  semanticFallbackThreshold?: number; // default 0.58
  excludeBibliography?: boolean; // default true
  excludeQuotes?: boolean; // default true
  detectInternalRepetition?: boolean; // default true
  suppressCommonTechnicalPhrases?: boolean; // default true
  minSentenceWords?: number; // default 5
  embedder?: (texts: string[]) => Promise<number[][] | null>;
}

export interface OriginalitySourceSummary {
  sourceId: string;
  sourceTitle: string;
  sourceAuthor?: string;
  year?: number;
  doi?: string;
  sourceUrl?: string;
  sourceType?: SourceMetadata["sourceType"];
  retrievedAt: string;
  matchCount: number;
  exactCount: number;
  fuzzyCount: number;
  semanticCount: number;
  maxSimilarity: number;
  matchedChars: number;
}

export interface OriginalityReport {
  reportId: string;
  generatedAt: string;
  title: string;
  scores: OriginalityScores;
  exclusions: ExclusionSummary;
  matches: SourceMatch[];
  sources: OriginalitySourceSummary[];
  citationAnalysis: CitationAnalysisReport;
  factualIntegrity?: FactualIntegrityReport;
  semanticMode: "dense_embedding" | "lexical_semantic_fallback" | "disabled";
  layersExecuted: Array<1 | 2 | 3 | 4 | 5>;
  warnings: string[];
  documentLengthChars: number;
  documentWordCount: number;
}
