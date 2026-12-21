import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/chetakAuth";

export const dynamic = "force-dynamic";

const CHETAK_API_URL = (process.env.CHETAK_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const CHETAK_API_KEY = process.env.ANANTA_API_KEY || "";

export async function POST(req: NextRequest) {
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json(
      {
        code: "AUTH_REQUIRED",
        error: "Please sign in to your Chetak account to continue.",
        requiresAuth: true,
      },
      { status: 401 }
    );
  }
  try {
    const body = await req.json();
    const text = String(body?.text || "").slice(0, 8000);
    if (!text.trim()) {
      return NextResponse.json({ total_equations_detected: 0, valid_syntax_count: 0, mathematically_correct_count: 0 });
    }

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (CHETAK_API_KEY) headers["X-API-Key"] = CHETAK_API_KEY;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);

    const res = await fetch(`${CHETAK_API_URL}/v1/verify_math`, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({ text }),
    });
    clearTimeout(timeout);

    if (!res.ok) {
      return NextResponse.json({ total_equations_detected: 0, valid_syntax_count: 0, mathematically_correct_count: 0 });
    }

    const audit = await res.json();
    return NextResponse.json(audit, { status: 200 });
  } catch {
    return NextResponse.json({ total_equations_detected: 0, valid_syntax_count: 0, mathematically_correct_count: 0 });
  }
}
