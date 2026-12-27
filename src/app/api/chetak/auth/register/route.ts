import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { findUserByEmail, getUserUsageSummary, upsertUser } from "@/lib/chetakDb";
import { hashPassword, setSessionCookie, toPublicUser } from "@/lib/chetakAuth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = String(body?.email || "").trim().toLowerCase();
    const password = String(body?.password || "");
    const name = String(body?.name || "").trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
    }
    if (password.length < 6) {
      return NextResponse.json({ error: "Password must be at least 6 characters." }, { status: 400 });
    }

    const existing = await findUserByEmail(email);
    if (existing) {
      return NextResponse.json({ error: "An account with this email already exists. Please sign in." }, { status: 409 });
    }

    const now = new Date().toISOString();
    const dailyLimit = 20;
    const user = await upsertUser({
      id: `usr_${crypto.randomBytes(12).toString("hex")}`,
      email,
      name: name || email.split("@")[0],
      avatar: null,
      provider: "local",
      googleId: null,
      passwordHash: hashPassword(password),
      dailyLimit,
      plan: "free",
      planExpiresAt: null,
      personalApiKeyEnc: null,
      personalApiProvider: null,
      lastActiveAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const usage = await getUserUsageSummary(user);
    const res = NextResponse.json(
      { user: toPublicUser(user), usage },
      { status: 201, headers: { "Cache-Control": "no-store, private" } }
    );
    setSessionCookie(res, user, req);
    return res;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Registration failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
