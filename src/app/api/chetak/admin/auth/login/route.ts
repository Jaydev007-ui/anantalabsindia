import { NextRequest, NextResponse } from "next/server";
import {
  setChetakAdminCookie,
  verifyChetakAdminCredentials,
} from "@/lib/chetakAdminAuth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const username = String(body?.username || "").trim();
    const password = String(body?.password || "");

    if (!username || !password) {
      return NextResponse.json(
        { error: "Username and password are required." },
        { status: 400, headers: { "Cache-Control": "no-store, private" } }
      );
    }

    if (!verifyChetakAdminCredentials(username, password)) {
      return NextResponse.json(
        { error: "Invalid admin credentials." },
        { status: 401, headers: { "Cache-Control": "no-store, private" } }
      );
    }

    const res = NextResponse.json(
      { authenticated: true, username },
      { status: 200, headers: { "Cache-Control": "no-store, private" } }
    );
    setChetakAdminCookie(res, username, req);
    return res;
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400, headers: { "Cache-Control": "no-store, private" } }
    );
  }
}
