import { NextRequest, NextResponse } from "next/server";
import { requireChetakAdmin } from "@/lib/chetakAdminAuth";
import {
  getChetakDbBackendInfo,
  getUserUsageSummary,
  isUnlimitedEmail,
  listAllChetakOrders,
  listAllChetakUsers,
} from "@/lib/chetakDb";
import { listRecentRazorpayPayments } from "@/lib/chetakRazorpaySync";
import { getEffectivePlanId, normalizePlanId } from "@/lib/chetakPlans";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const admin = requireChetakAdmin(req);
  if (!admin) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  try {
    const forceRefresh = req.nextUrl.searchParams.get("refresh") === "1";

    const [rawUsers, orders, razorpayPayments, dbInfo] = await Promise.all([
      listAllChetakUsers(),
      listAllChetakOrders(200),
      listRecentRazorpayPayments(forceRefresh),
      getChetakDbBackendInfo(),
    ]);

    const nowMs = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const ONLINE_WINDOW_MS = 2 * 60 * 1000;

    let googleUsers = 0;
    let localUsers = 0;
    let hybridUsers = 0;
    let activePaidSubscriptions = 0;
    let proUsers = 0;
    let ultraUsers = 0;
    let freeUsers = 0;
    let unlimitedUsers = 0;
    let expiredPaidUsers = 0;
    let activeLast24h = 0;
    let onlineNow = 0;
    let totalCreditsUsedWindow = 0;

    const users = await Promise.all(
      rawUsers.map(async (u) => {
        const usage = await getUserUsageSummary(u);
        const unlimited = isUnlimitedEmail(u.email);
        const rawPlan = normalizePlanId(u.plan);
        const effectivePlan = getEffectivePlanId(u.plan, u.planExpiresAt);

        const isExpiredPaid =
          !unlimited &&
          rawPlan !== "free" &&
          Boolean(u.planExpiresAt) &&
          Date.parse(String(u.planExpiresAt)) < nowMs;

        const hasGoogle = u.provider === "google" || Boolean(u.googleId);
        const hasLocalPass = Boolean(u.passwordHash);
        const loginType: "google" | "local" | "hybrid" =
          hasGoogle && hasLocalPass ? "hybrid" : hasGoogle ? "google" : "local";

        if (loginType === "hybrid") hybridUsers += 1;
        else if (loginType === "google") googleUsers += 1;
        else localUsers += 1;

        if (unlimited) {
          unlimitedUsers += 1;
        } else if (effectivePlan === "ultra") {
          ultraUsers += 1;
          activePaidSubscriptions += 1;
        } else if (effectivePlan === "pro") {
          proUsers += 1;
          activePaidSubscriptions += 1;
        } else {
          freeUsers += 1;
          if (isExpiredPaid) expiredPaidUsers += 1;
        }

        const lastActiveMs = u.lastActiveAt ? Date.parse(u.lastActiveAt) : Number.NaN;
        const isOnline = !Number.isNaN(lastActiveMs) && nowMs - lastActiveMs <= ONLINE_WINDOW_MS;
        if (isOnline) {
          onlineNow += 1;
        }

        const updatedMs = Date.parse(u.updatedAt || "");
        const latestActivityMs = Math.max(
          Number.isNaN(lastActiveMs) ? 0 : lastActiveMs,
          Number.isNaN(updatedMs) ? 0 : updatedMs
        );
        if (latestActivityMs > 0 && nowMs - latestActivityMs <= dayMs) {
          activeLast24h += 1;
        }

        totalCreditsUsedWindow += Number(usage.used || 0);

        return {
          id: u.id,
          email: u.email,
          name: u.name,
          avatar: u.avatar || null,
          provider: u.provider,
          loginType,
          hasGoogle,
          hasPassword: hasLocalPass,
          plan: unlimited ? "ultra" : effectivePlan,
          rawPlan,
          planName: usage.planName,
          planExpiresAt: u.planExpiresAt || null,
          isExpiredPaid,
          unlimited,
          dailyLimit: usage.limit,
          creditsUsed: usage.used,
          creditsRemaining: usage.remaining,
          windowMinutes: usage.windowMinutes,
          renewLabel: usage.renewLabel,
          nextResetAt: usage.nextResetAt,
          allowsChetak12: usage.allowsChetak12,
          hasPersonalKey: Boolean(u.personalApiKeyEnc),
          personalApiProvider: u.personalApiProvider || null,
          isOnline,
          lastActiveAt: u.lastActiveAt || null,
          createdAt: u.createdAt,
          updatedAt: u.updatedAt,
        };
      })
    );

    // Deduplicate revenue across DB orders and live Razorpay payments by paymentId
    const seenPaymentIds = new Set<string>();
    let totalRevenuePaise = 0;

    for (const o of orders) {
      if (o.status === "paid" && o.paymentId) {
        seenPaymentIds.add(o.paymentId);
        totalRevenuePaise += Number(o.amountPaise || 0);
      }
    }
    for (const rp of razorpayPayments) {
      const st = String(rp.status || "").toLowerCase();
      if ((st === "captured" || st === "authorized") && rp.id && !seenPaymentIds.has(rp.id)) {
        seenPaymentIds.add(rp.id);
        totalRevenuePaise += Number(rp.amountPaise || 0);
      }
    }

    const stats = {
      totalUsers: users.length,
      googleUsers,
      localUsers,
      hybridUsers,
      activePaidSubscriptions,
      proUsers,
      ultraUsers,
      freeUsers,
      unlimitedUsers,
      expiredPaidUsers,
      activeLast24h,
      onlineNow,
      totalCreditsUsedWindow,
      totalRevenueInr: Math.round(totalRevenuePaise / 100),
      ordersCount: orders.length,
      razorpayCount: razorpayPayments.length,
    };

    return NextResponse.json(
      {
        stats,
        users,
        orders,
        razorpayPayments,
        dbInfo,
        fetchedAt: new Date().toISOString(),
      },
      { status: 200, headers: { "Cache-Control": "no-store, private" } }
    );
  } catch (err) {
    console.error("[ChetakAdmin] overview error:", err);
    return NextResponse.json(
      { error: "Failed to load Chetak admin overview." },
      { status: 500, headers: { "Cache-Control": "no-store, private" } }
    );
  }
}
