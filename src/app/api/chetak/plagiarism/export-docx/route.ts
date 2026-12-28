import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/chetakAuth";
import { isUnlimitedEmail } from "@/lib/chetakDb";
import { patchDocxLossless } from "@/lib/chetakDocxPreserver";
import { getEffectivePlanId, getPlanConfig } from "@/lib/chetakPlans";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

const MAX_DOCX_UPLOAD_BYTES = 25 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json(
      {
        code: "AUTH_REQUIRED",
        error: "Please sign in to export your cleaned Word document.",
        requiresAuth: true,
      },
      { status: 401 }
    );
  }

  const effectivePlan = getEffectivePlanId(authUser.plan, authUser.planExpiresAt);
  const planCfg = getPlanConfig(effectivePlan, authUser.planExpiresAt);
  if (!isUnlimitedEmail(authUser.email) && !planCfg.allowsChetak12) {
    return NextResponse.json(
      {
        code: "PLAN_UPGRADE_REQUIRED",
        error: "Lossless .docx export requires a Pro or Ultra Chetak plan.",
      },
      { status: 403 }
    );
  }

  try {
    const formData = await req.formData();
    const file = formData.get("file");
    const rewrittenMapRaw = formData.get("rewrittenMap");
    const titleRaw = String(formData.get("title") || "Manuscript").trim();

    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: "Original .docx file is required." }, { status: 400 });
    }
    if (!file.name.toLowerCase().endsWith(".docx")) {
      return NextResponse.json({ error: "Lossless export supports .docx files only." }, { status: 400 });
    }
    if (file.size > MAX_DOCX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "Uploaded .docx exceeds the 25 MB limit." }, { status: 413 });
    }

    let rewrittenMap: Record<string, string> = {};
    if (typeof rewrittenMapRaw === "string" && rewrittenMapRaw.trim()) {
      try {
        const parsed = JSON.parse(rewrittenMapRaw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed)) {
            if (typeof v === "string") rewrittenMap[k] = v;
          }
        }
      } catch {
        return NextResponse.json({ error: "Invalid rewrittenMap JSON." }, { status: 400 });
      }
    }

    const originalBuffer = Buffer.from(await file.arrayBuffer());
    const result = patchDocxLossless(originalBuffer, rewrittenMap);

    const safeSlug =
      titleRaw.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) ||
      "Manuscript";

    return new NextResponse(new Uint8Array(result.buffer), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${safeSlug}_plagiarism_free.docx"`,
        "X-Chetak-Patched-Paragraphs": String(result.patchedParagraphs),
        "X-Chetak-Skipped-Paragraphs": String(result.skippedParagraphs),
        "X-Chetak-Tables-Preserved": String(result.tablesPreserved),
        "X-Chetak-Drawings-Preserved": String(result.drawingsPreserved),
        "X-Chetak-Equations-Preserved": String(result.equationsPreserved),
      },
    });
  } catch (err: unknown) {
    console.error("[chetak-export-docx]", err);
    return NextResponse.json({ error: "Lossless .docx export failed. Please try again." }, { status: 500 });
  }
}
