import { NextRequest, NextResponse } from "next/server";
import { getSessionUserId } from "@/lib/chetakAuth";
import { touchUserActivity } from "@/lib/chetakDb";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const uid = getSessionUserId(req);
  if (!uid) {
    return NextResponse.json(
      { ok: false },
      { status: 200, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  try {
    const lastActiveAt = await touchUserActivity(uid);
    return NextResponse.json(
      { ok: true, lastActiveAt },
      { status: 200, headers: { "Cache-Control": "no-store, private" } }
    );
  } catch {
    return NextResponse.json(
      { ok: false },
      { status: 200, headers: { "Cache-Control": "no-store, private" } }
    );
  }
}
