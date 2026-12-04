import { NextRequest, NextResponse } from "next/server";
import Razorpay from "razorpay";
import { getAuthenticatedUser } from "@/lib/chetakAuth";
import { CHETAK_PLANS, ChetakPlanId } from "@/lib/chetakPlans";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const keyId = (process.env.RAZORPAY_KEY_ID || "").trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();

  if (!keyId || !keySecret) {
    return NextResponse.json(
      { error: "Razorpay credentials are not configured on the server." },
      { status: 500 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const requestedPlan = body?.plan as ChetakPlanId | undefined;
    const currency = String(body?.currency || "INR").toUpperCase();

    let amountPaise = Number(body?.amount || 0);
    let planId: ChetakPlanId | null = null;

    if (requestedPlan === "pro" || requestedPlan === "ultra") {
      planId = requestedPlan;
      amountPaise = CHETAK_PLANS[requestedPlan].amountPaise;
    }

    if (!Number.isFinite(amountPaise) || amountPaise < 100) {
      return NextResponse.json(
        { error: "Invalid order amount. Minimum amount is 100 paise (₹1)." },
        { status: 400 }
      );
    }

    const authUser = await getAuthenticatedUser(req);
    const receipt = String(
      body?.receipt ||
        `chetak_${planId || "order"}_${Date.now().toString(36)}`
    ).slice(0, 40);

    const razorpay = new Razorpay({
      key_id: keyId,
      key_secret: keySecret,
    });

    const order = await razorpay.orders.create({
      amount: Math.round(amountPaise),
      currency,
      receipt,
      notes: {
        plan: planId || "custom",
        userId: authUser?.id || "guest",
        email: authUser?.email || "",
      },
    });

    return NextResponse.json(
      {
        order_id: order.id,
        amount: order.amount,
        currency: order.currency,
        plan: planId,
        key_id: keyId,
      },
      { status: 200 }
    );
  } catch (err: unknown) {
    const e = err as { statusCode?: number; error?: { description?: string; code?: string }; message?: string };
    const statusCode = Number(e?.statusCode || 500);
    const message =
      e?.error?.description ||
      e?.message ||
      "Failed to create Razorpay order.";

    if (statusCode === 401) {
      return NextResponse.json(
        { error: "Razorpay authentication failed. Please check API keys.", detail: message },
        { status: 401 }
      );
    }

    return NextResponse.json(
      { error: "Razorpay order creation failed.", detail: message },
      { status: 500 }
    );
  }
}
