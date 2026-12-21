import { NextRequest, NextResponse } from "next/server";
import { clearAdminSessionCookie } from "@/lib/adminAuth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const res = NextResponse.json(
    { ok: true },
    { status: 200, headers: { "Cache-Control": "no-store, private" } }
  );
  clearAdminSessionCookie(res, req);
  return res;
}
