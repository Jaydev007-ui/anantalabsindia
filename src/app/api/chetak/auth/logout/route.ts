import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/chetakAuth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const res = NextResponse.json(
    { ok: true },
    { status: 200, headers: { "Cache-Control": "no-store, private" } }
  );
  clearSessionCookie(res, req);
  return res;
}
