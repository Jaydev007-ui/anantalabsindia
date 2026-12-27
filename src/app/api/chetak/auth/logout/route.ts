import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie, getSessionUserId } from "@/lib/chetakAuth";
import { markUserOffline } from "@/lib/chetakDb";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const uid = getSessionUserId(req);
  if (uid) {
    await markUserOffline(uid).catch(() => {});
  }
  const res = NextResponse.json(
    { ok: true },
    { status: 200, headers: { "Cache-Control": "no-store, private" } }
  );
  clearSessionCookie(res, req);
  return res;
}
