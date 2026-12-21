import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAdmin, setAdminSessionCookie } from "@/lib/adminAuth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await getAuthenticatedAdmin(req);
  if (!user) {
    return NextResponse.json(
      { authenticated: false, user: null },
      { status: 200, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const res = NextResponse.json(
    { authenticated: true, user },
    { status: 200, headers: { "Cache-Control": "no-store, private" } }
  );
  // Sliding 30-day session refresh
  setAdminSessionCookie(res, user, req);
  return res;
}
