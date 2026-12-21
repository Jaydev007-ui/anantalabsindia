import { NextRequest, NextResponse } from "next/server";
import { getUserUsageSummary, hasPersistentChetakDb } from "@/lib/chetakDb";
import { getAuthenticatedUser, readSignedUsageCookie, setSessionCookie, toPublicUser } from "@/lib/chetakAuth";
import { getGuestDailyLimit } from "@/lib/chetakPlans";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const googleEnabled = Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()
  );
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json(
      {
        authenticated: false,
        user: null,
        usage: null,
        googleEnabled,
        guestLimit: getGuestDailyLimit(),
      },
      { status: 200, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const dbUsage = await getUserUsageSummary(user);
  const cookieCount = readSignedUsageCookie(req, `user:${user.id}`, dbUsage.windowKey);
  const used = hasPersistentChetakDb() ? dbUsage.used : Math.max(dbUsage.used, cookieCount);
  const limit = dbUsage.limit;

  const res = NextResponse.json(
    {
      authenticated: true,
      user: toPublicUser(user),
      usage: {
        ...dbUsage,
        used,
        remaining: dbUsage.unlimited ? 999999 : Math.max(0, limit - used),
        unlimited: Boolean(dbUsage.unlimited),
      },
      googleEnabled,
    },
    { status: 200, headers: { "Cache-Control": "no-store, private" } }
  );
  // Sliding 30-day session refresh + seamless migration to shared parent-domain cookie
  setSessionCookie(res, user, req);
  return res;
}
