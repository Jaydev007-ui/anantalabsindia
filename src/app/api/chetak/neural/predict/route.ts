import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/chetakAuth";
import { predictWithNeuralEngine } from "@/lib/chetakNeural";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const authUser = await getAuthenticatedUser(req);
  const internalKey = (process.env.CHETAK_NEURAL_API_KEY || "").trim();
  const providedKey = (req.headers.get("x-neural-api-key") || "").trim();
  const hasInternalAuth = Boolean(internalKey && providedKey && providedKey === internalKey);

  if (!authUser && !hasInternalAuth) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    const mode = typeof body?.mode === "string" ? body.mode.slice(0, 64) : "general";

    if (text.length < 2 || text.length > 12000) {
      return NextResponse.json(
        { error: "Input text must be between 2 and 12,000 characters." },
        { status: 400 }
      );
    }

    const prediction = await predictWithNeuralEngine(text, mode, 3000);
    if (!prediction) {
      return NextResponse.json(
        { ok: false, fallback: true, error: "Neural intelligence service unavailable." },
        { status: 503 }
      );
    }

    return NextResponse.json({ ok: true, ...prediction }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
}
