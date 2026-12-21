"use client";

import React, { useState } from "react";
import { X, Check, Sparkles, Crown, Zap, ShieldCheck, AlertCircle, Loader2, LogIn } from "lucide-react";
import { CHETAK_PLAN_LIST, ChetakPlanId } from "@/lib/chetakPlans";
import type { ChetakPublicUser, ChetakUsageInfo } from "./ChetakAuthModal";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (res: { error?: { description?: string; reason?: string } }) => void) => void;
    };
  }
}

interface ChetakPricingModalProps {
  open: boolean;
  user: ChetakPublicUser | null;
  usage: ChetakUsageInfo | null;
  onClose: () => void;
  onRequireLogin: () => void;
  onPlanActivated: (user: ChetakPublicUser | null, usage: ChetakUsageInfo | null) => void;
}

function loadRazorpayCheckoutScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") {
      resolve(false);
      return;
    }
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(window.Razorpay)));
      existing.addEventListener("error", () => resolve(false));
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export default function ChetakPricingModal({
  open,
  user,
  usage,
  onClose,
  onRequireLogin,
  onPlanActivated,
}: ChetakPricingModalProps) {
  const [loadingPlan, setLoadingPlan] = useState<ChetakPlanId | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (!open) return null;

  const activePlanId: ChetakPlanId = (usage?.plan || user?.plan || "free") as ChetakPlanId;
  const isUnlimited = Boolean(usage?.unlimited || user?.unlimited);

  const handleCheckout = async (planId: ChetakPlanId) => {
    if (planId === "free") return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!user) {
      onClose();
      onRequireLogin();
      return;
    }

    setLoadingPlan(planId);
    try {
      const loaded = await loadRazorpayCheckoutScript();
      if (!loaded || !window.Razorpay) {
        setErrorMsg("Unable to load Razorpay Checkout. Please check your internet connection and try again.");
        setLoadingPlan(null);
        return;
      }

      // Step 1: Create order on backend (also returns public key_id from server env)
      const orderRes = await fetch("/api/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ plan: planId, currency: "INR" }),
      });
      const orderData = await orderRes.json().catch(() => ({}));
      if (!orderRes.ok || !orderData?.order_id) {
        const detail = orderData?.detail ? ` (${orderData.detail})` : "";
        setErrorMsg(`${orderData?.error || "Could not create payment order."}${detail}`);
        setLoadingPlan(null);
        return;
      }

      const razorpayKeyId = String(orderData.key_id || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || "").trim();
      if (!razorpayKeyId) {
        setErrorMsg("Payment gateway key is not configured on the server. Please add RAZORPAY_KEY_ID in environment variables.");
        setLoadingPlan(null);
        return;
      }

      const planLabel = planId === "ultra" ? "Chetak Ultra Plan (₹199)" : "Chetak Pro Plan (₹149)";

      // Step 2: Open Razorpay Standard Web Checkout
      const rzp = new window.Razorpay({
        key: razorpayKeyId,
        amount: orderData.amount,
        currency: orderData.currency || "INR",
        name: "Chetak AI — Ananta Labs India",
        description: planLabel,
        order_id: orderData.order_id,
        prefill: {
          name: user.name,
          email: user.email,
        },
        theme: {
          color: "#0ea5e9",
        },
        modal: {
          ondismiss: () => {
            setLoadingPlan(null);
            setErrorMsg("Payment cancelled. You can retry anytime.");
          },
        },
        handler: async (paymentResponse: {
          razorpay_payment_id: string;
          razorpay_order_id: string;
          razorpay_signature: string;
        }) => {
          try {
            // Step 3: Verify payment signature on backend
            const verifyRes = await fetch("/api/verify-payment", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({
                razorpay_order_id: paymentResponse.razorpay_order_id,
                razorpay_payment_id: paymentResponse.razorpay_payment_id,
                razorpay_signature: paymentResponse.razorpay_signature,
                plan: planId,
              }),
            });
            const verifyData = await verifyRes.json().catch(() => ({}));
            if (!verifyRes.ok || !verifyData?.verified) {
              setErrorMsg(verifyData?.error || "Payment signature verification failed. Please contact support.");
              setLoadingPlan(null);
              return;
            }
            onPlanActivated(verifyData.user || null, verifyData.usage || null);
            setSuccessMsg(
              `${planLabel} activated! Your new credits and Chetak 1.2 access are now live.`
            );
            setLoadingPlan(null);
          } catch {
            setErrorMsg("Network error while verifying payment. Please refresh your account.");
            setLoadingPlan(null);
          }
        },
      });

      rzp.on("payment.failed", (failRes) => {
        setLoadingPlan(null);
        setErrorMsg(
          failRes?.error?.description ||
            "Payment failed. Please try another payment method or retry."
        );
      });

      rzp.open();
    } catch {
      setErrorMsg("Something went wrong initializing checkout. Please try again.");
      setLoadingPlan(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-sm overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl rounded-2xl bg-[#0B1120] border border-slate-700/80 shadow-2xl overflow-hidden text-slate-100 my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-3 bg-[#070B14]">
          <div className="flex items-center gap-3">
            <img src="/chetak-logo.png" alt="Chetak" className="h-6 sm:h-7 w-auto object-contain" />
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white leading-tight">
                Chetak Plans &amp; Credits
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-400">
                Upgrade for higher credits, faster rolling renewal, and full Chetak 1.2 access
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
            aria-label="Close pricing"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-4 max-h-[84dvh] overflow-y-auto">
          {isUnlimited && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-xs text-emerald-200 flex items-center gap-2">
              <Crown className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Your account (<strong>{user?.email}</strong>) has permanent <strong>∞ Unlimited Free Access</strong> to both Chetak 1.1 &amp; Chetak 1.2.
              </span>
            </div>
          )}

          {!user && (
            <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-xs text-sky-200 flex flex-wrap items-center justify-between gap-2">
              <span>Sign in first to unlock your 20 Free daily credits or upgrade to Pro / Ultra.</span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequireLogin();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold transition"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign In / Google
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/35 text-xs text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-xs text-emerald-200 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* 3-Tier Pricing Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {CHETAK_PLAN_LIST.map((plan) => {
              const isCurrent = !isUnlimited && Boolean(user) && activePlanId === plan.id;
              const isPro = plan.id === "pro";
              const isUltra = plan.id === "ultra";
              const isBusy = loadingPlan === plan.id;

              return (
                <div
                  key={plan.id}
                  className={`relative rounded-2xl p-5 flex flex-col justify-between border transition ${
                    isUltra
                      ? "bg-gradient-to-b from-violet-950/40 to-[#0D1528] border-violet-500/50 shadow-lg shadow-violet-950/40"
                      : isPro
                      ? "bg-gradient-to-b from-sky-950/40 to-[#0D1528] border-sky-500/50 shadow-lg shadow-sky-950/40"
                      : "bg-[#0D1528]/90 border-slate-800"
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <div className="flex items-center gap-1.5">
                        {isUltra ? (
                          <Crown className="w-4 h-4 text-violet-400" />
                        ) : isPro ? (
                          <Zap className="w-4 h-4 text-sky-400" />
                        ) : (
                          <Sparkles className="w-4 h-4 text-slate-400" />
                        )}
                        <h3 className="text-base font-bold text-white">{plan.name}</h3>
                      </div>
                      {plan.badge && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold ${
                            isUltra
                              ? "bg-violet-500/20 border border-violet-400/40 text-violet-200"
                              : "bg-sky-500/20 border border-sky-400/40 text-sky-200"
                          }`}
                        >
                          {plan.badge}
                        </span>
                      )}
                    </div>

                    <div className="flex items-baseline gap-1 mb-1">
                      <span className="text-3xl font-extrabold text-white">
                        {plan.priceInr === 0 ? "₹0" : `₹${plan.priceInr}`}
                      </span>
                      <span className="text-xs text-slate-400">
                        {plan.priceInr === 0 ? "/ forever" : "/ month"}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mb-4">{plan.tagline}</p>

                    {/* Credit & Renewal Pill */}
                    <div className="mb-4 p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">Credits</span>
                        <span className="font-mono font-bold text-white">{plan.credits} credits</span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">Renewal</span>
                        <span className="font-mono text-sky-300">{plan.renewLabel}</span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">Models</span>
                        <span className={`font-mono font-semibold ${plan.allowsChetak12 ? "text-emerald-300" : "text-slate-300"}`}>
                          {plan.allowsChetak12 ? "Chetak 1.1 + 1.2" : "Chetak 1.1"}
                        </span>
                      </div>
                    </div>

                    <ul className="space-y-2 mb-5">
                      {plan.features.map((feat, idx) => (
                        <li key={idx} className="flex items-start gap-2 text-xs text-slate-300 leading-relaxed">
                          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    {plan.id === "free" ? (
                      user ? (
                        <button
                          type="button"
                          disabled
                          className="w-full py-2.5 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-400 text-xs font-semibold cursor-default"
                        >
                          {isCurrent ? "Current Plan" : "Included with Account"}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onRequireLogin();
                          }}
                          className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-xs font-semibold transition"
                        >
                          Sign In for 20 Free Credits
                        </button>
                      )
                    ) : isUnlimited ? (
                      <button
                        type="button"
                        disabled
                        className="w-full py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-xs font-semibold cursor-default"
                      >
                        Included in Unlimited
                      </button>
                    ) : isCurrent ? (
                      <button
                        type="button"
                        disabled
                        className="w-full py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-semibold cursor-default"
                      >
                        Active Plan
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(loadingPlan)}
                        onClick={() => handleCheckout(plan.id)}
                        className={`w-full py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 ${
                          isUltra
                            ? "bg-violet-500 hover:bg-violet-400 text-white"
                            : "bg-sky-500 hover:bg-sky-400 text-slate-950"
                        }`}
                      >
                        {isBusy ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            Opening Checkout…
                          </>
                        ) : (
                          <>Upgrade to {plan.name} — ₹{plan.priceInr}</>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-1 flex items-center justify-center gap-2 text-[11px] text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Secured by Razorpay Standard Checkout • UPI, Cards, NetBanking &amp; Wallets supported</span>
          </div>
        </div>
      </div>
    </div>
  );
}
