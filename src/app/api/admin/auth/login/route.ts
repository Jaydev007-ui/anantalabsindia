import { NextRequest, NextResponse } from "next/server";
import { getTeamMembers } from "@/lib/adminStorage";
import { setAdminSessionCookie } from "@/lib/adminAuth";
import { JAYDEV_ADMIN } from "@/lib/siteContent";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const passkey = String(body?.passkey || "").trim();

    if (!passkey) {
      return NextResponse.json(
        { success: false, error: "Please enter your passkey." },
        { status: 400, headers: { "Cache-Control": "no-store, private" } }
      );
    }

    let member = passkey === JAYDEV_ADMIN.passkey ? JAYDEV_ADMIN : null;
    if (!member) {
      const team = await getTeamMembers();
      member = team.find((m) => m.passkey === passkey && m.active !== false) || null;
    }

    if (!member) {
      return NextResponse.json(
        { success: false, error: "Invalid Passkey. Please verify your clearance credentials." },
        { status: 401, headers: { "Cache-Control": "no-store, private" } }
      );
    }

    const res = NextResponse.json(
      { success: true, user: member },
      { status: 200, headers: { "Cache-Control": "no-store, private" } }
    );
    setAdminSessionCookie(res, member, req);
    return res;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Admin login failed";
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: { "Cache-Control": "no-store, private" } }
    );
  }
}
