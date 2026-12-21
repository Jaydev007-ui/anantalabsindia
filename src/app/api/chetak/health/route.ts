import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const CHETAK_API_URL = (process.env.CHETAK_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");

export async function GET() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  const nvidiaConfigured = Boolean((process.env.NVIDIA_API_KEY || "").trim());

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
          nvidia_configured: nvidiaConfigured,
          hybrid_active: false,
          detail: `Chetak inference server returned HTTP ${res.status}`,
        },
        { status: 200 }
      );
    }

    const data = await res.json();
    const isOnline = Boolean(data.is_loaded);
    return NextResponse.json(
      {
        online: isOnline,
        nvidia_configured: nvidiaConfigured,
        hybrid_active: isOnline && nvidiaConfigured,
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
        nvidia_configured: nvidiaConfigured,
        hybrid_active: false,
        detail: "Local CHETAK v1.2 inference service is not running. Start it with: python ananta_research_ai/service/app.py",
      },
      { status: 200 }
    );
  }
}
