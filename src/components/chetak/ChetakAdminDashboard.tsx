"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import {
  ShieldCheck,
  Lock,
  Eye,
  EyeOff,
  Users,
  Crown,
  Mail,
  RefreshCw,
  LogOut,
  Search,
  Plus,
  Download,
  RotateCcw,
  Trash2,
  X,
  CheckCircle2,
  AlertTriangle,
  Database,
  IndianRupee,
  CreditCard,
  KeyRound,
  Copy,
  Check,
  Clock,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";

type PlanId = "free" | "pro" | "ultra";
type LoginType = "google" | "local" | "hybrid";

interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  avatar: string | null;
  provider: "local" | "google";
  loginType: LoginType;
  hasGoogle: boolean;
  hasPassword: boolean;
  plan: PlanId;
  rawPlan: PlanId;
  planName: string;
  planExpiresAt: string | null;
  isExpiredPaid: boolean;
  unlimited: boolean;
  dailyLimit: number;
  creditsUsed: number;
  creditsRemaining: number;
  windowMinutes: number;
  renewLabel: string;
  nextResetAt: string;
  allowsChetak12: boolean;
  hasPersonalKey: boolean;
  personalApiProvider: string | null;
  isOnline: boolean;
  lastActiveAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface AdminOrderRow {
  orderId: string;
  paymentId: string;
  userId: string;
  email: string;
  plan: PlanId;
  amountPaise: number;
  currency: string;
  status: "paid" | "failed";
  createdAt: string;
}

interface AdminRazorpayPayment {
  id: string;
  orderId: string | null;
  amountPaise: number;
  status: string;
  email: string;
  plan: PlanId | "other";
  createdAt: string;
}

interface AdminStats {
  totalUsers: number;
  googleUsers: number;
  localUsers: number;
  hybridUsers: number;
  activePaidSubscriptions: number;
  proUsers: number;
  ultraUsers: number;
  freeUsers: number;
  unlimitedUsers: number;
  expiredPaidUsers: number;
  activeLast24h: number;
  onlineNow: number;
  totalCreditsUsedWindow: number;
  totalRevenueInr: number;
  ordersCount: number;
  razorpayCount: number;
}

interface DbInfo {
  backend: "tidb" | "mongodb" | "sqlite" | "json";
  persistent: boolean;
}

function GoogleIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  return new Date(ms).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  return new Date(ms).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDaysLeft(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const diffDays = Math.ceil((ms - Date.now()) / (24 * 60 * 60 * 1000));
  if (diffDays < 0) return `Expired ${Math.abs(diffDays)}d ago`;
  if (diffDays === 0) return "Expires today";
  return `${diffDays}d left`;
}

function csvCell(v: unknown): string {
  const s = String(v ?? "");
  return `"${s.replaceAll('"', '""')}"`;
}

const DB_LABELS: Record<DbInfo["backend"], string> = {
  tidb: "TiDB Cloud",
  mongodb: "MongoDB",
  sqlite: "SQLite (Local)",
  json: "JSON Fallback",
};

const DURATION_PRESETS = [7, 30, 90, 180, 365];

export default function ChetakAdminDashboard() {
  const [authChecking, setAuthChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [adminUsername, setAdminUsername] = useState("");

  // Login form state
  const [loginUser, setLoginUser] = useState("");
  const [loginPass, setLoginPass] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);

  // Dashboard data state
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [razorpayPayments, setRazorpayPayments] = useState<AdminRazorpayPayment[]>([]);
  const [dbInfo, setDbInfo] = useState<DbInfo | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);

  // UI state
  const [activeTab, setActiveTab] = useState<"users" | "payments">("users");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [loginFilter, setLoginFilter] = useState<"all" | "google" | "local" | "hybrid">("all");
  const [planFilter, setPlanFilter] = useState<"all" | "free" | "pro" | "ultra" | "unlimited">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "online" | "offline">("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Manage plan modal state
  const [managingUser, setManagingUser] = useState<AdminUserRow | null>(null);
  const [editPlan, setEditPlan] = useState<PlanId>("free");
  const [editDuration, setEditDuration] = useState<number>(30);
  const [editCustomExpiry, setEditCustomExpiry] = useState("");
  const [editResetUsage, setEditResetUsage] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);

  // Grant subscription modal state
  const [grantOpen, setGrantOpen] = useState(false);
  const [grantEmail, setGrantEmail] = useState("");
  const [grantName, setGrantName] = useState("");
  const [grantPlan, setGrantPlan] = useState<PlanId>("pro");
  const [grantDuration, setGrantDuration] = useState<number>(30);
  const [grantLoading, setGrantLoading] = useState(false);

  // Delete confirmation modal state
  const [deletingUser, setDeletingUser] = useState<AdminUserRow | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

  const showToast = useCallback((type: "ok" | "err", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 3800);
  }, []);

  const fetchOverview = useCallback(
    async (forceRefresh = false, silent = false) => {
      if (!silent) setLoading(true);
      setErrorMsg("");
      try {
        const res = await fetch(
          `/api/chetak/admin/overview${forceRefresh ? "?refresh=1" : ""}`,
          { cache: "no-store", credentials: "include" }
        );
        if (res.status === 401) {
          setAuthenticated(false);
          setAdminUsername("");
          return;
        }
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          setErrorMsg(data?.error || "Failed to fetch live admin overview.");
          return;
        }
        const data = await res.json();
        setStats(data.stats || null);
        setUsers(Array.isArray(data.users) ? data.users : []);
        setOrders(Array.isArray(data.orders) ? data.orders : []);
        setRazorpayPayments(Array.isArray(data.razorpayPayments) ? data.razorpayPayments : []);
        setDbInfo(data.dbInfo || null);
        setFetchedAt(data.fetchedAt || new Date().toISOString());
      } catch {
        setErrorMsg("Network error while loading admin data.");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    []
  );

  // Initial auth check
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/chetak/admin/auth/me", {
          cache: "no-store",
          credentials: "include",
        });
        const data = await res.json();
        if (!active) return;
        if (data?.authenticated) {
          setAuthenticated(true);
          setAdminUsername(String(data.username || "admin"));
        }
      } catch {
        // stay on login screen
      } finally {
        if (active) setAuthChecking(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Load overview when authenticated
  useEffect(() => {
    if (!authenticated) return;
    fetchOverview(false, false);
  }, [authenticated, fetchOverview]);

  // Live auto-refresh every 15 seconds
  useEffect(() => {
    if (!authenticated || !autoRefresh) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        fetchOverview(false, true);
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [authenticated, autoRefresh, fetchOverview]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    setLoginLoading(true);
    try {
      const res = await fetch("/api/chetak/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ username: loginUser.trim(), password: loginPass }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoginError(data?.error || "Invalid username or password.");
        return;
      }
      setAuthenticated(true);
      setAdminUsername(String(data.username || loginUser.trim()));
      setLoginPass("");
    } catch {
      setLoginError("Unable to reach authentication server.");
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch("/api/chetak/admin/auth/logout", {
        method: "POST",
        credentials: "include",
      });
    } catch {
      // ignore
    }
    setAuthenticated(false);
    setAdminUsername("");
    setUsers([]);
    setStats(null);
    setOrders([]);
    setRazorpayPayments([]);
  };

  const handleCopy = (text: string, id: string) => {
    try {
      navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore
    }
  };

  const openManageModal = (u: AdminUserRow) => {
    setManagingUser(u);
    setEditPlan(u.rawPlan);
    setEditDuration(30);
    setEditCustomExpiry(u.planExpiresAt ? u.planExpiresAt.slice(0, 10) : "");
    setEditResetUsage(false);
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!managingUser) return;
    setSavingPlan(true);
    try {
      const payload: Record<string, unknown> = {
        plan: editPlan,
        durationDays: editDuration,
        resetUsage: editResetUsage,
      };
      if (editPlan === "free") {
        payload.planExpiresAt = null;
      } else if (editCustomExpiry.trim()) {
        payload.planExpiresAt = new Date(`${editCustomExpiry}T23:59:59.000Z`).toISOString();
      }

      const res = await fetch(`/api/chetak/admin/users/${encodeURIComponent(managingUser.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast("err", data?.error || "Failed to update subscription.");
        return;
      }
      showToast("ok", `Updated ${managingUser.email} to ${editPlan.toUpperCase()} plan.`);
      setManagingUser(null);
      await fetchOverview(false, true);
    } catch {
      showToast("err", "Network error while saving subscription.");
    } finally {
      setSavingPlan(false);
    }
  };

  const handleResetCredits = async (u: AdminUserRow) => {
    try {
      const res = await fetch(`/api/chetak/admin/users/${encodeURIComponent(u.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ plan: u.rawPlan, planExpiresAt: u.planExpiresAt, resetUsage: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast("err", data?.error || "Failed to reset credits.");
        return;
      }
      showToast("ok", `Reset credit usage for ${u.email}.`);
      await fetchOverview(false, true);
    } catch {
      showToast("err", "Network error while resetting credits.");
    }
  };

  const handleGrantSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    setGrantLoading(true);
    try {
      const res = await fetch("/api/chetak/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          email: grantEmail.trim(),
          name: grantName.trim() || undefined,
          plan: grantPlan,
          durationDays: grantDuration,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast("err", data?.error || "Failed to grant subscription.");
        return;
      }
      showToast("ok", `Granted ${grantPlan.toUpperCase()} (${grantDuration}d) to ${grantEmail.trim()}.`);
      setGrantOpen(false);
      setGrantEmail("");
      setGrantName("");
      setGrantPlan("pro");
      setGrantDuration(30);
      await fetchOverview(false, true);
    } catch {
      showToast("err", "Network error while granting subscription.");
    } finally {
      setGrantLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingUser) return;
    setDeleteLoading(true);
    try {
      const res = await fetch(`/api/chetak/admin/users/${encodeURIComponent(deletingUser.id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast("err", data?.error || "Failed to delete user.");
        return;
      }
      showToast("ok", `Removed user ${deletingUser.email}.`);
      setDeletingUser(null);
      await fetchOverview(false, true);
    } catch {
      showToast("err", "Network error while deleting user.");
    } finally {
      setDeleteLoading(false);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      const matchesSearch =
        !q ||
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q);
      const matchesLogin = loginFilter === "all" || u.loginType === loginFilter;
      const matchesPlan =
        planFilter === "all"
          ? true
          : planFilter === "unlimited"
            ? u.unlimited
            : !u.unlimited && u.plan === planFilter;
      const matchesStatus =
        statusFilter === "all" ? true : statusFilter === "online" ? u.isOnline : !u.isOnline;
      return matchesSearch && matchesLogin && matchesPlan && matchesStatus;
    });
  }, [users, searchQuery, loginFilter, planFilter, statusFilter]);

  const combinedPayments = useMemo(() => {
    const seen = new Set<string>();
    const rows: {
      key: string;
      paymentId: string;
      orderId: string;
      email: string;
      plan: string;
      amountInr: number;
      status: string;
      source: "DB Order" | "Razorpay Live";
      createdAt: string;
    }[] = [];

    for (const o of orders) {
      if (o.paymentId) seen.add(o.paymentId);
      rows.push({
        key: `db-${o.orderId}-${o.paymentId}`,
        paymentId: o.paymentId || "—",
        orderId: o.orderId || "—",
        email: o.email || "—",
        plan: o.plan,
        amountInr: Math.round(Number(o.amountPaise || 0) / 100),
        status: o.status,
        source: "DB Order",
        createdAt: o.createdAt,
      });
    }
    for (const rp of razorpayPayments) {
      if (seen.has(rp.id)) continue;
      rows.push({
        key: `rzp-${rp.id}`,
        paymentId: rp.id,
        orderId: rp.orderId || "—",
        email: rp.email || "—",
        plan: rp.plan,
        amountInr: Math.round(Number(rp.amountPaise || 0) / 100),
        status: rp.status,
        source: "Razorpay Live",
        createdAt: rp.createdAt,
      });
    }
    return rows.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  }, [orders, razorpayPayments]);

  const handleExportCsv = () => {
    const header = [
      "User ID",
      "Name",
      "Email",
      "Login Type",
      "Plan",
      "Unlimited",
      "Expires At",
      "Credits Used",
      "Credit Limit",
      "Window",
      "BYOK",
      "Online",
      "Last Active",
      "Created At",
      "Last Updated",
    ];
    const lines = [
      header.map(csvCell).join(","),
      ...filteredUsers.map((u) =>
        [
          u.id,
          u.name,
          u.email,
          u.loginType,
          u.planName,
          u.unlimited ? "Yes" : "No",
          u.planExpiresAt || "",
          u.creditsUsed,
          u.unlimited ? "Unlimited" : u.dailyLimit,
          u.renewLabel,
          u.hasPersonalKey ? u.personalApiProvider || "Yes" : "No",
          u.isOnline ? "Yes" : "No",
          u.lastActiveAt || "",
          u.createdAt,
          u.updatedAt,
        ]
          .map(csvCell)
          .join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `chetak-users-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ==================== LOADING STATE ====================
  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#070D19] flex items-center justify-center text-slate-300 font-mono text-xs">
        <div className="flex items-center gap-3">
          <span className="h-2.5 w-2.5 rounded-full bg-[#0D9488] animate-ping" />
          <span>Verifying admin session...</span>
        </div>
      </div>
    );
  }

  // ==================== LOGIN GATE ====================
  if (!authenticated) {
    return (
      <div
        data-allow-copy="true"
        className="min-h-screen bg-[#070D19] text-slate-100 flex items-center justify-center px-4 py-12 relative overflow-hidden"
      >
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              "radial-gradient(ellipse 65% 50% at 50% 0%, rgba(13,148,136,0.18), transparent 60%), radial-gradient(ellipse 50% 40% at 80% 100%, rgba(234,124,20,0.12), transparent 60%)",
          }}
        />

        <div className="relative z-10 w-full max-w-md bg-[#0E1729] border border-white/10 rounded-2xl shadow-2xl p-7 sm:p-9 space-y-6">
          <div className="flex flex-col items-center text-center space-y-3">
            <div className="h-14 w-14 rounded-2xl bg-[#0D9488]/15 border border-[#0D9488]/30 flex items-center justify-center text-[#2DD4BF] shadow-inner">
              <ShieldCheck className="h-7 w-7" />
            </div>
            <div>
              <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#EA7C14] font-bold">
                Restricted Console
              </span>
              <h1 className="font-display text-2xl font-bold text-white mt-1">
                Chetak AI Admin
              </h1>
              <p className="text-xs text-slate-400 mt-1">
                Sign in to manage live users, login analytics &amp; subscriptions.
              </p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="admin-username"
                className="block text-[11px] font-mono uppercase tracking-wider text-slate-300 font-semibold"
              >
                Username
              </label>
              <input
                id="admin-username"
                type="text"
                autoComplete="username"
                required
                value={loginUser}
                onChange={(e) => setLoginUser(e.target.value)}
                placeholder="Enter admin username"
                className="w-full rounded-lg bg-[#070D19] border border-white/15 px-4 py-2.5 text-base sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#0D9488]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="admin-password"
                className="block text-[11px] font-mono uppercase tracking-wider text-slate-300 font-semibold"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="admin-password"
                  type={showPass ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={loginPass}
                  onChange={(e) => setLoginPass(e.target.value)}
                  placeholder="Enter admin password"
                  className="w-full rounded-lg bg-[#070D19] border border-white/15 pl-4 pr-11 py-2.5 text-base sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#0D9488]"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={showPass ? "Hide password" : "Show password"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                >
                  {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {loginError && (
              <div className="flex items-center gap-2 rounded-lg bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{loginError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loginLoading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#EA7C14] hover:bg-[#D96B08] py-3 text-sm font-semibold text-white transition-colors shadow-md disabled:opacity-60 cursor-pointer"
            >
              <Lock className="h-4 w-4" />
              {loginLoading ? "Authenticating..." : "Sign In to Admin Console"}
            </button>
          </form>

          <p className="text-center font-mono text-[10px] text-slate-500">
            Protected with HMAC-SHA256 HttpOnly Session · Ananta Labs India
          </p>
        </div>
      </div>
    );
  }

  // ==================== AUTHENTICATED DASHBOARD ====================
  const totalU = stats?.totalUsers || 0;
  const pct = (n: number) => (totalU > 0 ? Math.round((n / totalU) * 100) : 0);

  return (
    <div
      data-allow-copy="true"
      className="min-h-screen bg-[#070D19] text-slate-100 font-sans selection:bg-[#0D9488]/30"
    >
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed top-5 right-5 z-[120] flex items-center gap-2.5 rounded-xl px-4 py-3 text-xs font-semibold shadow-2xl border backdrop-blur-md ${
            toast.type === "ok"
              ? "bg-emerald-950/95 border-emerald-500/40 text-emerald-200"
              : "bg-rose-950/95 border-rose-500/40 text-rose-200"
          }`}
        >
          {toast.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Top Sticky Control Bar */}
      <header className="sticky top-0 z-40 bg-[#0B1222]/95 backdrop-blur-md border-b border-white/10">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-lg bg-[#0D9488]/15 border border-[#0D9488]/30 flex items-center justify-center text-[#2DD4BF] shrink-0">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-display text-sm sm:text-base font-bold text-white leading-none">
                  Chetak AI · Admin Console
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2 py-0.5 text-[10px] font-mono font-bold text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  LIVE
                </span>
              </div>
              <div className="flex items-center gap-2 text-[10px] font-mono text-slate-400 mt-1">
                <span>Operator: {adminUsername}</span>
                {dbInfo && (
                  <>
                    <span className="text-slate-600">•</span>
                    <span className="inline-flex items-center gap-1 text-sky-300">
                      <Database className="h-3 w-3" />
                      {DB_LABELS[dbInfo.backend]}
                    </span>
                  </>
                )}
                {fetchedAt && (
                  <>
                    <span className="hidden sm:inline text-slate-600">•</span>
                    <span className="hidden sm:inline">
                      Synced {formatDateTime(fetchedAt)}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                autoRefresh
                  ? "bg-emerald-500/15 border-emerald-400/30 text-emerald-300"
                  : "bg-white/5 border-white/10 text-slate-400 hover:text-white"
              }`}
              title="Toggle 15-second live polling"
            >
              <Clock className="h-3.5 w-3.5" />
              Auto 15s: {autoRefresh ? "ON" : "OFF"}
            </button>

            <button
              type="button"
              onClick={() => fetchOverview(true, false)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 px-3 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 px-3 py-1.5 text-xs font-semibold text-rose-200 transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        {errorMsg && (
          <div className="flex items-center gap-2 rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {dbInfo && !dbInfo.persistent && (
          <div className="flex items-start gap-2.5 rounded-xl bg-amber-500/10 border border-amber-400/30 px-4 py-3 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
            <span>
              Running on <strong>{DB_LABELS[dbInfo.backend]}</strong> (non-persistent on serverless). Configure <code className="font-mono bg-black/30 px-1 rounded">TIDB_URL</code> or <code className="font-mono bg-black/30 px-1 rounded">MONGODB_URI</code> for permanent live sync across Vercel cold starts.
            </span>
          </div>
        )}

        {/* ==================== KPI CARDS ==================== */}
        <section className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
          <div className="rounded-xl bg-[#0E1729] border border-white/10 p-4 space-y-1.5">
            <div className="flex items-center justify-between text-slate-400 text-[11px] font-mono uppercase">
              <span>Total Users</span>
              <Users className="h-4 w-4 text-sky-400" />
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-white font-display">
              {stats?.totalUsers ?? "—"}
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono">
              <span className="inline-flex items-center gap-1.5 text-emerald-400 font-semibold">
                <span className="relative inline-flex h-2 w-2 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
                </span>
                {stats?.onlineNow ?? 0} online now
              </span>
              <span className="text-slate-600">·</span>
              <span className="text-slate-400">{stats?.activeLast24h ?? 0} active (24h)</span>
            </div>
          </div>

          <div className="rounded-xl bg-[#0E1729] border border-white/10 p-4 space-y-1.5">
            <div className="flex items-center justify-between text-slate-400 text-[11px] font-mono uppercase">
              <span>Google Login</span>
              <GoogleIcon className="h-4 w-4" />
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-sky-300 font-display">
              {stats?.googleUsers ?? "—"}
            </div>
            <div className="text-[11px] text-slate-400 font-mono">
              {pct(stats?.googleUsers ?? 0)}% of users
              {(stats?.hybridUsers ?? 0) > 0 ? ` (+${stats?.hybridUsers} hybrid)` : ""}
            </div>
          </div>

          <div className="rounded-xl bg-[#0E1729] border border-white/10 p-4 space-y-1.5">
            <div className="flex items-center justify-between text-slate-400 text-[11px] font-mono uppercase">
              <span>Normal Login</span>
              <Mail className="h-4 w-4 text-[#EA7C14]" />
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-[#F5A65B] font-display">
              {stats?.localUsers ?? "—"}
            </div>
            <div className="text-[11px] text-slate-400 font-mono">
              {pct(stats?.localUsers ?? 0)}% email/pass
            </div>
          </div>

          <div className="rounded-xl bg-[#0E1729] border border-white/10 p-4 space-y-1.5">
            <div className="flex items-center justify-between text-slate-400 text-[11px] font-mono uppercase">
              <span>Paid Active</span>
              <Crown className="h-4 w-4 text-amber-400" />
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-amber-300 font-display">
              {stats?.activePaidSubscriptions ?? "—"}
            </div>
            <div className="text-[11px] text-slate-400 font-mono">
              Pro: {stats?.proUsers ?? 0} · Ultra: {stats?.ultraUsers ?? 0}
            </div>
          </div>

          <div className="rounded-xl bg-[#0E1729] border border-white/10 p-4 space-y-1.5">
            <div className="flex items-center justify-between text-slate-400 text-[11px] font-mono uppercase">
              <span>Free / VIP</span>
              <Sparkles className="h-4 w-4 text-[#2DD4BF]" />
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-white font-display">
              {stats?.freeUsers ?? "—"}
            </div>
            <div className="text-[11px] text-[#2DD4BF] font-mono">
              Unlimited VIP: {stats?.unlimitedUsers ?? 0}
            </div>
          </div>

          <div className="rounded-xl bg-[#0E1729] border border-white/10 p-4 space-y-1.5">
            <div className="flex items-center justify-between text-slate-400 text-[11px] font-mono uppercase">
              <span>Revenue (INR)</span>
              <IndianRupee className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-emerald-300 font-display">
              ₹{(stats?.totalRevenueInr ?? 0).toLocaleString("en-IN")}
            </div>
            <div className="text-[11px] text-slate-400 font-mono">
              {combinedPayments.length} records
            </div>
          </div>
        </section>

        {/* ==================== DISTRIBUTION BARS ==================== */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl bg-[#0E1729] border border-white/10 p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-white">Login Method Split</span>
              <span className="font-mono text-[11px] text-slate-400">
                Google vs Normal Email
              </span>
            </div>
            <div className="h-3 w-full rounded-full overflow-hidden bg-white/10 flex">
              <div
                className="bg-sky-500 h-full transition-all duration-500"
                style={{ width: `${pct(stats?.googleUsers ?? 0)}%` }}
                title={`Google: ${stats?.googleUsers ?? 0}`}
              />
              <div
                className="bg-indigo-400 h-full transition-all duration-500"
                style={{ width: `${pct(stats?.hybridUsers ?? 0)}%` }}
                title={`Hybrid: ${stats?.hybridUsers ?? 0}`}
              />
              <div
                className="bg-[#EA7C14] h-full transition-all duration-500"
                style={{ width: `${pct(stats?.localUsers ?? 0)}%` }}
                title={`Normal Email: ${stats?.localUsers ?? 0}`}
              />
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] font-mono text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-sky-500" />
                Google: {stats?.googleUsers ?? 0} ({pct(stats?.googleUsers ?? 0)}%)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#EA7C14]" />
                Normal: {stats?.localUsers ?? 0} ({pct(stats?.localUsers ?? 0)}%)
              </span>
              {(stats?.hybridUsers ?? 0) > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-indigo-400" />
                  Both: {stats?.hybridUsers ?? 0}
                </span>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-[#0E1729] border border-white/10 p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-white">Subscription Distribution</span>
              <span className="font-mono text-[11px] text-slate-400">
                Active Credits Used: {stats?.totalCreditsUsedWindow ?? 0}
              </span>
            </div>
            <div className="h-3 w-full rounded-full overflow-hidden bg-white/10 flex">
              <div
                className="bg-slate-400 h-full transition-all duration-500"
                style={{ width: `${pct(stats?.freeUsers ?? 0)}%` }}
              />
              <div
                className="bg-[#0D9488] h-full transition-all duration-500"
                style={{ width: `${pct(stats?.proUsers ?? 0)}%` }}
              />
              <div
                className="bg-amber-400 h-full transition-all duration-500"
                style={{ width: `${pct(stats?.ultraUsers ?? 0)}%` }}
              />
              <div
                className="bg-fuchsia-400 h-full transition-all duration-500"
                style={{ width: `${pct(stats?.unlimitedUsers ?? 0)}%` }}
              />
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-slate-400" />
                Free: {stats?.freeUsers ?? 0}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#0D9488]" />
                Pro: {stats?.proUsers ?? 0}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
                Ultra: {stats?.ultraUsers ?? 0}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-fuchsia-400" />
                VIP: {stats?.unlimitedUsers ?? 0}
              </span>
            </div>
          </div>
        </section>

        {/* ==================== TABS ==================== */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab("users")}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === "users"
                  ? "bg-[#EA7C14] text-white shadow-sm"
                  : "bg-white/5 text-slate-300 hover:bg-white/10"
              }`}
            >
              <Users className="h-4 w-4" />
              Users &amp; Subscriptions ({users.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("payments")}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === "payments"
                  ? "bg-[#EA7C14] text-white shadow-sm"
                  : "bg-white/5 text-slate-300 hover:bg-white/10"
              }`}
            >
              <CreditCard className="h-4 w-4" />
              Payments &amp; Orders ({combinedPayments.length})
            </button>
          </div>

          {activeTab === "users" && (
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setGrantOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] px-3.5 py-2 text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Grant Subscription
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={filteredUsers.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 px-3.5 py-2 text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
            </div>
          )}
        </div>

        {/* ==================== USERS & SUBSCRIPTIONS TAB ==================== */}
        {activeTab === "users" && (
          <section className="space-y-4">
            {/* Search & Filters */}
            <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between bg-[#0E1729] border border-white/10 rounded-xl p-3.5">
              <div className="relative flex-1 lg:max-w-sm">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by name, email, or user ID..."
                  className="w-full rounded-lg bg-[#070D19] border border-white/15 pl-9 pr-4 py-2 text-base sm:text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#0D9488]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={loginFilter}
                  onChange={(e) => setLoginFilter(e.target.value as typeof loginFilter)}
                  aria-label="Filter by login type"
                  className="rounded-lg bg-[#070D19] border border-white/15 px-3 py-2 text-xs font-medium text-slate-200 focus:outline-none focus:border-[#0D9488]"
                >
                  <option value="all">All Logins</option>
                  <option value="google">Google Login</option>
                  <option value="local">Normal Email/Pass</option>
                  <option value="hybrid">Hybrid (Both)</option>
                </select>

                <select
                  value={planFilter}
                  onChange={(e) => setPlanFilter(e.target.value as typeof planFilter)}
                  aria-label="Filter by subscription plan"
                  className="rounded-lg bg-[#070D19] border border-white/15 px-3 py-2 text-xs font-medium text-slate-200 focus:outline-none focus:border-[#0D9488]"
                >
                  <option value="all">All Plans</option>
                  <option value="free">Free</option>
                  <option value="pro">Pro (₹149)</option>
                  <option value="ultra">Ultra (₹199)</option>
                  <option value="unlimited">Unlimited VIP</option>
                </select>

                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                  aria-label="Filter by online status"
                  className="rounded-lg bg-[#070D19] border border-white/15 px-3 py-2 text-xs font-medium text-slate-200 focus:outline-none focus:border-[#0D9488]"
                >
                  <option value="all">All Status</option>
                  <option value="online">Online Now</option>
                  <option value="offline">Offline</option>
                </select>

                <span className="font-mono text-[11px] text-slate-400 px-2">
                  Showing {filteredUsers.length} / {users.length}
                </span>
              </div>
            </div>

            {/* Desktop Table */}
            <div className="hidden lg:block rounded-xl bg-[#0E1729] border border-white/10 overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#0B1222] border-b border-white/10 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      <th className="py-3.5 px-4">User</th>
                      <th className="py-3.5 px-4">Login Method</th>
                      <th className="py-3.5 px-4">Subscription</th>
                      <th className="py-3.5 px-4">Live Credits</th>
                      <th className="py-3.5 px-4">Joined / Active</th>
                      <th className="py-3.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-xs">
                    {filteredUsers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-slate-400 font-mono text-xs">
                          {loading ? "Loading users..." : "No users match the current filter."}
                        </td>
                      </tr>
                    ) : (
                      filteredUsers.map((u) => {
                        const creditPct = u.unlimited
                          ? 0
                          : Math.min(100, Math.round((u.creditsUsed / Math.max(1, u.dailyLimit)) * 100));
                        const daysLeft = !u.unlimited && u.planExpiresAt ? formatDaysLeft(u.planExpiresAt) : null;
                        return (
                          <tr key={u.id} className="hover:bg-white/[0.03] transition-colors">
                            {/* User */}
                            <td className="py-3.5 px-4">
                              <div className="flex items-center gap-3 min-w-[220px]">
                                {u.avatar ? (
                                  <img
                                    src={u.avatar}
                                    alt={u.name}
                                    className="h-9 w-9 rounded-full object-cover border border-white/15 shrink-0"
                                  />
                                ) : (
                                  <div className="h-9 w-9 rounded-full bg-[#0D9488]/20 border border-[#0D9488]/40 text-[#2DD4BF] font-bold text-xs flex items-center justify-center shrink-0">
                                    {(u.name || u.email).slice(0, 1).toUpperCase()}
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <div className="font-semibold text-white truncate max-w-[220px]">
                                    {u.name}
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400">
                                    {u.isOnline && (
                                      <span
                                        className="relative inline-flex h-2.5 w-2.5 shrink-0"
                                        title={`Online now${u.lastActiveAt ? ` · Active ${formatDateTime(u.lastActiveAt)}` : ""}`}
                                        aria-label="Online now"
                                      >
                                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                                      </span>
                                    )}
                                    <span className="truncate max-w-[200px]">{u.email}</span>
                                    <button
                                      type="button"
                                      onClick={() => handleCopy(u.email, u.id)}
                                      title="Copy email"
                                      className="text-slate-500 hover:text-white cursor-pointer shrink-0"
                                    >
                                      {copiedId === u.id ? (
                                        <Check className="h-3 w-3 text-emerald-400" />
                                      ) : (
                                        <Copy className="h-3 w-3" />
                                      )}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </td>

                            {/* Login Method */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              {u.loginType === "google" && (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/15 border border-sky-400/30 px-2.5 py-1 text-[11px] font-semibold text-sky-200">
                                  <GoogleIcon className="h-3.5 w-3.5" />
                                  Google
                                </span>
                              )}
                              {u.loginType === "local" && (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EA7C14]/15 border border-[#EA7C14]/35 px-2.5 py-1 text-[11px] font-semibold text-[#F5A65B]">
                                  <Mail className="h-3.5 w-3.5" />
                                  Normal
                                </span>
                              )}
                              {u.loginType === "hybrid" && (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/15 border border-indigo-400/30 px-2.5 py-1 text-[11px] font-semibold text-indigo-200">
                                  <GoogleIcon className="h-3.5 w-3.5" />
                                  Google + Email
                                </span>
                              )}
                            </td>

                            {/* Subscription */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="space-y-1">
                                {u.unlimited ? (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-fuchsia-500/15 border border-fuchsia-400/35 px-2.5 py-0.5 text-[11px] font-bold text-fuchsia-200">
                                    <Sparkles className="h-3 w-3" />
                                    Unlimited VIP
                                  </span>
                                ) : u.plan === "ultra" ? (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-400/35 px-2.5 py-0.5 text-[11px] font-bold text-amber-200">
                                    <Crown className="h-3 w-3" />
                                    Ultra (₹199)
                                  </span>
                                ) : u.plan === "pro" ? (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-[#0D9488]/15 border border-[#0D9488]/35 px-2.5 py-0.5 text-[11px] font-bold text-[#2DD4BF]">
                                    <Crown className="h-3 w-3" />
                                    Pro (₹149)
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-white/10 border border-white/15 px-2.5 py-0.5 text-[11px] font-semibold text-slate-300">
                                    Free
                                  </span>
                                )}
                                {daysLeft && (
                                  <div
                                    className={`text-[10px] font-mono ${
                                      u.isExpiredPaid ? "text-rose-400" : "text-slate-400"
                                    }`}
                                  >
                                    {formatDate(u.planExpiresAt)} ({daysLeft})
                                  </div>
                                )}
                              </div>
                            </td>

                            {/* Live Credits */}
                            <td className="py-3.5 px-4 min-w-[165px]">
                              {u.unlimited ? (
                                <span className="font-mono text-[11px] text-fuchsia-300 font-semibold">
                                  No usage cap
                                </span>
                              ) : (
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between text-[11px] font-mono">
                                    <span className="text-white font-semibold">
                                      {u.creditsUsed} / {u.dailyLimit}
                                    </span>
                                    <span className="text-slate-400">{u.creditsRemaining} left</span>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full transition-all ${
                                        creditPct >= 90
                                          ? "bg-rose-400"
                                          : creditPct >= 60
                                            ? "bg-amber-400"
                                            : "bg-[#0D9488]"
                                      }`}
                                      style={{ width: `${creditPct}%` }}
                                    />
                                  </div>
                                  <div className="flex items-center gap-2 text-[10px] font-mono text-slate-500">
                                    <span>{u.renewLabel}</span>
                                    {u.hasPersonalKey && (
                                      <span className="inline-flex items-center gap-0.5 text-sky-300">
                                        <KeyRound className="h-2.5 w-2.5" />
                                        BYOK
                                      </span>
                                    )}
                                  </div>
                                </div>
                              )}
                            </td>

                            {/* Joined / Active */}
                            <td className="py-3.5 px-4 whitespace-nowrap font-mono text-[10px] text-slate-400 space-y-0.5">
                              <div>Joined: <span className="text-slate-200">{formatDate(u.createdAt)}</span></div>
                              {u.isOnline ? (
                                <div className="text-emerald-400 font-semibold">Online now</div>
                              ) : (
                                <div>Seen: <span className="text-slate-300">{formatDateTime(u.lastActiveAt || u.updatedAt)}</span></div>
                              )}
                            </td>

                            {/* Actions */}
                            <td className="py-3.5 px-4 whitespace-nowrap text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openManageModal(u)}
                                  className="inline-flex items-center gap-1 rounded-md bg-[#0D9488]/20 hover:bg-[#0D9488] border border-[#0D9488]/40 px-2.5 py-1.5 text-[11px] font-semibold text-[#5EEAD4] hover:text-white transition-colors cursor-pointer"
                                >
                                  <SlidersHorizontal className="h-3 w-3" />
                                  Manage
                                </button>
                                {!u.unlimited && (
                                  <button
                                    type="button"
                                    onClick={() => handleResetCredits(u)}
                                    title="Reset current window credits"
                                    className="inline-flex items-center justify-center rounded-md bg-white/5 hover:bg-amber-500/20 border border-white/10 hover:border-amber-400/40 p-1.5 text-slate-300 hover:text-amber-200 transition-colors cursor-pointer"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setDeletingUser(u)}
                                  title="Delete user account"
                                  className="inline-flex items-center justify-center rounded-md bg-white/5 hover:bg-rose-500/20 border border-white/10 hover:border-rose-400/40 p-1.5 text-slate-400 hover:text-rose-200 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Mobile Cards */}
            <div className="lg:hidden space-y-3">
              {filteredUsers.length === 0 ? (
                <div className="rounded-xl bg-[#0E1729] border border-white/10 py-10 text-center text-slate-400 font-mono text-xs">
                  {loading ? "Loading users..." : "No users match the current filter."}
                </div>
              ) : (
                filteredUsers.map((u) => {
                  const daysLeft = !u.unlimited && u.planExpiresAt ? formatDaysLeft(u.planExpiresAt) : null;
                  return (
                    <div
                      key={u.id}
                      className="rounded-xl bg-[#0E1729] border border-white/10 p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {u.avatar ? (
                            <img
                              src={u.avatar}
                              alt={u.name}
                              className="h-10 w-10 rounded-full object-cover border border-white/15 shrink-0"
                            />
                          ) : (
                            <div className="h-10 w-10 rounded-full bg-[#0D9488]/20 border border-[#0D9488]/40 text-[#2DD4BF] font-bold text-xs flex items-center justify-center shrink-0">
                              {(u.name || u.email).slice(0, 1).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-white text-sm truncate">
                              {u.name}
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400 break-all">
                              {u.isOnline && (
                                <span
                                  className="relative inline-flex h-2.5 w-2.5 shrink-0"
                                  title={`Online now${u.lastActiveAt ? ` · Active ${formatDateTime(u.lastActiveAt)}` : ""}`}
                                  aria-label="Online now"
                                >
                                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                                </span>
                              )}
                              <span>{u.email}</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {u.isOnline && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-400/35 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                            Online
                          </span>
                        )}
                        {u.loginType === "google" && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 border border-sky-400/30 px-2.5 py-0.5 text-[10px] font-semibold text-sky-200">
                            <GoogleIcon className="h-3 w-3" /> Google
                          </span>
                        )}
                        {u.loginType === "local" && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#EA7C14]/15 border border-[#EA7C14]/35 px-2.5 py-0.5 text-[10px] font-semibold text-[#F5A65B]">
                            <Mail className="h-3 w-3" /> Normal
                          </span>
                        )}
                        {u.loginType === "hybrid" && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 border border-indigo-400/30 px-2.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                            <GoogleIcon className="h-3 w-3" /> Google + Email
                          </span>
                        )}

                        {u.unlimited ? (
                          <span className="rounded-full bg-fuchsia-500/15 border border-fuchsia-400/35 px-2.5 py-0.5 text-[10px] font-bold text-fuchsia-200">
                            Unlimited VIP
                          </span>
                        ) : u.plan === "ultra" ? (
                          <span className="rounded-full bg-amber-500/15 border border-amber-400/35 px-2.5 py-0.5 text-[10px] font-bold text-amber-200">
                            Ultra (₹199)
                          </span>
                        ) : u.plan === "pro" ? (
                          <span className="rounded-full bg-[#0D9488]/15 border border-[#0D9488]/35 px-2.5 py-0.5 text-[10px] font-bold text-[#2DD4BF]">
                            Pro (₹149)
                          </span>
                        ) : (
                          <span className="rounded-full bg-white/10 border border-white/15 px-2.5 py-0.5 text-[10px] font-semibold text-slate-300">
                            Free
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap justify-between gap-2 text-[11px] font-mono text-slate-400 border-t border-white/5 pt-2.5">
                        <span>
                          Credits:{" "}
                          <strong className="text-white">
                            {u.unlimited ? "Unlimited" : `${u.creditsUsed}/${u.dailyLimit}`}
                          </strong>
                        </span>
                        {daysLeft && (
                          <span className={u.isExpiredPaid ? "text-rose-400" : "text-slate-300"}>
                            {daysLeft}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => openManageModal(u)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0D9488] py-2 text-xs font-semibold text-white cursor-pointer"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                          Manage Plan
                        </button>
                        {!u.unlimited && (
                          <button
                            type="button"
                            onClick={() => handleResetCredits(u)}
                            className="inline-flex items-center justify-center rounded-lg bg-white/10 border border-white/10 px-3 py-2 text-xs text-slate-200 cursor-pointer"
                            aria-label="Reset credits"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setDeletingUser(u)}
                          className="inline-flex items-center justify-center rounded-lg bg-rose-500/15 border border-rose-500/30 px-3 py-2 text-xs text-rose-200 cursor-pointer"
                          aria-label="Delete user"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}

        {/* ==================== PAYMENTS & ORDERS TAB ==================== */}
        {activeTab === "payments" && (
          <section className="rounded-xl bg-[#0E1729] border border-white/10 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#0B1222] border-b border-white/10 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                    <th className="py-3.5 px-4">Payment ID</th>
                    <th className="py-3.5 px-4">User Email</th>
                    <th className="py-3.5 px-4">Plan</th>
                    <th className="py-3.5 px-4">Amount</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4">Source</th>
                    <th className="py-3.5 px-4">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-xs">
                  {combinedPayments.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400 font-mono text-xs">
                        No payment orders recorded yet.
                      </td>
                    </tr>
                  ) : (
                    combinedPayments.map((row) => (
                      <tr key={row.key} className="hover:bg-white/[0.03] transition-colors">
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-200 whitespace-nowrap">
                          {row.paymentId}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-300">
                          {row.email}
                        </td>
                        <td className="py-3 px-4 uppercase font-mono text-[11px] font-bold text-[#EA7C14]">
                          {row.plan}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs font-bold text-white whitespace-nowrap">
                          ₹{row.amountInr.toLocaleString("en-IN")}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-mono font-bold uppercase ${
                              row.status === "paid" || row.status === "captured"
                                ? "bg-emerald-500/15 border border-emerald-400/30 text-emerald-300"
                                : row.status === "authorized"
                                  ? "bg-amber-500/15 border border-amber-400/30 text-amber-200"
                                  : "bg-rose-500/15 border border-rose-400/30 text-rose-300"
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-mono text-[10px] text-slate-400">
                          {row.source}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-mono text-[10px] text-slate-400">
                          {formatDateTime(row.createdAt)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>

      {/* ==================== MANAGE SUBSCRIPTION MODAL ==================== */}
      {managingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0E1729] border border-white/15 shadow-2xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#EA7C14] font-bold">
                  Manage Subscription
                </span>
                <h2 className="font-display text-lg font-bold text-white mt-0.5">
                  {managingUser.name}
                </h2>
                <p className="font-mono text-[11px] text-slate-400 break-all">
                  {managingUser.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManagingUser(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSavePlan} className="space-y-4">
              <div className="space-y-2">
                <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-300 font-semibold">
                  Subscription Tier
                </label>
                <div className="grid grid-cols-3 gap-2.5">
                  {(["free", "pro", "ultra"] as PlanId[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setEditPlan(p)}
                      className={`rounded-xl border py-3 px-2 text-center transition-all cursor-pointer ${
                        editPlan === p
                          ? p === "ultra"
                            ? "bg-amber-500/20 border-amber-400 text-amber-200"
                            : p === "pro"
                              ? "bg-[#0D9488]/20 border-[#0D9488] text-[#5EEAD4]"
                              : "bg-white/15 border-white/50 text-white"
                          : "bg-[#070D19] border-white/10 text-slate-400 hover:text-white"
                      }`}
                    >
                      <div className="font-display text-sm font-bold uppercase">{p}</div>
                      <div className="font-mono text-[10px] mt-0.5 opacity-80">
                        {p === "free" ? "₹0 / 20cr" : p === "pro" ? "₹149 / 100cr" : "₹199 / 220cr"}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {editPlan !== "free" && (
                <>
                  <div className="space-y-2">
                    <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-300 font-semibold">
                      Duration Presets (Days from Today)
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {DURATION_PRESETS.map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => {
                            setEditDuration(d);
                            setEditCustomExpiry("");
                          }}
                          className={`rounded-md border px-3 py-1.5 text-xs font-mono font-semibold cursor-pointer ${
                            !editCustomExpiry && editDuration === d
                              ? "bg-[#EA7C14] border-[#EA7C14] text-white"
                              : "bg-[#070D19] border-white/15 text-slate-300 hover:text-white"
                          }`}
                        >
                          {d}d
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-300 font-semibold">
                      Or Custom Expiry Date (Optional)
                    </label>
                    <input
                      type="date"
                      value={editCustomExpiry}
                      onChange={(e) => setEditCustomExpiry(e.target.value)}
                      className="w-full rounded-lg bg-[#070D19] border border-white/15 px-3.5 py-2 text-base sm:text-xs text-white focus:outline-none focus:border-[#0D9488]"
                    />
                  </div>
                </>
              )}

              <label className="flex items-center gap-2.5 rounded-lg bg-[#070D19] border border-white/10 px-3.5 py-2.5 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editResetUsage}
                  onChange={(e) => setEditResetUsage(e.target.checked)}
                  className="accent-[#0D9488]"
                />
                <span>Reset user&apos;s current window credit usage to 0</span>
              </label>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setManagingUser(null)}
                  className="rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 px-4 py-2 text-xs font-semibold text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPlan}
                  className="rounded-lg bg-[#EA7C14] hover:bg-[#D96B08] px-5 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {savingPlan ? "Saving..." : "Save Changes Live"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== GRANT SUBSCRIPTION MODAL ==================== */}
      {grantOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0E1729] border border-white/15 shadow-2xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#2DD4BF] font-bold">
                  Grant / Create User
                </span>
                <h2 className="font-display text-lg font-bold text-white mt-0.5">
                  Grant Subscription by Email
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setGrantOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleGrantSubscription} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-300 font-semibold">
                  User Email *
                </label>
                <input
                  type="email"
                  required
                  value={grantEmail}
                  onChange={(e) => setGrantEmail(e.target.value)}
                  placeholder="researcher@university.edu"
                  className="w-full rounded-lg bg-[#070D19] border border-white/15 px-3.5 py-2.5 text-base sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#0D9488]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-300 font-semibold">
                  Display Name (Optional)
                </label>
                <input
                  type="text"
                  value={grantName}
                  onChange={(e) => setGrantName(e.target.value)}
                  placeholder="Dr. Full Name"
                  className="w-full rounded-lg bg-[#070D19] border border-white/15 px-3.5 py-2.5 text-base sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#0D9488]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-300 font-semibold">
                    Plan
                  </label>
                  <select
                    value={grantPlan}
                    onChange={(e) => setGrantPlan(e.target.value as PlanId)}
                    className="w-full rounded-lg bg-[#070D19] border border-white/15 px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#0D9488]"
                  >
                    <option value="free">Free</option>
                    <option value="pro">Pro (₹149)</option>
                    <option value="ultra">Ultra (₹199)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-300 font-semibold">
                    Duration (Days)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={grantDuration}
                    onChange={(e) => setGrantDuration(Math.max(1, Number(e.target.value) || 30))}
                    className="w-full rounded-lg bg-[#070D19] border border-white/15 px-3 py-2.5 text-base sm:text-sm text-white focus:outline-none focus:border-[#0D9488]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setGrantOpen(false)}
                  className="rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 px-4 py-2 text-xs font-semibold text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={grantLoading}
                  className="rounded-lg bg-[#0D9488] hover:bg-[#0F766E] px-5 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {grantLoading ? "Granting..." : "Grant Plan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== DELETE CONFIRM MODAL ==================== */}
      {deletingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-[#0E1729] border border-rose-500/30 shadow-2xl p-6 space-y-4">
            <div className="flex items-center gap-3 text-rose-300">
              <AlertTriangle className="h-6 w-6 shrink-0" />
              <h2 className="font-display text-base font-bold text-white">
                Delete User Account?
              </h2>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              This will permanently remove <strong className="text-white break-all">{deletingUser.email}</strong> and their usage logs from the database.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setDeletingUser(null)}
                className="rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 px-4 py-2 text-xs font-semibold text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleteLoading}
                className="rounded-lg bg-rose-600 hover:bg-rose-500 px-4 py-2 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
              >
                {deleteLoading ? "Deleting..." : "Confirm Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
