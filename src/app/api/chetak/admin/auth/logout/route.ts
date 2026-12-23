import { NextRequest, NextResponse } from "next/server";
import { clearChetakAdminCookie } from "@/lib/chetakAdminAuth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const res = NextResponse.json(
    { ok: true },
    { status: 200, headers: { "Cache-Control": "no-store, private" } }
  );
  clearChetakAdminCookie(res, req);
  return res;
}
