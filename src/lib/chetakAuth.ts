// Chetak 1.1 — Secure Session Auth, Password Hashing & AES-256-GCM Personal Key Vault

import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { ChetakUser, findUserById, hasPersistentChetakDb, isUnlimitedEmail, upsertUser } from "./chetakDb";
import { ChetakPlanId, getEffectivePlanId, getPlanConfig } from "./chetakPlans";
import { findActiveRazorpayPlanByEmail } from "./chetakRazorpaySync";

export const SESSION_COOKIE_NAME = "chetak_session";
export const USAGE_COOKIE_NAME = "chetak_usage";
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 days

function getAuthSecret(): Buffer {
  const configured = (
    process.env.CHETAK_AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    ""
  ).trim();
  if (configured) {
    return crypto.createHash("sha256").update(configured).digest();
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "CHETAK_AUTH_SECRET must be set in production (minimum 32 random characters)."
    );
  }
  return crypto
    .createHash("sha256")
    .update("dev-only-chetak-ephemeral-session-key")
    .digest();
}

export function getDataEncryptionKey(): Buffer {
  const raw = (
    process.env.CHETAK_DATA_ENCRYPTION_KEY ||
    process.env.CHETAK_AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    ""
  ).trim();
  if (raw) {
    return crypto.createHash("sha256").update(`chetak-data-v1:${raw}`).digest();
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "CHETAK_DATA_ENCRYPTION_KEY (or CHETAK_AUTH_SECRET) must be set in production."
    );
  }
  return crypto
    .createHash("sha256")
    .update("dev-only-chetak-data-encryption-key")
    .digest();
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

// AES-256-GCM encryption for storing each user's optional personal API key securely at rest
export function encryptPersonalApiKey(plainKey: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getAuthSecret(), iv);
  const encrypted = Buffer.concat([cipher.update(plainKey.trim(), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptPersonalApiKey(encValue: string | null | undefined): string | null {
  if (!encValue) return null;
  const parts = encValue.split(".");
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], "base64url");
    const tag = Buffer.from(parts[1], "base64url");
    const data = Buffer.from(parts[2], "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", getAuthSecret(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8").trim() || null;
  } catch {
    return null;
  }
}

interface SessionPayload {
  uid: string;
  email: string;
  name?: string;
  avatar?: string | null;
  provider?: "local" | "google";
  dailyLimit?: number;
  plan?: ChetakPlanId;
  planExpiresAt?: string | null;
  exp: number;
}

export function createSessionToken(
  user: Pick<ChetakUser, "id" | "email"> &
    Partial<Pick<ChetakUser, "name" | "avatar" | "provider" | "dailyLimit" | "plan" | "planExpiresAt">>
): string {
  const effectivePlan = getEffectivePlanId(user.plan, user.planExpiresAt);
  const planCfg = getPlanConfig(effectivePlan, user.planExpiresAt);
  const payload: SessionPayload = {
    uid: user.id,
    email: user.email,
    name: user.name || user.email.split("@")[0],
    avatar: user.avatar || null,
    provider: user.provider || "local",
    dailyLimit: isUnlimitedEmail(user.email) ? 999999 : planCfg.credits,
    plan: effectivePlan,
    planExpiresAt: user.planExpiresAt || null,
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SEC,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getAuthSecret()).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac("sha256", getAuthSecret()).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SessionPayload;
    if (!parsed?.uid || typeof parsed.exp !== "number") return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function resolveSharedCookieDomain(req?: NextRequest): string | undefined {
  const configured = (process.env.CHETAK_COOKIE_DOMAIN || "").trim();
  if (configured) return configured;

  const rawHost =
    req?.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    req?.headers.get("host")?.split(",")[0]?.trim() ||
    req?.nextUrl?.hostname ||
    "";
  const hostname = rawHost.split(":")[0].trim().toLowerCase();
  if (!hostname) return undefined;
  if (hostname === "anantalabsindia.org" || hostname.endsWith(".anantalabsindia.org")) {
    return ".anantalabsindia.org";
  }
  return undefined;
}

export function isSecureCookieRequest(req?: NextRequest): boolean {
  const rawHost =
    req?.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    req?.headers.get("host")?.split(",")[0]?.trim() ||
    req?.nextUrl?.hostname ||
    "";
  const hostname = rawHost.split(":")[0].trim().toLowerCase();
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1") {
    return false;
  }

  const forwardedProto = req?.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const proto = forwardedProto || req?.nextUrl?.protocol?.replace(":", "").toLowerCase();
  if (proto === "https") return true;
  if (proto === "http") return false;
  return process.env.NODE_ENV === "production";
}

export function getCookieOptions(req?: NextRequest, maxAge?: number) {
  const domain = resolveSharedCookieDomain(req);
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isSecureCookieRequest(req),
    path: "/",
    ...(domain ? { domain } : {}),
    ...(maxAge !== undefined ? { maxAge } : {}),
  };
}

export function clearCookieEverywhere(res: NextResponse, name: string, req?: NextRequest): void {
  const secure = isSecureCookieRequest(req);
  // Clear host-only cookie via Next.js cookie store
  res.cookies.set(name, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
  });
  // Also append raw Set-Cookie to clear shared parent-domain cookie without overwriting host-only entry
  const domain = resolveSharedCookieDomain(req);
  if (domain) {
    res.headers.append(
      "Set-Cookie",
      `${name}=; Path=/; Domain=${domain}; Max-Age=0; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`
    );
  }
}

export function resolveSafeReturnUrl(candidate: string | null | undefined, req: NextRequest, fallbackPath = "/chetak"): string {
  const rawOrigin =
    req.headers.get("x-forwarded-host")
      ? `${isSecureCookieRequest(req) ? "https" : "http"}://${req.headers.get("x-forwarded-host")!.split(",")[0].trim()}`
      : req.nextUrl.origin;
  const fallback = `${rawOrigin.replace(/\/$/, "")}${fallbackPath.startsWith("/") ? fallbackPath : `/${fallbackPath}`}`;
  const trimmed = (candidate || "").trim();
  if (!trimmed) return fallback;

  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return `${rawOrigin.replace(/\/$/, "")}${trimmed}`;
  }

  try {
    const parsed = new URL(trimmed);
    const reqHostname = (
      req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
      req.headers.get("host")?.split(",")[0]?.trim() ||
      req.nextUrl.hostname ||
      ""
    )
      .split(":")[0]
      .trim()
      .toLowerCase();
    const targetHost = parsed.hostname.toLowerCase();
    const isLocal = targetHost === "localhost" || targetHost === "127.0.0.1" || targetHost === "::1";
    const allowedHost =
      targetHost === reqHostname ||
      targetHost === "anantalabsindia.org" ||
      targetHost === "www.anantalabsindia.org" ||
      targetHost === "chetak.anantalabsindia.org";
    const allowedProto = parsed.protocol === "https:" || (isLocal && parsed.protocol === "http:");
    if (allowedHost && allowedProto) {
      return parsed.toString();
    }
  } catch {
    // invalid URL -> fallback
  }
  return fallback;
}

export function setSessionCookie(
  res: NextResponse,
  user: Pick<ChetakUser, "id" | "email"> &
    Partial<Pick<ChetakUser, "name" | "avatar" | "provider" | "dailyLimit" | "plan" | "planExpiresAt">>,
  req?: NextRequest
): void {
  const token = createSessionToken(user);
  res.cookies.set(SESSION_COOKIE_NAME, token, getCookieOptions(req, SESSION_MAX_AGE_SEC));
}

export function clearSessionCookie(res: NextResponse, req?: NextRequest): void {
  clearCookieEverywhere(res, SESSION_COOKIE_NAME, req);
}

export function getSessionUserId(req: NextRequest): string | null {
  const candidates = req.cookies.getAll(SESSION_COOKIE_NAME);
  let payload: SessionPayload | null = null;
  for (const cookie of candidates) {
    const parsed = verifySessionToken(cookie.value);
    if (parsed && (!payload || parsed.exp > payload.exp)) {
      payload = parsed;
    }
  }
  return payload?.uid || null;
}

export async function getAuthenticatedUser(req: NextRequest): Promise<ChetakUser | null> {
  const candidates = req.cookies.getAll(SESSION_COOKIE_NAME);
  let payload: SessionPayload | null = null;
  for (const cookie of candidates) {
    const parsed = verifySessionToken(cookie.value);
    if (parsed && (!payload || parsed.exp > payload.exp)) {
      payload = parsed;
    }
  }
  if (!payload) return null;

  const existing = await findUserById(payload.uid);
  const cookiePlan = getEffectivePlanId(payload.plan, payload.planExpiresAt);
  const rank: Record<ChetakPlanId, number> = { free: 0, pro: 1, ultra: 2 };

  let resolvedUser: ChetakUser;
  if (existing) {
    // Always honor authoritative DB plan state when a DB record exists
    // so admin downgrades/revocations take effect immediately.
    resolvedUser = existing;
  } else {
    // Serverless cold-start resilience: re-hydrate verified user from the HMAC-signed 30-day session cookie
    const now = new Date().toISOString();
    const planCfg = getPlanConfig(cookiePlan, payload.planExpiresAt);
    resolvedUser = {
      id: payload.uid,
      email: payload.email,
      name: payload.name || payload.email.split("@")[0] || "Chetak User",
      avatar: payload.avatar || null,
      provider: payload.provider === "google" ? "google" : "local",
      googleId: null,
      passwordHash: null,
      dailyLimit: isUnlimitedEmail(payload.email) ? 999999 : planCfg.credits,
      plan: cookiePlan,
      planExpiresAt: payload.planExpiresAt || null,
      personalApiKeyEnc: null,
      personalApiProvider: null,
      createdAt: now,
      updatedAt: now,
      lastActiveAt: now,
    };
    try {
      await upsertUser(resolvedUser);
    } catch {
      // ignore read-only fs errors; signed cookie remains authoritative
    }
  }

  // Cross-device & serverless persistence: verify active Razorpay Pro/Ultra payment for this email
  if (!isUnlimitedEmail(resolvedUser.email)) {
    const currentPlan = getEffectivePlanId(resolvedUser.plan, resolvedUser.planExpiresAt);
    if (currentPlan !== "ultra") {
      const rzpPlan = await findActiveRazorpayPlanByEmail(resolvedUser.email);
      if (rzpPlan && rank[rzpPlan.plan] > rank[currentPlan]) {
        const syncedCfg = getPlanConfig(rzpPlan.plan, rzpPlan.planExpiresAt);
        resolvedUser = {
          ...resolvedUser,
          plan: rzpPlan.plan,
          planExpiresAt: rzpPlan.planExpiresAt,
          dailyLimit: syncedCfg.credits,
        };
        try {
          await upsertUser(resolvedUser);
        } catch {
          // non-fatal
        }
      }
    }
  }

  return resolvedUser;
}

export function toPublicUser(user: ChetakUser) {
  const unlimited = isUnlimitedEmail(user.email);
  const effectivePlan = getEffectivePlanId(user.plan, user.planExpiresAt);
  const planCfg = getPlanConfig(effectivePlan, user.planExpiresAt);
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatar: user.avatar || null,
    provider: user.provider,
    dailyLimit: unlimited ? 999999 : planCfg.credits,
    plan: unlimited ? ("ultra" as ChetakPlanId) : effectivePlan,
    planName: unlimited ? "Unlimited" : planCfg.name,
    allowsChetak12: unlimited || planCfg.allowsChetak12,
    planExpiresAt: user.planExpiresAt || null,
    unlimited,
    hasPersonalKey: Boolean(user.personalApiKeyEnc),
    personalApiProvider: user.personalApiProvider || null,
  };
}

interface UsageCookiePayload {
  ak: string; // accountKey (e.g. "user:usr_..." or "guest:...")
  d: string;  // YYYY-MM-DD (UTC)
  c: number;  // count used today
}

export function readSignedUsageCookie(req: NextRequest, accountKey: string, todayUtc: string): number {
  const candidates = req.cookies.getAll(USAGE_COOKIE_NAME);
  let best = 0;
  for (const cookie of candidates) {
    const token = cookie.value;
    if (!token || !token.includes(".")) continue;
    const [encoded, sig] = token.split(".");
    if (!encoded || !sig) continue;
    const expected = crypto.createHmac("sha256", getAuthSecret()).update(encoded).digest("base64url");
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) continue;
    try {
      const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as UsageCookiePayload;
      if (parsed.ak !== accountKey || parsed.d !== todayUtc) continue;
      best = Math.max(best, Math.max(0, Number(parsed.c || 0)));
    } catch {
      // skip invalid cookie entry
    }
  }
  return best;
}

export function setSignedUsageCookie(
  res: NextResponse,
  accountKey: string,
  todayUtc: string,
  count: number,
  req?: NextRequest
): void {
  const payload: UsageCookiePayload = { ak: accountKey, d: todayUtc, c: count };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getAuthSecret()).update(encoded).digest("base64url");
  res.cookies.set(USAGE_COOKIE_NAME, `${encoded}.${sig}`, getCookieOptions(req, 60 * 60 * 26));
}

interface PlagiarismJobTokenPayload {
  kind: "plag_job";
  uid: string;
  jid: string;
  maxBatches: number;
  exp: number;
}

export function createPlagiarismJobToken(userId: string, maxBatches: number): string {
  const payload: PlagiarismJobTokenPayload = {
    kind: "plag_job",
    uid: userId,
    jid: crypto.randomBytes(8).toString("hex"),
    maxBatches: Math.min(40, Math.max(1, Math.floor(maxBatches))),
    exp: Math.floor(Date.now() / 1000) + 900,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getAuthSecret()).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyPlagiarismJobToken(
  token: unknown,
  userId: string
): { jobId: string; maxBatches: number; exp: number } | null {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac("sha256", getAuthSecret()).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as PlagiarismJobTokenPayload;
    if (
      parsed?.kind !== "plag_job" ||
      parsed.uid !== userId ||
      typeof parsed.jid !== "string" ||
      !parsed.jid ||
      typeof parsed.maxBatches !== "number" ||
      !Number.isInteger(parsed.maxBatches) ||
      typeof parsed.exp !== "number" ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return { jobId: parsed.jid, maxBatches: parsed.maxBatches, exp: parsed.exp };
  } catch {
    return null;
  }
}
