// Chetak AI — Permanent Razorpay Cloud Plan Sync
// Ensures paid Pro / Ultra plans persist across Vercel serverless cold starts,
// redeployments, new devices, and subdomains (anantalabsindia.org & chetak.anantalabsindia.org)
// even when no external database is configured.

import { ChetakPlanId } from "./chetakPlans";

export interface VerifiedRazorpayPlan {
  plan: ChetakPlanId;
  planExpiresAt: string;
  paymentId: string;
  orderId: string | null;
}

interface RazorpayPaymentItem {
  id?: string;
  order_id?: string | null;
  amount?: number;
  status?: string;
  email?: string | null;
  notes?: Record<string, string> | unknown[];
  created_at?: number;
}

let cachedPayments: RazorpayPaymentItem[] = [];
let cacheFetchedAt = 0;
const CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes

async function fetchRecentRazorpayPayments(forceRefresh = false): Promise<RazorpayPaymentItem[]> {
  const keyId = (process.env.RAZORPAY_KEY_ID || "").trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();
  if (!keyId || !keySecret) return [];

  const now = Date.now();
  if (!forceRefresh && cacheFetchedAt > 0 && now - cacheFetchedAt < CACHE_TTL_MS) {
    return cachedPayments;
  }

  try {
    const thirtyDaysAgoSec = Math.floor((now - 30 * 24 * 60 * 60 * 1000) / 1000);
    const auth = "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64");
    const res = await fetch(
      `https://api.razorpay.com/v1/payments?count=100&from=${thirtyDaysAgoSec}`,
      {
        headers: { Authorization: auth },
        cache: "no-store",
      }
    );
    if (!res.ok) return cachedPayments;
    const data = (await res.json()) as { items?: RazorpayPaymentItem[] };
    if (Array.isArray(data?.items)) {
      cachedPayments = data.items;
      cacheFetchedAt = now;
      return cachedPayments;
    }
  } catch {
    // non-fatal network error; keep last cache
  }
  return cachedPayments;
}

export function invalidateRazorpayPlanCache(): void {
  cacheFetchedAt = 0;
}

/**
 * Looks up the highest active (last 30 days) captured Razorpay payment for a user's email.
 */
export async function findActiveRazorpayPlanByEmail(
  email: string | null | undefined,
  forceRefresh = false
): Promise<VerifiedRazorpayPlan | null> {
  const normalized = (email || "").trim().toLowerCase();
  if (!normalized) return null;

  const items = await fetchRecentRazorpayPayments(forceRefresh);
  const nowMs = Date.now();
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

  let best: VerifiedRazorpayPlan | null = null;
  const rank: Record<ChetakPlanId, number> = { free: 0, pro: 1, ultra: 2 };

  for (const p of items) {
    const status = String(p.status || "").toLowerCase();
    if (status !== "captured" && status !== "authorized") continue;

    const notesObj =
      p.notes && !Array.isArray(p.notes) && typeof p.notes === "object"
        ? (p.notes as Record<string, string>)
        : {};

    const noteEmail = String(notesObj.email || "").trim().toLowerCase();
    const payerEmail = String(p.email || "").trim().toLowerCase();
    if (noteEmail !== normalized && payerEmail !== normalized) continue;

    const createdMs = Number(p.created_at || 0) * 1000;
    if (!createdMs || nowMs - createdMs > thirtyDaysMs) continue;

    const amount = Number(p.amount || 0);
    const notePlan = String(notesObj.plan || "").toLowerCase();

    let detectedPlan: ChetakPlanId | null = null;
    if (notePlan === "ultra" || amount >= 19900) {
      detectedPlan = "ultra";
    } else if (notePlan === "pro" || amount >= 14900) {
      detectedPlan = "pro";
    }
    if (!detectedPlan) continue;

    const expiresAt = new Date(createdMs + thirtyDaysMs).toISOString();
    if (
      !best ||
      rank[detectedPlan] > rank[best.plan] ||
      (rank[detectedPlan] === rank[best.plan] && expiresAt > best.planExpiresAt)
    ) {
      best = {
        plan: detectedPlan,
        planExpiresAt: expiresAt,
        paymentId: String(p.id || ""),
        orderId: p.order_id ? String(p.order_id) : null,
      };
    }
  }

  return best;
}

export interface SanitizedRazorpayPayment {
  id: string;
  orderId: string | null;
  amountPaise: number;
  status: string;
  email: string;
  plan: ChetakPlanId | "other";
  createdAt: string;
}

/**
 * Returns sanitized recent Razorpay payments (last 30 days) for the Chetak Admin Console.
 */
export async function listRecentRazorpayPayments(
  forceRefresh = false
): Promise<SanitizedRazorpayPayment[]> {
  const items = await fetchRecentRazorpayPayments(forceRefresh);
  return items
    .map((p) => {
      const notesObj =
        p.notes && !Array.isArray(p.notes) && typeof p.notes === "object"
          ? (p.notes as Record<string, string>)
          : {};
      const email = String(notesObj.email || p.email || "").trim().toLowerCase();
      const amountPaise = Number(p.amount || 0);
      const notePlan = String(notesObj.plan || "").toLowerCase();
      let plan: ChetakPlanId | "other" = "other";
      if (notePlan === "ultra" || amountPaise >= 19900) plan = "ultra";
      else if (notePlan === "pro" || amountPaise >= 14900) plan = "pro";
      const createdMs = Number(p.created_at || 0) * 1000;
      return {
        id: String(p.id || ""),
        orderId: p.order_id ? String(p.order_id) : null,
        amountPaise,
        status: String(p.status || "unknown").toLowerCase(),
        email,
        plan,
        createdAt: createdMs ? new Date(createdMs).toISOString() : "",
      };
    })
    .filter((p) => p.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
