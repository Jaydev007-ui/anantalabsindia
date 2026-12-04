import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { findUserByEmail, upsertUser } from "@/lib/chetakDb";
import { setSessionCookie } from "@/lib/chetakAuth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const origin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || req.nextUrl.origin;
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const savedState = req.cookies.get("chetak_oauth_state")?.value;

  if (!code || !state || !savedState || state !== savedState) {
    return NextResponse.redirect(new URL("/chetak?auth_error=google_state_invalid", origin));
  }

  const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || "").trim();
  const redirectUri =
    (process.env.GOOGLE_REDIRECT_URI || "").trim() || `${origin}/api/chetak/auth/google/callback`;

  try {
    // 1. Exchange authorization code for Google OAuth access token
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenRes.ok) {
      return NextResponse.redirect(new URL("/chetak?auth_error=google_token_failed", origin));
    }

    const tokenJson = await tokenRes.json();
    const accessToken = String(tokenJson?.access_token || "");
    if (!accessToken) {
      return NextResponse.redirect(new URL("/chetak?auth_error=google_no_token", origin));
    }

    // 2. Fetch verified user profile from Google
    const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!profileRes.ok) {
      return NextResponse.redirect(new URL("/chetak?auth_error=google_profile_failed", origin));
    }

    const profile = await profileRes.json();
    const email = String(profile?.email || "").trim().toLowerCase();
    const name = String(profile?.name || email.split("@")[0] || "Chetak User").trim();
    const avatar = profile?.picture ? String(profile.picture) : null;
    const googleId = profile?.sub ? String(profile.sub) : null;

    if (!email) {
      return NextResponse.redirect(new URL("/chetak?auth_error=google_no_email", origin));
    }

    // 3. Upsert user in unlimited Chetak DB with their own personal usage quota
    const existing = await findUserByEmail(email);
    const now = new Date().toISOString();
    const dailyLimit = 20;

    const user = await upsertUser({
      id: existing?.id || `usr_${crypto.randomBytes(12).toString("hex")}`,
      email,
      name: existing?.name || name,
      avatar: avatar || existing?.avatar || null,
      provider: existing?.provider || "google",
      googleId: googleId || existing?.googleId || null,
      passwordHash: existing?.passwordHash || null,
      dailyLimit: existing?.dailyLimit || dailyLimit,
      plan: existing?.plan || "free",
      planExpiresAt: existing?.planExpiresAt || null,
      personalApiKeyEnc: existing?.personalApiKeyEnc || null,
      personalApiProvider: existing?.personalApiProvider || null,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    });

    const res = NextResponse.redirect(new URL("/chetak?auth=google_ok", origin));
    res.cookies.delete("chetak_oauth_state");
    setSessionCookie(res, user);
    return res;
  } catch {
    return NextResponse.redirect(new URL("/chetak?auth_error=google_callback_error", origin));
  }
}
