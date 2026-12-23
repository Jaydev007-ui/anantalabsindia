import { NextRequest, NextResponse } from "next/server";
import { requireChetakAdmin } from "@/lib/chetakAdminAuth";
import {
  adminDeleteUser,
  adminUpdateUserSubscription,
  getUserUsageSummary,
  isUnlimitedEmail,
} from "@/lib/chetakDb";
import { normalizePlanId } from "@/lib/chetakPlans";
import { invalidateRazorpayPlanCache } from "@/lib/chetakRazorpaySync";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const admin = requireChetakAdmin(req);
  if (!admin) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  try {
    const { id } = await context.params;
    if (!id) {
      return NextResponse.json(
        { error: "User ID is required." },
        { status: 400, headers: { "Cache-Control": "no-store, private" } }
      );
    }

    const body = await req.json();
    const plan = normalizePlanId(body?.plan);
    const durationDaysRaw = Number(body?.durationDays);
    const durationDays =
      Number.isFinite(durationDaysRaw) && durationDaysRaw > 0
        ? Math.min(3650, Math.round(durationDaysRaw))
        : 30;
    const planExpiresAt =
      typeof body?.planExpiresAt === "string" ? body.planExpiresAt : body?.planExpiresAt === null ? null : undefined;
    const resetUsage = Boolean(body?.resetUsage);

    const updated = await adminUpdateUserSubscription({
      userId: id,
      plan,
      durationDays,
      planExpiresAt,
      resetUsage,
    });

    if (!updated) {
      return NextResponse.json(
        { error: "User not found." },
        { status: 404, headers: { "Cache-Control": "no-store, private" } }
      );
    }

    invalidateRazorpayPlanCache();
    const usage = await getUserUsageSummary(updated);

    return NextResponse.json(
      {
        ok: true,
        user: {
          id: updated.id,
          email: updated.email,
          name: updated.name,
          avatar: updated.avatar || null,
          provider: updated.provider,
          plan: usage.plan,
          planName: usage.planName,
          planExpiresAt: updated.planExpiresAt || null,
          unlimited: isUnlimitedEmail(updated.email),
          dailyLimit: usage.limit,
          creditsUsed: usage.used,
          creditsRemaining: usage.remaining,
        },
      },
      { status: 200, headers: { "Cache-Control": "no-store, private" } }
    );
  } catch (err) {
    console.error("[ChetakAdmin] update user error:", err);
    return NextResponse.json(
      { error: "Failed to update user subscription." },
      { status: 500, headers: { "Cache-Control": "no-store, private" } }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const admin = requireChetakAdmin(req);
  if (!admin) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  try {
    const { id } = await context.params;
    if (!id) {
      return NextResponse.json(
        { error: "User ID is required." },
        { status: 400, headers: { "Cache-Control": "no-store, private" } }
      );
    }

    const ok = await adminDeleteUser(id);
    if (!ok) {
      return NextResponse.json(
        { error: "User not found." },
        { status: 404, headers: { "Cache-Control": "no-store, private" } }
      );
    }

    return NextResponse.json(
      { ok: true, deletedId: id },
      { status: 200, headers: { "Cache-Control": "no-store, private" } }
    );
  } catch (err) {
    console.error("[ChetakAdmin] delete user error:", err);
    return NextResponse.json(
      { error: "Failed to delete user." },
      { status: 500, headers: { "Cache-Control": "no-store, private" } }
    );
  }
}
