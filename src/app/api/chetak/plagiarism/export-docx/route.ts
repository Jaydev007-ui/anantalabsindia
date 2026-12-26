import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/chetakAuth";
import { patchDocxLossless } from "@/lib/chetakDocxPreserver";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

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
    const msg = err instanceof Error ? err.message : "Lossless .docx export failed.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
