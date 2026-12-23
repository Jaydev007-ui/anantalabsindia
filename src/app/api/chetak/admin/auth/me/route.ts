import { NextRequest, NextResponse } from "next/server";
import { requireChetakAdmin } from "@/lib/chetakAdminAuth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = requireChetakAdmin(req);
  if (!session) {
    return NextResponse.json(
      { authenticated: false },
      { status: 200, headers: { "Cache-Control": "no-store, private" } }
    );
  }
  return NextResponse.json(
    { authenticated: true, username: session.username },
    { status: 200, headers: { "Cache-Control": "no-store, private" } }
  );
}
