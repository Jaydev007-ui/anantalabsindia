import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { clearCookieEverywhere, getCookieOptions } from "./chetakAuth";
import { getTeamMembers } from "./adminStorage";
import { JAYDEV_ADMIN, TeamMember } from "./siteContent";

export const ADMIN_SESSION_COOKIE_NAME = "ananta_admin_session";
const ADMIN_SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 days

function getAdminAuthSecret(): Buffer {
  const raw =
    process.env.ADMIN_AUTH_SECRET ||
    process.env.CHETAK_AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    "ananta-labs-admin-session-secret";
  return crypto.createHash("sha256").update(raw).digest();
}

interface AdminSessionPayload {
  id: string;
  passkey: string;
  name: string;
  email: string;
  role: TeamMember["role"];
  department: string;
  exp: number;
}

export function createAdminSessionToken(member: TeamMember): string {
  const payload: AdminSessionPayload = {
    id: member.id,
    passkey: member.passkey,
    name: member.name,
    email: member.email,
    role: member.role,
    department: member.department,
    exp: Math.floor(Date.now() / 1000) + ADMIN_SESSION_MAX_AGE_SEC,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getAdminAuthSecret()).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyAdminSessionToken(token: string | undefined | null): AdminSessionPayload | null {
  if (!token || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac("sha256", getAdminAuthSecret()).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as AdminSessionPayload;
    if (!parsed?.passkey || typeof parsed.exp !== "number") return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function setAdminSessionCookie(res: NextResponse, member: TeamMember, req?: NextRequest): void {
  const token = createAdminSessionToken(member);
  res.cookies.set(ADMIN_SESSION_COOKIE_NAME, token, getCookieOptions(req, ADMIN_SESSION_MAX_AGE_SEC));
}

export function clearAdminSessionCookie(res: NextResponse, req?: NextRequest): void {
  clearCookieEverywhere(res, ADMIN_SESSION_COOKIE_NAME, req);
}

export async function getAuthenticatedAdmin(req: NextRequest): Promise<TeamMember | null> {
  const candidates = req.cookies.getAll(ADMIN_SESSION_COOKIE_NAME);
  let payload: AdminSessionPayload | null = null;
  for (const cookie of candidates) {
    const parsed = verifyAdminSessionToken(cookie.value);
    if (parsed && (!payload || parsed.exp > payload.exp)) {
      payload = parsed;
    }
  }
  if (!payload) return null;

  if (payload.passkey === JAYDEV_ADMIN.passkey) {
    return JAYDEV_ADMIN;
  }

  try {
    const team = await getTeamMembers();
    const matched = team.find((m) => m.passkey === payload!.passkey && m.active !== false);
    if (matched) return matched;
  } catch {
    // fallback to signed cookie payload if storage is temporarily unavailable
  }

  return {
    id: payload.id,
    passkey: payload.passkey,
    name: payload.name,
    email: payload.email,
    phone: "",
    role: payload.role,
    department: payload.department,
    joinedDate: new Date().toISOString().split("T")[0],
    active: true,
    avatarColor: "#7FBFA0",
  };
}
