import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/chetakAuth";
import {
  analyzeDocumentAiAndPlagiarism,
  blendLlmAiAssessment,
} from "@/lib/chetakAiReport";
import { PlagiarismAuditReport } from "@/lib/chetakPlagiarismEngine";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function parseSources(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 20) break;
    const name = String(k || "").trim().slice(0, 80);
    const text = typeof v === "string" ? v.trim().slice(0, 25000) : "";
    if (name && text) {
      out[name] = text;
      count += 1;
    }
  }
  return out;
}

async function runGeminiForensicAiCheck(
  proseSample: string
): Promise<{ aiPct: number; signals?: string[]; summary?: string } | null> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (!apiKey || proseSample.trim().length < 80) return null;

  const systemPrompt = [
    "You are an objective AI-writing forensic reviewer.",
    "Evaluate how likely the provided text was generated or heavily rewritten by an AI model (0 = completely human, 100 = clearly AI-generated).",
    "Look closely at: stacked inline comma lists (A, B, C, and D), uniform sentence length / low burstiness, lack of personal voice, repetitive keywords, robotic summary templates, AI buzzwords, and em dashes.",
    "Return ONLY valid JSON with no markdown fences and no extra text:",
    '{"ai_pct": <number 0-100>, "signals": ["short phrase", ...], "summary": "2 plain direct sentences with no em dashes"}',
  ].join("\n");

  const models = ["gemini-3-flash-preview", "gemini-3.1-flash-lite"];
  for (const model of models) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18000);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: proseSample.slice(0, 10000) }] }],
            generationConfig: {
              maxOutputTokens: 512,
              temperature: 0.1,
              responseMimeType: "application/json",
              thinkingConfig: { thinkingBudget: 0 },
            },
          }),
        }
      );
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts;
      if (!Array.isArray(parts)) continue;
      const rawText = parts
        .filter((p: { thought?: boolean; text?: string }) => !p?.thought && typeof p?.text === "string")
        .map((p: { text: string }) => p.text)
        .join("\n")
        .trim();
      if (!rawText) continue;
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) continue;
      const parsed = JSON.parse(jsonMatch[0]) as {
        ai_pct?: unknown;
        signals?: unknown;
        summary?: unknown;
      };
      const aiPct = Number(parsed?.ai_pct);
      if (!Number.isFinite(aiPct)) continue;
      return {
        aiPct: Math.max(0, Math.min(100, aiPct)),
        signals: Array.isArray(parsed?.signals)
          ? parsed.signals.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 6)
          : undefined,
        summary: typeof parsed?.summary === "string" ? parsed.summary.trim() : undefined,
      };
    } catch {
      clearTimeout(timer);
      continue;
    }
  }
  return null;
}

export async function POST(req: NextRequest) {
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json(
      {
        code: "AUTH_REQUIRED",
        error: "Please sign in to your Chetak account to check AI content and plagiarism.",
        requiresAuth: true,
      },
      { status: 401 }
    );
  }

  try {
    const body = await req.json();
    const content = typeof body?.content === "string" ? body.content : "";
    if (!content.trim()) {
      return NextResponse.json({ error: "Document content is empty." }, { status: 400 });
    }

    const title = typeof body?.title === "string" ? body.title.trim().slice(0, 140) : "Manuscript";
    const sources = parseSources(body?.sources);
    const mode =
      body?.mode === "post_cleaning_audit" ? "post_cleaning_audit" : "standalone_check";
    const plagiarismReport =
      body?.plagiarismReport && typeof body.plagiarismReport === "object"
        ? (body.plagiarismReport as PlagiarismAuditReport)
        : null;

    let report = analyzeDocumentAiAndPlagiarism({
      title,
      content,
      mode,
      referenceSources: sources,
      plagiarismReport,
    });

    const proseSample = report.sentenceBreakdown
      .map((s) => s.text)
      .join(" ")
      .slice(0, 10000);
    const llmEval = await runGeminiForensicAiCheck(proseSample);
    if (llmEval) {
      report = blendLlmAiAssessment(report, llmEval);
    }

    return NextResponse.json({ report });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "AI & plagiarism analysis failed.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
