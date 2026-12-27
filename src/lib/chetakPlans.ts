// Chetak Plans & Rolling Credit Window Definitions

export type ChetakPlanId = "free" | "pro" | "ultra";

export interface ChetakPlanConfig {
  id: ChetakPlanId;
  name: string;
  tagline: string;
  priceInr: number;
  amountPaise: number;
  credits: number;
  windowMinutes: number;
  renewLabel: string;
  allowsChetak12: boolean;
  badge?: string;
  features: string[];
}

export const CHETAK_PLANS: Record<ChetakPlanId, ChetakPlanConfig> = {
  free: {
    id: "free",
    name: "Free",
    tagline: "Essential scientific AI upon login",
    priceInr: 0,
    amountPaise: 0,
    credits: 20,
    windowMinutes: 24 * 60, // 1 day
    renewLabel: "Renews every 24 hrs",
    allowsChetak12: false,
    features: [
      "20 credits per day (renews every 24 hours upon login)",
      "Unlimited free Chetak GO upon login (0 credits used)",
      "Access to Chetak 1.1 (General GPT, Research AI, Find Journal)",
      "Full Springer-format Manuscript Canvas & .docx / PDF / .tex exports",
      "Built-in Academic Humanizer & SymPy equation verification",
    ],
  },
  pro: {
    id: "pro",
    name: "Pro",
    tagline: "For active researchers & authors",
    priceInr: 149,
    amountPaise: 14900,
    credits: 100,
    windowMinutes: 3 * 60, // 3 hours
    renewLabel: "Renews every 3 hrs",
    allowsChetak12: true,
    badge: "Most Popular",
    features: [
      "100 credits renewing every 3 hours",
      "Unlimited free Chetak GO (0 credits used) + Chetak 1.1 & Chetak 1.2 (7B Hybrid • Low / Med / High)",
      "Publication-grade Scientific Diagrams & Graphs (PNG + SVG + DOCX)",
      "Canvas Plagiarism Remover for Word & PDF (100% preserves diagrams & tables)",
      "Watermark-free Word (.docx), PDF & LaTeX exports",
    ],
  },
  ultra: {
    id: "ultra",
    name: "Ultra",
    tagline: "Maximum throughput for deep research teams",
    priceInr: 199,
    amountPaise: 19900,
    credits: 220,
    windowMinutes: 90, // 1.5 hours
    renewLabel: "Renews every 1.5 hrs",
    allowsChetak12: true,
    badge: "Best Value",
    features: [
      "220 credits renewing every 1.5 hours",
      "Unlimited free Chetak GO (0 credits used) + Chetak 1.1 & Chetak 1.2 (7B Hybrid • Low / Med / High)",
      "Priority Chetak 1.2 High reasoning + Scientific Diagrams & Graphs",
      "Canvas Plagiarism Remover for Word & PDF (100% preserves diagrams & tables)",
      "Watermark-free Word (.docx), PDF, LaTeX & multi-format exports",
    ],
  },
};

export const CHETAK_PLAN_LIST: ChetakPlanConfig[] = [
  CHETAK_PLANS.free,
  CHETAK_PLANS.pro,
  CHETAK_PLANS.ultra,
];

export function normalizePlanId(raw: unknown): ChetakPlanId {
  if (raw === "pro" || raw === "ultra") return raw;
  return "free";
}

export function getEffectivePlanId(
  plan: ChetakPlanId | string | null | undefined,
  planExpiresAt?: string | null
): ChetakPlanId {
  const normalized = normalizePlanId(plan);
  if (normalized === "free") return "free";
  if (planExpiresAt) {
    const expMs = Date.parse(planExpiresAt);
    if (!Number.isNaN(expMs) && expMs < Date.now()) {
      return "free";
    }
  }
  return normalized;
}

export function getPlanConfig(plan: ChetakPlanId | string | null | undefined, planExpiresAt?: string | null): ChetakPlanConfig {
  return CHETAK_PLANS[getEffectivePlanId(plan, planExpiresAt)];
}

/**
 * Returns a deterministic rolling time-window bucket key for a given window size in minutes.
 * - Free (1440 min / 24h): resets every 24h UTC
 * - Pro (180 min / 3h): resets every 3 hours
 * - Ultra (90 min / 1.5h): resets every 1.5 hours
 */
export function getUsageWindowKey(windowMinutes: number, nowMs = Date.now()): string {
  const safeMin = Math.max(1, Math.round(windowMinutes));
  const windowMs = safeMin * 60 * 1000;
  const bucket = Math.floor(nowMs / windowMs);
  return `w${safeMin}:${bucket}`;
}

export function getNextWindowResetIso(windowMinutes: number, nowMs = Date.now()): string {
  const safeMin = Math.max(1, Math.round(windowMinutes));
  const windowMs = safeMin * 60 * 1000;
  const nextBucketMs = (Math.floor(nowMs / windowMs) + 1) * windowMs;
  return new Date(nextBucketMs).toISOString();
}

/**
 * Shared client- & server-safe detector for requests asking Chetak to author
 * a research paper, research report, scientific manuscript, or thesis.
 */
export function isResearchPaperOrReportRequest(prompt: string): boolean {
  const text = String(prompt || "").trim();
  if (!text) return false;

  // Exclude journal/conference discovery queries
  if (/\b(find|recommend|suggest|list|match)\b.*\bjournals?\b|\bjournals?\s+(for|related|on|about|in)\b/i.test(text)) {
    return false;
  }

  // Exclude pure reading/summarizing/analysis of an already-uploaded paper/report
  if (
    /^\s*(?:summarize|summarise|explain|analyze|analyse|review|check|proofread|translate|extract|list\s+references)\s+(?:this|the|my|attached|uploaded)\s+(?:paper|report|document|pdf|article)\b/i.test(
      text
    )
  ) {
    return false;
  }

  // Exclude non-research operational reports
  if (
    /\b(bug|error|crash|weather|credit|police|medical\s+test|blood\s+test|bank|expense|tax|sales|stock)\s+report\b/i.test(
      text
    )
  ) {
    return false;
  }

  const creationVerb =
    /\b(write|create|make|generate|draft|prepare|produce|build|compose|develop|design|author|compile|give\s+me|need|want|help\s+me\s+(?:write|make|create|draft|prepare|generate))\b/i;

  // Exclude purely definitional/informational questions without creation verbs
  if (
    /^\s*(?:what\s+(?:is|are)|define|meaning\s+of|difference\s+between|how\s+to\s+read|tips\s+for)\b/i.test(text) &&
    !creationVerb.test(text)
  ) {
    return false;
  }

  // 1. Explicit creation/request verb + explicit research/academic document noun
  const academicDocNoun =
    /\b(research\s+(?:paper|report|article|manuscript|proposal|study|document)|scientific\s+(?:paper|report|article|manuscript)|academic\s+(?:paper|report|article)|technical\s+(?:paper|report)|review\s+(?:paper|article)|survey\s+paper|conference\s+paper|journal\s+(?:paper|article|manuscript)|term\s+paper|white\s*paper|project\s+report|lab\s+report|capstone\s+report|thesis|dissertation|manuscript|springer\s+paper|ieee\s+paper|elsevier\s+paper)\b/i;
  if (creationVerb.test(text) && academicDocNoun.test(text)) {
    return true;
  }

  // 2. Generic paper/report with explicit creation verb
  if (
    /\b(write|create|make|generate|draft|prepare|produce|build|compose|develop|author|compile|give\s+me|i\s+need|i\s+want)\s+(?:a\s+|an\s+|me\s+a\s+|me\s+an\s+|the\s+|my\s+|full\s+|complete\s+|detailed\s+|comprehensive\s+|formal\s+|academic\s+|scientific\s+|technical\s+|research\s+|\d+\s*-?\s*pages?\s+){0,3}(paper|report|manuscript|thesis|dissertation)\b/i.test(
      text
    )
  ) {
    return true;
  }

  // 3. Direct topical request without a leading verb (e.g. "research paper on solar drying", "10 page paper on desalination")
  if (
    /\b(research\s+(?:paper|report|article|manuscript|proposal)|scientific\s+(?:paper|report|manuscript)|technical\s+(?:paper|report)|academic\s+(?:paper|report)|review\s+paper|conference\s+paper|journal\s+paper|project\s+report|thesis|dissertation)\s+(?:on|about|for|regarding|titled|covering|in)\b/i.test(
      text
    )
  ) {
    return true;
  }

  if (/\b\d+\s*-?\s*pages?\s+(?:research\s+|scientific\s+|technical\s+)?(?:paper|report|manuscript|thesis)\b/i.test(text)) {
    return true;
  }

  return false;
}
