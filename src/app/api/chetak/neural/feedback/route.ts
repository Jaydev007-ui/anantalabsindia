import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/chetakAuth";
import { submitNeuralFeedback } from "@/lib/chetakNeural";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json({ error: "Sign in required to submit optional feedback." }, { status: 401 });
  }

  try {
    const body = await req.json();
    if (body?.consent !== true) {
      return NextResponse.json(
        { error: "Explicit user consent (consent: true) is required." },
        { status: 400 }
      );
    }
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    const predictedDomain = typeof body?.predicted_domain === "string" ? body.predicted_domain.trim() : "";
    const predictedTask = typeof body?.predicted_task === "string" ? body.predicted_task.trim() : "";

    if (text.length < 2 || !predictedDomain || !predictedTask) {
      return NextResponse.json(
        { error: "text, predicted_domain, and predicted_task are required." },
        { status: 400 }
      );
    }

    const stored = await submitNeuralFeedback({
      text: text.slice(0, 4000),
      predicted_domain: predictedDomain.slice(0, 120),
      predicted_task: predictedTask.slice(0, 120),
      corrected_domain: typeof body?.corrected_domain === "string" ? body.corrected_domain.slice(0, 120) : null,
      corrected_task: typeof body?.corrected_task === "string" ? body.corrected_task.slice(0, 120) : null,
      helpful: Boolean(body?.helpful ?? true),
      consent: true,
      notes: typeof body?.notes === "string" ? body.notes.slice(0, 500) : "",
    });

    if (!stored) {
      return NextResponse.json(
        { ok: false, error: "Neural feedback service is currently unavailable." },
        { status: 503 }
      );
    }

    return NextResponse.json(stored, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Invalid feedback payload." }, { status: 400 });
  }
}
