import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const CHETAK_API_URL = (process.env.CHETAK_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");

export async function GET() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);

  try {
    const res = await fetch(`${CHETAK_API_URL}/health`, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timeout);

    if (!res.ok) {
      return NextResponse.json(
        {
          online: false,
          status: "error",
          model: "CHETAK v1.2 (ANANTA RESEARCH AI)",
          detail: `Chetak inference server returned HTTP ${res.status}`,
        },
        { status: 200 }
      );
    }

    const data = await res.json();
    return NextResponse.json(
      {
        online: Boolean(data.is_loaded),
        ...data,
      },
      { status: 200 }
    );
  } catch {
    clearTimeout(timeout);
    return NextResponse.json(
      {
        online: false,
        status: "offline",
        model: "CHETAK v1.2 (ANANTA RESEARCH AI)",
        detail: "Local CHETAK v1.2 inference service is not running. Start it with: python ananta_research_ai/service/app.py",
      },
      { status: 200 }
    );
  }
}
