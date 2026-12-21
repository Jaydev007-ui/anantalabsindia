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
      "Full access to BOTH Chetak 1.1 & Chetak 1.2 (Low / Medium / High)",
      "Publication-grade Scientific Diagrams & Graphs (PNG + SVG + DOCX)",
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
      "Full access to BOTH Chetak 1.1 & Chetak 1.2 (Low / Medium / High)",
      "Priority Chetak 1.2 High reasoning + Scientific Diagrams & Graphs",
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

export const DEFAULT_GUEST_DAILY_LIMIT = 10;

export function getGuestDailyLimit(): number {
  const raw = Number(process.env.CHETAK_GUEST_DAILY_LIMIT || DEFAULT_GUEST_DAILY_LIMIT);
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_GUEST_DAILY_LIMIT;
  return Math.max(1, Math.floor(raw));
}

export function getNextWindowResetIso(windowMinutes: number, nowMs = Date.now()): string {
  const safeMin = Math.max(1, Math.round(windowMinutes));
  const windowMs = safeMin * 60 * 1000;
  const nextBucketMs = (Math.floor(nowMs / windowMs) + 1) * windowMs;
  return new Date(nextBucketMs).toISOString();
}
