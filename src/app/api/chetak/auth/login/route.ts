import { NextRequest, NextResponse } from "next/server";
import { findUserByEmail, getUserUsageSummary, touchUserActivity } from "@/lib/chetakDb";
import { setSessionCookie, toPublicUser, verifyPassword } from "@/lib/chetakAuth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = String(body?.email || "").trim().toLowerCase();
    const password = String(body?.password || "");

    if (!email || !password) {
      return NextResponse.json({ error: "Email and password are required." }, { status: 400 });
    }

    const user = await findUserByEmail(email);
    if (!user) {
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    if (user.provider === "google" && !user.passwordHash) {
      return NextResponse.json(
        { error: "This account uses Google Sign-In. Please click Continue with Google." },
        { status: 400 }
      );
    }

    if (!verifyPassword(password, user.passwordHash)) {
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    await touchUserActivity(user.id, true).catch(() => {});

    const usage = await getUserUsageSummary(user);
    const res = NextResponse.json(
      { user: toPublicUser(user), usage },
      { status: 200, headers: { "Cache-Control": "no-store, private" } }
    );
    setSessionCookie(res, user, req);
    return res;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Login failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
