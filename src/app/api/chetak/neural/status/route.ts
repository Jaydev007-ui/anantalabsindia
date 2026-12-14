import { NextResponse } from "next/server";
import { getNeuralServiceStatus } from "@/lib/chetakNeural";

export const dynamic = "force-dynamic";

export async function GET() {
  const status = await getNeuralServiceStatus();
  return NextResponse.json(status, { status: 200 });
}
