import { NextRequest, NextResponse } from "next/server";
import { requireChetakAdmin } from "@/lib/chetakAdminAuth";
import {
  adminGrantSubscriptionByEmail,
  getUserUsageSummary,
  isUnlimitedEmail,
} from "@/lib/chetakDb";
import { normalizePlanId } from "@/lib/chetakPlans";
import { invalidateRazorpayPlanCache } from "@/lib/chetakRazorpaySync";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const admin = requireChetakAdmin(req);
  if (!admin) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  try {
    const body = await req.json();
    const email = String(body?.email || "").trim().toLowerCase();
    const name = body?.name ? String(body.name).trim() : undefined;
    const plan = normalizePlanId(body?.plan);
    const durationDaysRaw = Number(body?.durationDays);
    const durationDays =
      Number.isFinite(durationDaysRaw) && durationDaysRaw > 0
        ? Math.min(3650, Math.round(durationDaysRaw))
        : 30;

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { error: "Please enter a valid user email address." },
        { status: 400, headers: { "Cache-Control": "no-store, private" } }
      );
    }

    const user = await adminGrantSubscriptionByEmail({
      email,
      name,
      plan,
      durationDays,
    });
    invalidateRazorpayPlanCache();
    const usage = await getUserUsageSummary(user);

    return NextResponse.json(
      {
        ok: true,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          avatar: user.avatar || null,
          provider: user.provider,
          plan: usage.plan,
          planName: usage.planName,
          planExpiresAt: user.planExpiresAt || null,
          unlimited: isUnlimitedEmail(user.email),
          dailyLimit: usage.limit,
          creditsUsed: usage.used,
          creditsRemaining: usage.remaining,
        },
      },
      { status: 201, headers: { "Cache-Control": "no-store, private" } }
    );
  } catch (err) {
    console.error("[ChetakAdmin] grant subscription error:", err);
    return NextResponse.json(
      { error: "Failed to grant subscription." },
      { status: 500, headers: { "Cache-Control": "no-store, private" } }
    );
  }
}
