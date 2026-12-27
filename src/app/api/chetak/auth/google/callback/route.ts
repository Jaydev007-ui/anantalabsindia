import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { findUserByEmail, upsertUser } from "@/lib/chetakDb";
import { clearCookieEverywhere, resolveSafeReturnUrl, setSessionCookie } from "@/lib/chetakAuth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const origin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || req.nextUrl.origin;
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const savedStates = req.cookies.getAll("chetak_oauth_state").map((c) => c.value);

  const returnCandidate = req.cookies.get("chetak_oauth_return")?.value;
  const safeReturnBase = resolveSafeReturnUrl(returnCandidate, req, "/chetak");
  const buildReturnUrl = (params: Record<string, string>) => {
    const target = new URL(safeReturnBase);
    for (const [k, v] of Object.entries(params)) {
      target.searchParams.set(k, v);
    }
    return target;
  };

  if (!code || !state || savedStates.length === 0 || !savedStates.includes(state)) {
    const errRes = NextResponse.redirect(buildReturnUrl({ auth_error: "google_state_invalid" }));
    clearCookieEverywhere(errRes, "chetak_oauth_state", req);
    clearCookieEverywhere(errRes, "chetak_oauth_return", req);
    return errRes;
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
      return NextResponse.redirect(buildReturnUrl({ auth_error: "google_token_failed" }));
    }

    const tokenJson = await tokenRes.json();
    const accessToken = String(tokenJson?.access_token || "");
    if (!accessToken) {
      return NextResponse.redirect(buildReturnUrl({ auth_error: "google_no_token" }));
    }

    // 2. Fetch verified user profile from Google
    const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!profileRes.ok) {
      return NextResponse.redirect(buildReturnUrl({ auth_error: "google_profile_failed" }));
    }

    const profile = await profileRes.json();
    const email = String(profile?.email || "").trim().toLowerCase();
    const name = String(profile?.name || email.split("@")[0] || "Chetak User").trim();
    const avatar = profile?.picture ? String(profile.picture) : null;
    const googleId = profile?.sub ? String(profile.sub) : null;

    if (!email) {
      return NextResponse.redirect(buildReturnUrl({ auth_error: "google_no_email" }));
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
      lastActiveAt: now,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    });

    const res = NextResponse.redirect(buildReturnUrl({ auth: "google_ok" }));
    clearCookieEverywhere(res, "chetak_oauth_state", req);
    clearCookieEverywhere(res, "chetak_oauth_return", req);
    setSessionCookie(res, user, req);
    return res;
  } catch {
    return NextResponse.redirect(buildReturnUrl({ auth_error: "google_callback_error" }));
  }
}
