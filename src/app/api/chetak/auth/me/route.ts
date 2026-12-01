import { NextRequest, NextResponse } from "next/server";
import { getTodayUtcDate, getUserUsageSummary } from "@/lib/chetakDb";
import { getAuthenticatedUser, readSignedUsageCookie, toPublicUser } from "@/lib/chetakAuth";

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
        guestLimit: Math.max(1, Number(process.env.CHETAK_GUEST_DAILY_LIMIT || "15")),
      },
      { status: 200 }
    );
  }

  const dbUsage = await getUserUsageSummary(user);
  const today = getTodayUtcDate();
  const cookieCount = readSignedUsageCookie(req, `user:${user.id}`, today);
  const used = Math.max(dbUsage.used, cookieCount);
  const limit = dbUsage.limit;

  return NextResponse.json(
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
    { status: 200 }
  );
}
