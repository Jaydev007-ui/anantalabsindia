import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/chetakAuth";
import {
  analyzeDocumentAiAndPlagiarism,
  applyPlagiarismCheckResult,
  blendLlmAiAssessment,
} from "@/lib/chetakAiReport";
import {
  PlagiarismAuditReport,
  PlagiarismChecker,
} from "@/lib/chetakPlagiarismEngine";
import { runOriginalityAnalysis } from "@/lib/originality/engine";
import { discoverOpenSourcesForDocument } from "@/lib/originality/openWebDiscovery";
import type { SourceDocument } from "@/lib/originality/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ANALYZE_RATE_LIMIT_MAX = 20;
const ANALYZE_RATE_LIMIT_WINDOW_MS = 60_000;
const analyzeRateLimitMap = new Map<string, number[]>();

function checkAnalyzeRateLimit(userId: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - ANALYZE_RATE_LIMIT_WINDOW_MS;
  const list = (analyzeRateLimitMap.get(userId) || []).filter((ts) => ts > cutoff);
  if (list.length >= ANALYZE_RATE_LIMIT_MAX) {
    const retryAfterSec = Math.max(1, Math.ceil(((list[0] ?? now) + ANALYZE_RATE_LIMIT_WINDOW_MS - now) / 1000));
    analyzeRateLimitMap.set(userId, list);
    return { allowed: false, retryAfterSec };
  }
  list.push(now);
  analyzeRateLimitMap.set(userId, list);
  return { allowed: true, retryAfterSec: 0 };
}

const MAX_REFERENCE_SOURCES = 20;
const MAX_SOURCE_CHARS = 50000;

function parseSources(raw: unknown): {
  sources: Record<string, string>;
  warnings: string[];
} {
  const sources: Record<string, string> = {};
  const warnings: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { sources, warnings };
  }
  let count = 0;
  let skipped = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const name = String(k || "").trim().slice(0, 80);
    const trimmed = typeof v === "string" ? v.trim() : "";
    if (!name || !trimmed) continue;
    if (count >= MAX_REFERENCE_SOURCES) {
      skipped += 1;
      continue;
    }
    if (trimmed.length > MAX_SOURCE_CHARS) {
      warnings.push(
        `Source "${name}" exceeded ${MAX_SOURCE_CHARS.toLocaleString()} characters and was truncated (${trimmed.length.toLocaleString()} -> ${MAX_SOURCE_CHARS.toLocaleString()} chars).`
      );
      sources[name] = trimmed.slice(0, MAX_SOURCE_CHARS);
    } else {
      sources[name] = trimmed;
    }
    count += 1;
  }
  if (skipped > 0) {
    warnings.push(
      `Only the first ${MAX_REFERENCE_SOURCES} reference sources were checked (${skipped} additional source(s) were skipped).`
    );
  }
  return { sources, warnings };
}

async function embedSentencesWithGemini(texts: string[]): Promise<number[][] | null> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (!apiKey || texts.length === 0) return null;
  if (texts.length > 240) return null;

  const CHUNK_SIZE = 90;
  const allVectors: number[][] = [];

  for (let i = 0; i < texts.length; i += CHUNK_SIZE) {
    const slice = texts.slice(i, i + CHUNK_SIZE);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents`,
        {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            requests: slice.map((t) => ({
              model: "models/gemini-embedding-001",
              content: { parts: [{ text: t.slice(0, 1500) }] },
              taskType: "SEMANTIC_SIMILARITY",
              outputDimensionality: 768,
            })),
          }),
        }
      );
      clearTimeout(timer);
      if (!res.ok) return null;
      const data = (await res.json()) as {
        embeddings?: Array<{ values?: number[] }>;
      };
      if (!Array.isArray(data?.embeddings) || data.embeddings.length !== slice.length) {
        return null;
      }
      for (const emb of data.embeddings) {
        if (!Array.isArray(emb?.values) || emb.values.length === 0) return null;
        allVectors.push(emb.values);
      }
    } catch {
      clearTimeout(timer);
      return null;
    }
  }

  return allVectors;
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
    "IMPORTANT: Do NOT penalize normal academic citations ([1], [2-5], (Author, 2024)) or required domain terminology in research/review papers as AI signals.",
    "Return ONLY valid JSON with no markdown fences and no extra text:",
    '{"ai_pct": <number 0-100>, "signals": ["short phrase", ...], "summary": "2 plain direct sentences with no em dashes"}',
  ].join("\n");

  const models = ["gemini-3-flash-preview", "gemini-3.1-flash-lite"];
  for (const model of models) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18000);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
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

  const rl = checkAnalyzeRateLimit(authUser.id);
  if (!rl.allowed) {
    return NextResponse.json(
      { code: "RATE_LIMIT", error: "Too many analysis requests. Please wait a few seconds." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  try {
    const body = await req.json();
    const content = typeof body?.content === "string" ? body.content : "";
    if (!content.trim()) {
      return NextResponse.json({ error: "Document content is empty." }, { status: 400 });
    }
    if (content.length > 250_000) {
      return NextResponse.json({ error: "Document exceeds maximum analysis length." }, { status: 400 });
    }

    const title = typeof body?.title === "string" ? body.title.trim().slice(0, 140) : "Manuscript";
    const { sources, warnings: sourceWarnings } = parseSources(body?.sources);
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

    const proseText = report.sentenceBreakdown.map((s) => s.text).join("\n");
    const proseSample = proseText.slice(0, 10000);
    const hasSources = Object.keys(sources).length > 0;
    const shouldRunChecker = !plagiarismReport && (mode === "standalone_check" || hasSources);

    const checker = shouldRunChecker
      ? new PlagiarismChecker({
          n: 5,
          exact: 0.4,
          meaning: 0.88,
          embed: embedSentencesWithGemini,
        })
      : null;

    const userSourceDocs: SourceDocument[] = Object.entries(sources).map(([name, text], idx) => ({
      id: `user_src_${idx + 1}`,
      title: name,
      sourceType: "user_text",
      retrievedAt: new Date().toISOString(),
      text,
    }));

    const shouldAutoDiscoverOpen =
      mode === "standalone_check" && body?.searchOpenRepos !== false && proseText.trim().length >= 80;

    const [llmEval, discoveryRes] = await Promise.all([
      runGeminiForensicAiCheck(proseSample),
      shouldAutoDiscoverOpen
        ? discoverOpenSourcesForDocument(proseText, {
            maxQueries: 6,
            timeBudgetMs: 20000,
            excludeQuotes: true,
          })
        : Promise.resolve(null),
    ]);

    const discoveredDocs = discoveryRes?.sources ?? [];
    const allSourceDocs: SourceDocument[] = [...userSourceDocs, ...discoveredDocs];
    const mergedSourcesRecord: Record<string, string> = { ...sources };
    for (const d of discoveredDocs) {
      if (!mergedSourcesRecord[d.title]) mergedSourcesRecord[d.title] = d.text;
    }
    const hasAnySources = allSourceDocs.length > 0;
    const shouldRunCheckerNow = !plagiarismReport && (mode === "standalone_check" || hasAnySources);
    const activeChecker = shouldRunCheckerNow
      ? new PlagiarismChecker({
          n: 5,
          exact: 0.4,
          meaning: 0.88,
          embed: embedSentencesWithGemini,
        })
      : null;

    const [plagCheck, originalityReport] = await Promise.all([
      activeChecker
        ? hasAnySources
          ? activeChecker.check(proseText, mergedSourcesRecord)
          : activeChecker.checkInternal(proseText)
        : Promise.resolve(null),
      runOriginalityAnalysis({
        title,
        documentText: content,
        sources: allSourceDocs,
        extraWarnings: [...sourceWarnings, ...(discoveryRes?.warnings ?? [])],
        config: {
          embedder: hasAnySources ? embedSentencesWithGemini : undefined,
        },
      }),
    ]);

    if (plagCheck) {
      const methodLabel = plagCheck.meaning_check
        ? "Exact 5-gram + Bridged 5-shingle + Meaning Check"
        : "Exact 5-gram + Bridged 5-shingle Check";
      const scopeLabel = hasAnySources
        ? `${methodLabel} across ${userSourceDocs.length} user source(s) and ${discoveredDocs.length} open academic/public source(s) (OpenAlex, Europe PMC, Crossref, Wikipedia; ${discoveryRes?.queriesExecuted ?? 0}/${discoveryRes?.queriesPlanned ?? 0} segment queries). Turnitin/iThenticate proprietary databases are not queried.`
        : `${methodLabel} for internal document repetition (add Reference Sources in Canvas to compare additional papers).`;
      report = applyPlagiarismCheckResult(
        report,
        plagCheck,
        scopeLabel,
        hasAnySources ? mergedSourcesRecord : undefined
      );
    }

    if (llmEval) {
      report = blendLlmAiAssessment(report, llmEval);
    }

    return NextResponse.json({
      report,
      originalityReport,
      warnings: originalityReport.warnings,
    });
  } catch (err: unknown) {
    console.error("[chetak-plagiarism-analyze]", err);
    return NextResponse.json({ error: "Analysis failed. Please try again." }, { status: 500 });
  }
}
