import { NextRequest, NextResponse } from "next/server";
import { getUserUsageSummary } from "@/lib/chetakDb";
import { getAuthenticatedUser, toPublicUser } from "@/lib/chetakAuth";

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
        guestLimit: Math.max(1, Number(process.env.CHETAK_GUEST_DAILY_LIMIT || "5")),
      },
      { status: 200 }
    );
  }

  const usage = await getUserUsageSummary(user);
  return NextResponse.json(
    {
      authenticated: true,
      user: toPublicUser(user),
      usage,
      googleEnabled,
    },
    { status: 200 }
  );
}
