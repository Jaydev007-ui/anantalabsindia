import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/chetakAuth";
import { getNeuralModelInfo } from "@/lib/chetakNeural";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const authUser = await getAuthenticatedUser(req);
  const internalKey = (process.env.CHETAK_NEURAL_API_KEY || "").trim();
  const providedKey = (req.headers.get("x-neural-api-key") || "").trim();
  const hasInternalAuth = Boolean(internalKey && providedKey && providedKey === internalKey);

  if (!authUser && !hasInternalAuth) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const info = await getNeuralModelInfo();
  if (!info) {
    return NextResponse.json(
      { active: false, error: "Neural intelligence service is currently unavailable." },
      { status: 503 }
    );
  }
  return NextResponse.json(info, { status: 200 });
}
