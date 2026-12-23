import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { clearCookieEverywhere, getCookieOptions } from "./chetakAuth";

export const CHETAK_ADMIN_COOKIE_NAME = "chetak_admin_2026_session";
const CHETAK_ADMIN_SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 7; // 7 days

export interface ChetakAdminPayload {
  sub: "chetak-admin";
  username: string;
  exp: number;
}

function getChetakAdminCredentials() {
  const username = (process.env.CHETAK_ADMIN_USERNAME || "chetak2026").trim();
  const password = (process.env.CHETAK_ADMIN_PASSWORD || "chetak@007").trim();
  return { username, password };
}

function getChetakAdminSecret(): Buffer {
  const raw =
    process.env.CHETAK_ADMIN_AUTH_SECRET ||
    process.env.CHETAK_AUTH_SECRET ||
    process.env.ADMIN_AUTH_SECRET ||
    "ananta-labs-chetak-admin-2026-secret";
  return crypto.createHash("sha256").update(raw).digest();
}

function safeEqualSha256(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function verifyChetakAdminCredentials(username: string, password: string): boolean {
  const expected = getChetakAdminCredentials();
  const uOk = safeEqualSha256(String(username || "").trim(), expected.username);
  const pOk = safeEqualSha256(String(password || "").trim(), expected.password);
  return uOk && pOk;
}

export function createChetakAdminToken(username: string): string {
  const payload: ChetakAdminPayload = {
    sub: "chetak-admin",
    username,
    exp: Math.floor(Date.now() / 1000) + CHETAK_ADMIN_SESSION_MAX_AGE_SEC,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getChetakAdminSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyChetakAdminToken(token: string | undefined | null): ChetakAdminPayload | null {
  if (!token || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getChetakAdminSecret())
    .update(encoded)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as ChetakAdminPayload;
    if (parsed?.sub !== "chetak-admin" || !parsed.username || typeof parsed.exp !== "number") {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function setChetakAdminCookie(res: NextResponse, username: string, req?: NextRequest): void {
  const token = createChetakAdminToken(username);
  res.cookies.set(CHETAK_ADMIN_COOKIE_NAME, token, getCookieOptions(req, CHETAK_ADMIN_SESSION_MAX_AGE_SEC));
}

export function clearChetakAdminCookie(res: NextResponse, req?: NextRequest): void {
  clearCookieEverywhere(res, CHETAK_ADMIN_COOKIE_NAME, req);
}

export function requireChetakAdmin(req: NextRequest): ChetakAdminPayload | null {
  const candidates = req.cookies.getAll(CHETAK_ADMIN_COOKIE_NAME);
  let best: ChetakAdminPayload | null = null;
  for (const cookie of candidates) {
    const parsed = verifyChetakAdminToken(cookie.value);
    if (parsed && (!best || parsed.exp > best.exp)) {
      best = parsed;
    }
  }
  return best;
}
