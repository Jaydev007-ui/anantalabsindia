import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { getCookieOptions, resolveSafeReturnUrl } from "@/lib/chetakAuth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || "").trim();

  if (!clientId || !clientSecret) {
    const fallbackUrl = new URL("/chetak?auth_error=google_not_configured", req.nextUrl.origin);
    return NextResponse.redirect(fallbackUrl);
  }

  const origin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || req.nextUrl.origin;
  const redirectUri =
    (process.env.GOOGLE_REDIRECT_URI || "").trim() || `${origin}/api/chetak/auth/google/callback`;

  const requestedReturn = req.nextUrl.searchParams.get("next") || req.headers.get("referer");
  const safeReturnUrl = resolveSafeReturnUrl(requestedReturn, req, "/chetak");

  const state = crypto.randomBytes(16).toString("hex");
  const googleAuthUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  googleAuthUrl.searchParams.set("client_id", clientId);
  googleAuthUrl.searchParams.set("redirect_uri", redirectUri);
  googleAuthUrl.searchParams.set("response_type", "code");
  googleAuthUrl.searchParams.set("scope", "openid email profile");
  googleAuthUrl.searchParams.set("access_type", "online");
  googleAuthUrl.searchParams.set("prompt", "select_account");
  googleAuthUrl.searchParams.set("state", state);

  const res = NextResponse.redirect(googleAuthUrl);
  const opts = getCookieOptions(req, 60 * 10);
  res.cookies.set("chetak_oauth_state", state, opts);
  res.cookies.set("chetak_oauth_return", safeReturnUrl, opts);
  return res;
}
