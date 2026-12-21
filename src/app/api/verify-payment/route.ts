import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, setSessionCookie, toPublicUser } from "@/lib/chetakAuth";
import { getUserUsageSummary, recordPaymentOrder, updateUserPlan } from "@/lib/chetakDb";
import { CHETAK_PLANS, ChetakPlanId } from "@/lib/chetakPlans";
import { invalidateRazorpayPlanCache } from "@/lib/chetakRazorpaySync";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();
  if (!keySecret) {
    return NextResponse.json(
      { error: "Razorpay secret key is not configured on the server." },
      { status: 500 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const orderId = String(body?.razorpay_order_id || "").trim();
    const paymentId = String(body?.razorpay_payment_id || "").trim();
    const signature = String(body?.razorpay_signature || "").trim();
    const requestedPlan = body?.plan as ChetakPlanId | undefined;

    if (!orderId || !paymentId || !signature) {
      return NextResponse.json(
        { verified: false, error: "Missing required Razorpay payment fields." },
        { status: 400 }
      );
    }

    const expectedSignature = crypto
      .createHmac("sha256", keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest("hex");

    const sigBuf = Buffer.from(signature, "utf8");
    const expBuf = Buffer.from(expectedSignature, "utf8");
    const isValid =
      sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);

    if (!isValid) {
      return NextResponse.json(
        { verified: false, error: "Invalid payment signature. Payment was not verified." },
        { status: 400 }
      );
    }

    const authUser = await getAuthenticatedUser(req);
    const planToActivate: ChetakPlanId =
      requestedPlan === "ultra" ? "ultra" : "pro";
    const planCfg = CHETAK_PLANS[planToActivate];

    let upgradedUser = authUser;
    if (authUser) {
      try {
        await recordPaymentOrder({
          orderId,
          paymentId,
          userId: authUser.id,
          email: authUser.email,
          plan: planToActivate,
          amountPaise: planCfg.amountPaise,
          currency: "INR",
          status: "paid",
          createdAt: new Date().toISOString(),
        });
      } catch {
        // non-fatal on read-only serverless fs
      }

      const updated = await updateUserPlan(authUser.id, planToActivate, 30);
      if (updated) {
        upgradedUser = updated;
      } else {
        // Serverless fallback: attach upgraded plan directly for signed session cookie
        upgradedUser = {
          ...authUser,
          plan: planToActivate,
          planExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          dailyLimit: planCfg.credits,
        };
      }
    }

    const usage = upgradedUser ? await getUserUsageSummary(upgradedUser) : null;
    const response = NextResponse.json(
      {
        verified: true,
        order_id: orderId,
        payment_id: paymentId,
        plan: planToActivate,
        user: upgradedUser ? toPublicUser(upgradedUser) : null,
        usage,
      },
      { status: 200 }
    );

    invalidateRazorpayPlanCache();

    // Refresh HMAC-signed session cookie so the upgraded plan activates immediately across all routes
    if (upgradedUser) {
      setSessionCookie(response, upgradedUser, req);
    }

    return response;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Payment verification failed";
    return NextResponse.json(
      { verified: false, error: "Payment verification error.", detail: message },
      { status: 500 }
    );
  }
}
