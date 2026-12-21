"use client";

import React, { useEffect, useState } from "react";
import { X, Mail, Lock, User, LogOut, AlertCircle } from "lucide-react";

export interface ChetakPublicUser {
  id: string;
  email: string;
  name: string;
  avatar?: string | null;
  provider: "local" | "google";
  dailyLimit: number;
  plan?: "free" | "pro" | "ultra";
  planName?: string;
  allowsChetak12?: boolean;
  planExpiresAt?: string | null;
  unlimited?: boolean;
}

export interface ChetakUsageInfo {
  date: string;
  windowKey?: string;
  used: number;
  limit: number;
  remaining: number;
  plan?: "free" | "pro" | "ultra";
  planName?: string;
  windowMinutes?: number;
  renewLabel?: string;
  nextResetAt?: string;
  allowsChetak12?: boolean;
  unlimited?: boolean;
}

interface ChetakAuthModalProps {
  open: boolean;
  mode: "login" | "register" | "account";
  user: ChetakPublicUser | null;
  usage: ChetakUsageInfo | null;
  googleEnabled: boolean;
  onClose: () => void;
  onAuthSuccess: (user: ChetakPublicUser, usage: ChetakUsageInfo) => void;
  onLogout: () => void;
  onOpenPricing?: () => void;
}

export default function ChetakAuthModal({
  open,
  mode: initialMode,
  user,
  usage,
  googleEnabled,
  onClose,
  onAuthSuccess,
  onLogout,
  onOpenPricing,
}: ChetakAuthModalProps) {
  const [tab, setTab] = useState<"login" | "register">(initialMode === "register" ? "register" : "login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googleHref, setGoogleHref] = useState("/api/chetak/auth/google");

  useEffect(() => {
    if (!open) return;
    setTab(initialMode === "register" ? "register" : "login");
    setError(null);
    if (typeof window !== "undefined") {
      setGoogleHref(`/api/chetak/auth/google?next=${encodeURIComponent(window.location.href)}`);
    }
  }, [open, initialMode]);

  if (!open) return null;

  const isAccountView = initialMode === "account" && Boolean(user);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = tab === "register" ? "/api/chetak/auth/register" : "/api/chetak/auth/login";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(tab === "register" ? { name, email, password } : { email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || "Authentication failed.");
        return;
      }
      try {
        localStorage.setItem("chetak_auth_sync", String(Date.now()));
      } catch {}
      onAuthSuccess(data.user, data.usage);
      onClose();
    } catch {
      setError("Network error while signing in.");
    } finally {
      setLoading(false);
    }
  };

  const handleLogoutClick = async () => {
    setLoading(true);
    try {
      await fetch("/api/chetak/auth/logout", {
        method: "POST",
        credentials: "include",
      });
      try {
        localStorage.setItem("chetak_auth_sync", String(Date.now()));
      } catch {}
      onLogout();
      onClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#0D1528] border border-slate-700/80 shadow-2xl overflow-hidden text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img src="/chetak-logo.png" alt="Chetak AI" className="h-6 w-auto object-contain" />
            <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-sky-300">
              {isAccountView ? "Account" : "Chetak AI"}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82dvh] overflow-y-auto">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {isAccountView && user ? (
            <div className="space-y-4">
              {/* Profile Summary */}
              <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-900/90 border border-slate-800">
                {user.avatar ? (
                  <img src={user.avatar} alt={user.name} className="w-10 h-10 rounded-full object-cover border border-sky-500/40" />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-sky-500/20 border border-sky-500/40 flex items-center justify-center font-bold text-sky-300">
                    {user.name.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-sm text-white truncate">{user.name}</div>
                  <div className="text-xs text-slate-400 truncate">{user.email}</div>
                </div>
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-slate-800 text-sky-300">
                  {user.provider}
                </span>
              </div>

              {/* Personal Credit Meter & Active Plan */}
              <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-300 flex items-center gap-2">
                    <span>Credits</span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] font-mono font-semibold text-sky-300 uppercase">
                      {usage?.unlimited || user.unlimited ? "Unlimited" : usage?.planName || user.planName || "Free"}
                    </span>
                  </span>
                  {usage?.unlimited || user.unlimited ? (
                    <span className="font-mono text-emerald-300 font-semibold">
                      ∞ Unlimited Free Access
                    </span>
                  ) : (
                    <span className="font-mono text-sky-300">
                      {usage?.used ?? 0} / {usage?.limit ?? user.dailyLimit} credits
                    </span>
                  )}
                </div>
                <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      usage?.unlimited || user.unlimited
                        ? "bg-gradient-to-r from-emerald-400 to-sky-400"
                        : "bg-gradient-to-r from-sky-500 to-cyan-400"
                    }`}
                    style={{
                      width:
                        usage?.unlimited || user.unlimited
                          ? "100%"
                          : `${Math.min(100, Math.round(((usage?.used ?? 0) / Math.max(1, usage?.limit ?? user.dailyLimit)) * 100))}%`,
                    }}
                  />
                </div>
                <p className="text-[11px] text-slate-400">
                  {usage?.unlimited || user.unlimited
                    ? "Your account has permanent free unlimited access with no usage cap."
                    : `${usage?.renewLabel || "Renews every 24 hrs"} • ${
                        usage?.allowsChetak12 || user.allowsChetak12
                          ? "Chetak 1.1 & Chetak 1.2 unlocked"
                          : "Chetak 1.1 active — upgrade to Pro (₹149) or Ultra (₹199) for Chetak 1.2"
                      }`}
                </p>
                {!(usage?.unlimited || user.unlimited) && onOpenPricing && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenPricing();
                    }}
                    className="w-full py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-200 text-xs font-semibold transition"
                  >
                    Manage / Upgrade Plan (Pro ₹149 • Ultra ₹199)
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleLogoutClick}
                disabled={loading}
                className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-rose-500/15 border border-slate-700 hover:border-rose-500/40 text-xs font-semibold text-slate-300 hover:text-rose-300 flex items-center justify-center gap-2 transition"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Tabs */}
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => { setTab("login"); setError(null); }}
                  className={`py-2 rounded-lg transition ${tab === "login" ? "bg-sky-500/20 text-sky-200 border border-sky-500/40" : "text-slate-400 hover:text-slate-200"}`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => { setTab("register"); setError(null); }}
                  className={`py-2 rounded-lg transition ${tab === "register" ? "bg-sky-500/20 text-sky-200 border border-sky-500/40" : "text-slate-400 hover:text-slate-200"}`}
                >
                  Create Account
                </button>
              </div>

              {/* Continue with Google OAuth Button */}
              <a
                href={googleHref}
                className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-slate-100 text-slate-900 font-semibold text-sm flex items-center justify-center gap-2.5 transition shadow-sm"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                </svg>
                <span>Continue with Google</span>
              </a>
              {!googleEnabled && (
                <p className="text-[11px] text-center text-slate-500 -mt-2">
                  Set <code className="text-sky-400">GOOGLE_CLIENT_ID</code> &amp; <code className="text-sky-400">GOOGLE_CLIENT_SECRET</code> in <code className="text-slate-300">.env</code> to activate Google OAuth.
                </p>
              )}

              <div className="flex items-center gap-3 text-[11px] text-slate-500">
                <div className="flex-1 h-px bg-slate-800" />
                <span>or with email</span>
                <div className="flex-1 h-px bg-slate-800" />
              </div>

              <form onSubmit={handleAuthSubmit} className="space-y-3">
                {tab === "register" && (
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Full Name"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-sky-500"
                    />
                  </div>
                )}
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Email address"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-sky-500"
                  />
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password (min. 6 characters)"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-sky-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-sm transition shadow-sm"
                >
                  {loading ? "Please wait…" : tab === "register" ? "Create Personal Account" : "Sign In"}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
