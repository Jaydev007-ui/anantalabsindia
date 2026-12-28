import { NextRequest, NextResponse } from "next/server";
import {
  AgentStepEvent,
  buildQ1SystemPrompt,
  formatVerifiedReferencesMarkdown,
  runMultiAgentContextGathering,
  runPlannerAgent,
} from "@/lib/chetakAgents";
import { VerifiedSource, formatSourcesForPrompt } from "@/lib/chetakWebSearch";
import { buildManuscriptPartPlan, ManuscriptPartSpec } from "@/lib/chetakChunker";
import { getAuthenticatedUser, readSignedUsageCookie, setSignedUsageCookie } from "@/lib/chetakAuth";
import {
  getDailyUsageCount,
  getTodayUtcDate,
  hasPersistentChetakDb,
  incrementDailyUsageCount,
  isUnlimitedEmail,
  touchUserActivity,
} from "@/lib/chetakDb";
import {
  getEffectivePlanId,
  getNextWindowResetIso,
  getPlanConfig,
  getUsageWindowKey,
  isResearchPaperOrReportRequest,
} from "@/lib/chetakPlans";
import {
  formatNeuralCoordinationContext,
  predictWithNeuralEngine,
  shouldInvokeNeural,
} from "@/lib/chetakNeural";
import { sanitizeNaturalPunctuation } from "@/lib/chetakPlagiarismEngine";
import {
  formatLocal05BHybridContext,
  generateLocal05BDraft,
  shouldInvokeLocal05B,
} from "@/lib/chetakLocal05B";
import { composeZeroApiGoAnswer } from "@/lib/chetakGoWebEngine";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

type Msg = { role: string; content: string };

function sseDelta(content: string): string {
  return `data: ${JSON.stringify({
    id: `chatcmpl-chetak-${Date.now()}`,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: "chetak-1.1",
    choices: [{ index: 0, delta: { content }, finish_reason: null }],
  })}\n\n`;
}

function sseAgentEvent(step: AgentStepEvent): string {
  return `data: ${JSON.stringify({ chetak_event: "agent_step", step })}\n\n`;
}

function sseSourcesEvent(sources: VerifiedSource[]): string {
  return `data: ${JSON.stringify({ chetak_event: "sources", sources })}\n\n`;
}

// `reason: "provider_busy"` = upstream AI engines are throttled (NOT the user's account credits).
function sseUsageLimitEvent(message: string): string {
  return `data: ${JSON.stringify({ chetak_event: "usage_limit", reason: "provider_busy", message })}\n\n`;
}

// Free-tier fallback providers (Groq, Cerebras, SambaNova, OpenRouter...) have small per-request
// token windows. Large PDFs make them reject with 413/429, so they receive a compacted document.
const COMPACT_GROUNDING_CHARS = 12000;

function sseCanvasEvent(title: string): string {
  return `data: ${JSON.stringify({ chetak_event: "open_canvas", title })}\n\n`;
}

function sseModeRedirectEvent(nextMode: string, nextModelTier: string, reason: string): string {
  return `data: ${JSON.stringify({
    chetak_event: "mode_redirect",
    mode: nextMode,
    model_tier: nextModelTier,
    reason,
  })}\n\n`;
}

function sseUsageUpdateEvent(usagePayload: Record<string, unknown>): string {
  return `data: ${JSON.stringify({
    chetak_event: "usage_update",
    usage: usagePayload,
  })}\n\n`;
}

function sseDiagramGateEvent(message: string): string {
  return `data: ${JSON.stringify({
    chetak_event: "diagram_gate",
    message,
  })}\n\n`;
}

function sseRequestResearchDataEvent(): string {
  return `data: ${JSON.stringify({ chetak_event: "request_research_data" })}\n\n`;
}

function sseManuscriptPlanEvent(
  parts: ManuscriptPartSpec[],
  sources: VerifiedSource[],
  title: string
): string {
  return `data: ${JSON.stringify({
    chetak_event: "manuscript_plan",
    parts,
    sources,
    title,
  })}\n\n`;
}

type PipeResult = { ok: boolean; rateLimited?: boolean; payloadTooLarge?: boolean };

/**
 * Stateful streaming filter that strips `<think>...</think>` blocks even when
 * split across arbitrary SSE chunk boundaries, while passing normal text through immediately.
 */
function createThinkTagFilter(onCleanDelta: (text: string) => void) {
  const OPEN_TAG = "<think>";
  const CLOSE_TAG = "</think>";
  let buffer = "";
  let inThink = false;

  const findPartialSuffixLen = (str: string, tag: string): number => {
    const maxLen = Math.min(str.length, tag.length - 1);
    for (let len = maxLen; len > 0; len--) {
      if (tag.startsWith(str.slice(-len))) return len;
    }
    return 0;
  };

  return {
    push(chunk: string) {
      if (!chunk) return;
      buffer += chunk;
      while (buffer.length > 0) {
        if (inThink) {
          const closeIdx = buffer.indexOf(CLOSE_TAG);
          if (closeIdx === -1) {
            const keep = findPartialSuffixLen(buffer, CLOSE_TAG);
            buffer = keep > 0 ? buffer.slice(-keep) : "";
            return;
          }
          buffer = buffer.slice(closeIdx + CLOSE_TAG.length);
          inThink = false;
        } else {
          const openIdx = buffer.indexOf(OPEN_TAG);
          if (openIdx === -1) {
            const keep = findPartialSuffixLen(buffer, OPEN_TAG);
            const emitLen = buffer.length - keep;
            if (emitLen > 0) {
              onCleanDelta(buffer.slice(0, emitLen));
              buffer = buffer.slice(emitLen);
            }
            return;
          }
          if (openIdx > 0) {
            onCleanDelta(buffer.slice(0, openIdx));
          }
          buffer = buffer.slice(openIdx + OPEN_TAG.length);
          inThink = true;
        }
      }
    },
    flush() {
      if (!inThink && buffer.length > 0) {
        onCleanDelta(buffer);
      }
      buffer = "";
      inThink = false;
    },
  };
}

function buildCompactMessages(
  messages: Msg[],
  sysPrompt: string,
  groundingText: string,
  evidenceText: string,
  maxTurns: number,
  maxGrounding: number,
  maxEvidence: number,
  allowCitations = true
): Msg[] {
  const formatted: Msg[] = [{ role: "system", content: sysPrompt }];
  const recent = messages.slice(-maxTurns);
  const compactGrounding =
    groundingText.length > maxGrounding
      ? `${groundingText.slice(0, Math.floor(maxGrounding * 0.75))}\n\n[...middle of document condensed for this engine...]\n\n${groundingText.slice(-Math.floor(maxGrounding * 0.25))}`
      : groundingText;
  const compactEvidence = evidenceText.slice(0, maxEvidence);

  recent.forEach((m, idx) => {
    let content = String(m.content || "").trim();
    if (m.role === "assistant" && content.length > 2500) {
      content = `${content.slice(0, 1700)}\n\n[...truncated for context budget...]\n\n${content.slice(-600)}`;
    }
    if (idx === recent.length - 1 && m.role === "user") {
      const extras: string[] = [];
      if (compactGrounding.trim()) {
        extras.push(`<attached_user_document>\n${compactGrounding.trim()}\n</attached_user_document>`);
      }
      if (allowCitations && compactEvidence.trim()) {
        extras.push(
          `<live_web_and_literature_evidence>\n${compactEvidence.trim()}\n</live_web_and_literature_evidence>\nUse the verified sources above to ground your answer at Q1 peer-reviewed journal depth and cite them inline as [S1], [S2], etc.`
        );
      }
      if (extras.length > 0) {
        content = `${content}\n\n${extras.join("\n\n")}`;
      }
    }
    formatted.push({ role: m.role, content });
  });

  return formatted;
}

function buildFinalMessages(
  messages: Msg[],
  sysPrompt: string,
  groundingContext: string,
  evidenceBlock: string,
  allowCitations = true
): Msg[] {
  const formatted: Msg[] = [{ role: "system", content: sysPrompt }];
  const recent = messages.slice(-14);

  recent.forEach((m, idx) => {
    let content = String(m.content || "").trim();
    if (idx === recent.length - 1 && m.role === "user") {
      const extras: string[] = [];
      if (groundingContext.trim()) {
        extras.push(`<attached_user_document>\n${groundingContext.trim().slice(0, 48000)}\n</attached_user_document>`);
      }
      if (allowCitations && evidenceBlock.trim()) {
        extras.push(
          `<live_web_and_literature_evidence>\n${evidenceBlock.trim()}\n</live_web_and_literature_evidence>\nUse the verified sources above to ground your answer at Q1 peer-reviewed journal depth and cite them inline as [S1], [S2], etc.`
        );
      }
      if (extras.length > 0) {
        content = `${content}\n\n${extras.join("\n\n")}`;
      }
    }
    formatted.push({ role: m.role, content });
  });

  return formatted;
}

// Stream helper: pipes any OpenAI-compatible SSE upstream into a controller with first-token timeout
async function pipeOpenAICompatible(
  url: string,
  apiKey: string,
  model: string,
  formattedMessages: Msg[],
  maxTokens: number,
  temperature: number,
  onDelta: (text: string) => void,
  options?: { extraBody?: Record<string, unknown>; firstTokenMs?: number; firstVisibleMs?: number }
): Promise<PipeResult> {
  if (!apiKey) return { ok: false };
  const controller = new AbortController();
  let gotFirstToken = false;
  let emitted = false;
  let firstVisibleTimer: ReturnType<typeof setTimeout> | null = null;
  const thinkFilter = createThinkTagFilter((cleanText) => {
    if (cleanText.length > 0) {
      if (!emitted && firstVisibleTimer) {
        clearTimeout(firstVisibleTimer);
        firstVisibleTimer = null;
      }
      emitted = true;
      onDelta(cleanText);
    }
  });
  const firstTokenTimer = setTimeout(() => {
    if (!gotFirstToken) controller.abort();
  }, options?.firstTokenMs ?? 26000);
  if (options?.firstVisibleMs) {
    firstVisibleTimer = setTimeout(() => {
      if (!emitted) controller.abort();
    }, options.firstVisibleMs);
  }
  const clearTimers = () => {
    clearTimeout(firstTokenTimer);
    if (firstVisibleTimer) {
      clearTimeout(firstVisibleTimer);
      firstVisibleTimer = null;
    }
  };

  try {
    const res = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: formattedMessages,
        max_tokens: maxTokens,
        temperature,
        stream: true,
        ...(options?.extraBody || {}),
      }),
    });
    if (!res.ok || !res.body) {
      clearTimers();
      const errSnippet = await res.text().catch(() => "");
      console.warn("[Chetak Upstream]", model, res.status, errSnippet.slice(0, 200));
      return {
        ok: false,
        rateLimited: res.status === 429 || res.status === 402,
        payloadTooLarge: res.status === 413,
      };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";

    const processSseLine = (line: string) => {
      if (!line.startsWith("data:")) return;
      const raw = line.slice(5).trim();
      if (!raw || raw === "[DONE]") return;
      try {
        const parsed = JSON.parse(raw);
        const deltaObj = parsed?.choices?.[0]?.delta;
        const delta = deltaObj?.content;
        // Reasoning models (NVIDIA Nemotron) stream hidden "thinking" first — that proves the
        // engine is alive, so it must not trip the first-token timeout. Never shown to the user.
        if (!gotFirstToken && (deltaObj?.reasoning_content || deltaObj?.reasoning)) {
          gotFirstToken = true;
          clearTimeout(firstTokenTimer);
        }
        if (typeof delta === "string" && delta.length > 0) {
          if (!gotFirstToken) {
            gotFirstToken = true;
            clearTimeout(firstTokenTimer);
          }
          thinkFilter.push(delta);
        }
      } catch {
        // ignore partial frame
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        processSseLine(line);
      }
    }
    buf += decoder.decode();
    if (buf.trim()) {
      for (const tailLine of buf.split("\n")) {
        processSseLine(tailLine.trim());
      }
    }
    thinkFilter.flush();
    clearTimers();
    return { ok: emitted };
  } catch {
    thinkFilter.flush();
    clearTimers();
    return { ok: emitted, rateLimited: false };
  }
}

async function pipeAnthropicClaude(
  apiKey: string,
  formattedMessages: Msg[],
  maxTokens: number,
  temperature: number,
  onDelta: (text: string) => void
): Promise<PipeResult> {
  if (!apiKey) return { ok: false };
  const sysMsg = formattedMessages.find((m) => m.role === "system")?.content || "";
  const convo = formattedMessages.filter((m) => m.role === "user" || m.role === "assistant");
  const controller = new AbortController();
  let gotFirstToken = false;
  const firstTokenTimer = setTimeout(() => {
    if (!gotFirstToken) controller.abort();
  }, 26000);

  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-5",
        max_tokens: maxTokens,
        temperature,
        stream: true,
        system: sysMsg,
        messages: convo,
      }),
    });
    if (!res.ok || !res.body) {
      clearTimeout(firstTokenTimer);
      return { ok: false, rateLimited: res.status === 429 || res.status === 402 };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let emitted = false;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const raw = line.slice(5).trim();
        if (!raw || raw === "[DONE]") continue;
        try {
          const ev = JSON.parse(raw);
          const text = ev?.delta?.text;
          if (typeof text === "string" && text.length > 0) {
            if (!gotFirstToken) {
              gotFirstToken = true;
              clearTimeout(firstTokenTimer);
            }
            emitted = true;
            onDelta(text);
          }
        } catch {
          // ignore
        }
      }
    }
    clearTimeout(firstTokenTimer);
    return { ok: emitted };
  } catch {
    clearTimeout(firstTokenTimer);
    return { ok: false };
  }
}

function isLocalhostUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "::1"
    );
  } catch {
    return /127\.0\.0\.1|localhost/i.test(url);
  }
}

async function pipeGradioChetakGo(params: {
  baseUrl: string;
  apiKey: string;
  localMessages: Msg[];
  combinedContext: string;
  temperature: number;
  maxTokens: number;
  onDelta: (text: string) => void;
}): Promise<boolean> {
  const controller = new AbortController();
  let gotFirstToken = false;
  const firstTokenTimer = setTimeout(() => {
    if (!gotFirstToken) controller.abort();
  }, 60000);
  const totalTimer = setTimeout(() => controller.abort(), 160000);
  const thinkFilter = createThinkTagFilter(params.onDelta);

  const hfToken = (process.env.HF_TOKEN || "").trim();
  const gradioHeaders: Record<string, string> = { "Content-Type": "application/json" };
  if (hfToken) {
    gradioHeaders["Authorization"] = `Bearer ${hfToken}`;
  }

  try {
    const startRes = await fetch(`${params.baseUrl}/gradio_api/call/chat`, {
      method: "POST",
      headers: gradioHeaders,
      signal: controller.signal,
      body: JSON.stringify({
        data: [
          params.apiKey || "",
          JSON.stringify(params.localMessages),
          (params.combinedContext || "").slice(0, 2400),
          params.temperature,
          Math.min(params.maxTokens, 1024),
        ],
      }),
    });
    if (!startRes.ok) {
      clearTimeout(firstTokenTimer);
      clearTimeout(totalTimer);
      return false;
    }
    const startJson = (await startRes.json()) as { event_id?: string };
    const eventId = startJson?.event_id;
    if (!eventId) {
      clearTimeout(firstTokenTimer);
      clearTimeout(totalTimer);
      return false;
    }

    const sseHeaders: Record<string, string> = { Accept: "text/event-stream" };
    if (hfToken) {
      sseHeaders["Authorization"] = `Bearer ${hfToken}`;
    }
    const sseRes = await fetch(`${params.baseUrl}/gradio_api/call/chat/${encodeURIComponent(eventId)}`, {
      method: "GET",
      headers: sseHeaders,
      signal: controller.signal,
    });
    if (!sseRes.ok || !sseRes.body) {
      clearTimeout(firstTokenTimer);
      clearTimeout(totalTimer);
      return false;
    }

    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let currentEvent = "";
    let lastSent = "";
    let emitted = false;
    let failed = false;

    const processLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) {
        currentEvent = "";
        return;
      }
      if (trimmed.startsWith("event:")) {
        currentEvent = trimmed.slice(6).trim();
        if (currentEvent === "error") {
          failed = true;
        }
        return;
      }
      if (!trimmed.startsWith("data:") || failed) return;
      const raw = trimmed.slice(5).trim();
      if (!raw || raw === "null") return;
      if (currentEvent === "generating" || currentEvent === "complete") {
        try {
          const parsed = JSON.parse(raw);
          const nextText = Array.isArray(parsed) && typeof parsed[0] === "string" ? parsed[0] : "";
          if (nextText) {
            const delta = nextText.startsWith(lastSent)
              ? nextText.slice(lastSent.length)
              : nextText;
            if (delta.length > 0) {
              if (!gotFirstToken) {
                gotFirstToken = true;
                clearTimeout(firstTokenTimer);
              }
              emitted = true;
              thinkFilter.push(delta);
            }
            lastSent = nextText;
          }
        } catch {
          // ignore partial JSON
        }
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        processLine(line);
        if (failed) break;
      }
      if (failed) break;
    }
    if (!failed && buf.trim()) processLine(buf);
    thinkFilter.flush();
    clearTimeout(firstTokenTimer);
    clearTimeout(totalTimer);
    return !failed && emitted;
  } catch {
    clearTimeout(firstTokenTimer);
    clearTimeout(totalTimer);
    return false;
  }
}

async function pipeSovereignChetakGo(params: {
  sovereignUrl: string;
  apiKey?: string;
  modelName?: string;
  messages: Msg[];
  sysPrompt: string;
  webContext: string;
  groundingContext: string;
  temperature: number;
  maxTokens: number;
  onDelta: (text: string) => void;
}): Promise<boolean> {
  const baseUrl = (params.sovereignUrl || "").trim().replace(/\/$/, "");
  if (!baseUrl) return false;
  if (process.env.VERCEL === "1" && isLocalhostUrl(baseUrl)) {
    return false;
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (params.apiKey && params.apiKey.trim()) {
    const cleanKey = params.apiKey.trim();
    headers["X-API-Key"] = cleanKey;
    headers["Authorization"] = `Bearer ${cleanKey}`;
  }

  const combinedContext = [
    params.groundingContext.trim() ? params.groundingContext.trim().slice(0, 3500) : "",
    params.webContext.trim() ? `Live Open-Internet Context:\n${params.webContext.trim().slice(0, 3200)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const localMessages: Msg[] = [
    { role: "system", content: params.sysPrompt.slice(0, 4800) },
    ...params.messages.filter((m) => m.role === "user" || m.role === "assistant").slice(-8),
  ];

  // Native Gradio 6 Spaces (*.hf.space) use /gradio_api/call/chat SSE streaming.
  // Use a compact prompt & context so CPU prefill finishes in ~1-2s instead of timing out.
  if (baseUrl.includes(".hf.space")) {
    const compactSys = [
      "You are Chetak GO by Ananta Labs India — a fast, friendly, everyday all-purpose AI assistant.",
      "Answer directly, naturally, and concisely in clean Markdown. Never include a References section or [1]/[S1] citation tags.",
      "If Context is provided, use it faithfully without inventing facts.",
    ].join(" ");
    const compactGradioMessages: Msg[] = [
      { role: "system", content: compactSys },
      ...params.messages.filter((m) => m.role === "user" || m.role === "assistant").slice(-4),
    ];
    const gradioOk = await pipeGradioChetakGo({
      baseUrl,
      apiKey: (params.apiKey || "").trim(),
      localMessages: compactGradioMessages,
      combinedContext: combinedContext.slice(0, 2400),
      temperature: params.temperature,
      maxTokens: Math.min(params.maxTokens, 1024),
      onDelta: params.onDelta,
    });
    if (gradioOk) return true;
  }

  const controller = new AbortController();
  let gotFirstToken = false;
  const firstTokenTimer = setTimeout(() => {
    if (!gotFirstToken) controller.abort();
  }, 18000);
  const totalTimer = setTimeout(() => controller.abort(), 75000);
  const thinkFilter = createThinkTagFilter(params.onDelta);

  try {
    const upstream = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: (params.modelName || "chetak-go").trim(),
        messages: localMessages,
        mode: "go",
        temperature: params.temperature,
        max_tokens: Math.min(params.maxTokens, 1024),
        stream: true,
        grounding_context: combinedContext || undefined,
        verify_math: false,
      }),
    });
    if (!upstream.ok || !upstream.body) {
      clearTimeout(firstTokenTimer);
      clearTimeout(totalTimer);
      return false;
    }

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let emitted = false;

    const processLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) return;
      const raw = trimmed.slice(5).trim();
      if (!raw || raw === "[DONE]") return;
      try {
        const parsed = JSON.parse(raw);
        const delta = parsed?.choices?.[0]?.delta?.content;
        if (typeof delta === "string" && delta.length > 0) {
          if (!gotFirstToken) {
            gotFirstToken = true;
            clearTimeout(firstTokenTimer);
          }
          emitted = true;
          thinkFilter.push(delta);
        }
      } catch {
        // ignore partial JSON
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) processLine(line);
    }
    if (buf.trim()) processLine(buf);
    thinkFilter.flush();
    clearTimeout(firstTokenTimer);
    clearTimeout(totalTimer);
    return emitted;
  } catch {
    clearTimeout(firstTokenTimer);
    clearTimeout(totalTimer);
    return false;
  }
}

async function pipeLocalChetakGpu(
  apiUrl: string,
  apiKey: string,
  messages: Msg[],
  sysPrompt: string,
  mode: string,
  temperature: number,
  maxTokens: number,
  groundingContext: string,
  evidenceBlock: string,
  onDelta: (text: string) => void
): Promise<boolean> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers["X-API-Key"] = apiKey;

  // Compact verified context so the local GPU model stays focused and fast
  const combinedContext = [
    groundingContext.trim(),
    evidenceBlock ? `Verified Live Literature & Web Context:\n${evidenceBlock.slice(0, 3200)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const localMessages: Msg[] = [
    { role: "system", content: sysPrompt.slice(0, 1400) },
    ...messages.filter((m) => m.role === "user" || m.role === "assistant").slice(-8),
  ];

  try {
    const upstream = await fetch(`${apiUrl}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: "chetak-1.1",
        messages: localMessages,
        mode,
        temperature,
        max_tokens: Math.min(maxTokens, 1024),
        stream: true,
        grounding_context: combinedContext || undefined,
        verify_math: false,
      }),
    });
    if (!upstream.ok || !upstream.body) return false;

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let emitted = false;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const raw = line.slice(5).trim();
        if (!raw || raw === "[DONE]") continue;
        try {
          const parsed = JSON.parse(raw);
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta.length > 0) {
            emitted = true;
            onDelta(delta);
          }
        } catch {
          // ignore
        }
      }
    }
    return emitted;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  const CHETAK_API_URL = (process.env.CHETAK_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
  const CHETAK_API_KEY = (process.env.ANANTA_API_KEY || "").trim();
  const CHETAK_GO_SOVEREIGN_URL = (process.env.CHETAK_GO_SOVEREIGN_URL || CHETAK_API_URL).replace(/\/$/, "");
  const CHETAK_GO_SOVEREIGN_KEY = (process.env.CHETAK_GO_SOVEREIGN_KEY || CHETAK_API_KEY).trim();
  const CHETAK_SOVEREIGN_CORE_URL = (
    process.env.CHETAK_7B_CORE_URL ||
    process.env.CHETAK_GO_SOVEREIGN_URL ||
    CHETAK_API_URL
  ).replace(/\/$/, "");
  const CHETAK_SOVEREIGN_CORE_KEY = (
    process.env.CHETAK_7B_CORE_KEY ||
    process.env.CHETAK_GO_SOVEREIGN_KEY ||
    CHETAK_API_KEY
  ).trim();
  const CHETAK_GO_MODEL_NAME = (process.env.CHETAK_GO_MODEL_NAME || "chetak-go").trim();
  const PUTER_AUTH_TOKEN = (process.env.PUTER_AUTH_TOKEN || "").trim();
  const ANTHROPIC_API_KEY = (process.env.ANTHROPIC_API_KEY || "").trim();
  const GROQ_API_KEY = (process.env.GROQ_API_KEY || "").trim();
  const NVIDIA_API_KEY = (process.env.NVIDIA_API_KEY || "").trim();
  const CEREBRAS_API_KEY = (process.env.CEREBRAS_API_KEY || "").trim();
  const SAMBANOVA_API_KEY = (process.env.SAMBANOVA_API_KEY || "").trim();
  const OPENROUTER_API_KEY = (process.env.OPENROUTER_API_KEY || "").trim();
  const MISTRAL_API_KEY = (process.env.MISTRAL_API_KEY || "").trim();
  const OPENAI_API_KEY = (process.env.OPENAI_API_KEY || "").trim();

  try {
    const body = await req.json();
    const {
      messages,
      mode = "general",
      model_tier = "chetak-1.1",
      temperature = 0.25,
      max_tokens = 16384,
      stream = true,
      grounding_context = "",
      humanize = false,
      is_humanize_request = false,
      skip_diagrams = false,
      is_continuation = false,
      part_info = null,
      edit_chunk_info = null,
      primary_topic = "",
      verified_sources = null,
    } = body || {};

    if (!Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json({ error: "At least one message is required." }, { status: 400 });
    }

    const isContinuation = Boolean(is_continuation);
    const userMessages = messages.filter((m: Msg) => m.role === "user");
    const lastUserPrompt = userMessages[userMessages.length - 1]?.content || "";

    // Login is required for all tiers; once signed in, Chetak GO is 100% free & unlimited (0 credits used).
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json(
        {
          code: "AUTH_REQUIRED",
          error:
            "Please sign in to your Chetak account to use Chetak AI (Chetak GO is free & unlimited upon login; Chetak 1.1 & 1.2 use plan credits).",
          requiresAuth: true,
        },
        { status: 401 }
      );
    }

    touchUserActivity(authUser.id).catch(() => {});

    const accountKey = `user:${authUser.id}`;
    const isUserUnlimitedEmail = isUnlimitedEmail(authUser.email);
    const effectivePlan = getEffectivePlanId(authUser.plan, authUser.planExpiresAt);
    const planCfg = getPlanConfig(effectivePlan, authUser.planExpiresAt);
    const canUseChetak12 = isUserUnlimitedEmail || planCfg.allowsChetak12;

    let effectiveMode = String(mode || "general");
    let effectiveModelTier = String(model_tier || "chetak-1.1");
    let redirectedToResearch = false;

    // General GPT -> Research AI (Canvas) + Chetak 1.2 auto-redirect when user asks for a research report/paper
    if (
      effectiveMode === "general" &&
      !isContinuation &&
      !is_humanize_request &&
      !edit_chunk_info &&
      isResearchPaperOrReportRequest(String(lastUserPrompt))
    ) {
      if (!canUseChetak12) {
        return NextResponse.json(
          {
            code: "RESEARCH_SUBSCRIPTION_REQUIRED",
            error:
              "Generating research reports and publication-grade papers on Canvas via Research AI with Chetak 1.2 requires an active Pro (₹149) or Ultra (₹199) subscription. Please take a subscription to unlock this feature.",
            requiresAuth: false,
            plan: effectivePlan,
          },
          { status: 403 }
        );
      }
      effectiveMode = "research";
      if (!effectiveModelTier.startsWith("chetak-1.2")) {
        effectiveModelTier = "chetak-1.2-medium";
      }
      redirectedToResearch = true;
    }

    const isChetakGoRequest = effectiveModelTier === "chetak-go";
    const isUnlimitedAccount = isChetakGoRequest || isUserUnlimitedEmail;

    // Enforce Chetak 1.2 model access (Pro ₹149 & Ultra ₹199 plans)
    const requestingChetak12 = effectiveModelTier.startsWith("chetak-1.2");
    if (requestingChetak12 && !canUseChetak12) {
      return NextResponse.json(
        {
          code: "PLAN_UPGRADE_REQUIRED",
          error:
            "Chetak 1.2 (Low / Medium / High) is unlocked on Pro (₹149 — 100 credits / 3 hrs) and Ultra (₹199 — 220 credits / 1.5 hrs) plans.",
          requiresAuth: false,
          plan: effectivePlan,
        },
        { status: 403 }
      );
    }

    const accountCreditLimit = isUnlimitedAccount ? 999999 : planCfg.credits;
    const windowMinutes = planCfg.windowMinutes;
    const usageWindowKey = getUsageWindowKey(windowMinutes);
    const todayUtc = getTodayUtcDate();
    const persistentDb = hasPersistentChetakDb();

    let currentUsed = 0;
    if (!isChetakGoRequest && authUser) {
      const dbUsed = await getDailyUsageCount(accountKey, usageWindowKey);
      const cookieUsed = readSignedUsageCookie(req, accountKey, usageWindowKey);
      currentUsed = persistentDb ? dbUsed : Math.max(dbUsed, cookieUsed);
      if (!isContinuation && !isUnlimitedAccount && currentUsed >= accountCreditLimit) {
        const limitMsg = `You have used all ${accountCreditLimit} credits on your ${planCfg.name} plan (${planCfg.renewLabel}). Switch to free unlimited Chetak GO, or upgrade to Pro (₹149 — 100 credits / 3 hrs) / Ultra (₹199 — 220 credits / 1.5 hrs).`;
        return NextResponse.json(
          {
            code: "USAGE_LIMIT_REACHED",
            error: limitMsg,
            requiresAuth: false,
            used: currentUsed,
            limit: accountCreditLimit,
            plan: effectivePlan,
          },
          { status: 429 }
        );
      }
    }
    const nextUsed = isChetakGoRequest || isContinuation ? currentUsed : currentUsed + 1;
    const usagePayload = {
      date: todayUtc,
      windowKey: usageWindowKey,
      used: nextUsed,
      limit: accountCreditLimit,
      remaining: isUnlimitedAccount ? 999999 : Math.max(0, accountCreditLimit - nextUsed),
      plan: isUserUnlimitedEmail ? "ultra" : effectivePlan,
      planName: isChetakGoRequest ? "Free Unlimited" : isUserUnlimitedEmail ? "Unlimited" : planCfg.name,
      windowMinutes,
      renewLabel: isChetakGoRequest ? "Always free • 0 credits" : isUserUnlimitedEmail ? "No usage cap" : planCfg.renewLabel,
      nextResetAt: getNextWindowResetIso(windowMinutes),
      allowsChetak12: canUseChetak12,
      unlimited: isUnlimitedAccount,
    };

    const boundedTokens = Math.min(Math.max(Number(max_tokens) || 16384, 256), 65536);
    const turnCount = userMessages.length;
    const firstUserPrompt = String(primary_topic || userMessages[0]?.content || "").trim();
    const fullConversationText = userMessages.map((m: Msg) => String(m.content || "")).join("\n");
    const hasAttachment = Boolean(String(grounding_context || "").trim());

    const typedPartInfo = part_info as ManuscriptPartSpec | null;
    const typedEditChunk = edit_chunk_info as {
      chunkIndex: number;
      totalChunks: number;
      editInstruction: string;
    } | null;
    const precomputedSources = Array.isArray(verified_sources)
      ? (verified_sources as VerifiedSource[])
      : undefined;

    const executeSynthesis = async (
      onStep: (step: AgentStepEvent) => void,
      onSources: (sources: VerifiedSource[]) => void,
      onDelta: (text: string) => void,
      onUsageLimit: (message: string) => void,
      onOpenCanvas: (title: string) => void,
      onDiagramGate: (message: string) => void,
      onRequestResearchData: () => void,
      onManuscriptPlan: (parts: ManuscriptPartSpec[], sources: VerifiedSource[], title: string) => void
    ): Promise<{ text: string; usageLimitReached: boolean; diagramGateTriggered?: boolean }> => {
      const isSilentGoTier = effectiveModelTier === "chetak-go";
      const {
        plan,
        sources,
        journals,
        conferences,
        evidenceBlock,
        mathChecklist,
        goGuidanceBlock,
        goWebContext,
        goRankedFacts,
        goMathResult,
        goProfile,
      } =
        await runMultiAgentContextGathering({
          prompt: String(lastUserPrompt),
          primaryTopicPrompt: firstUserPrompt || String(lastUserPrompt),
          fullConversationText,
          mode: effectiveMode,
          modelTier: effectiveModelTier,
          skipDiagrams: Boolean(skip_diagrams),
          hasAttachment,
          groundingContext: String(grounding_context || ""),
          turnCount,
          humanize: Boolean(humanize),
          isHumanizeRequest: Boolean(is_humanize_request),
          partInfo: typedPartInfo,
          editChunkInfo: typedEditChunk,
          precomputedSources,
          onStep: isSilentGoTier ? () => {} : onStep,
        });

      // Gate scientific diagrams & graphs behind Chetak 1.2
      if (plan.diagramRequiresUpgrade) {
        const gateMsg =
          "Scientific images, vector diagrams, and publication-grade graphs are exclusive to Chetak 1.2. Please switch to Chetak 1.2, upgrade to Chetak 1.2 Membership, or continue generating your manuscript without diagrams.";
        onStep({
          id: "diagram_gate",
          agent: "Chetak 1.2 Visual Engine",
          status: "skipped",
          detail: "Chetak 1.2 required for diagrams & graphs",
        });
        onDiagramGate(gateMsg);
        return { text: "", usageLimitReached: false, diagramGateTriggered: true };
      }

      // If Research AI just asked requirements, signal UI to show inline Research Findings Upload box
      if (plan.taskType === "research_interview") {
        onRequestResearchData();
      }

      // Auto-decompose full papers & theses (1–100 pages) into sequential parts so AI NEVER overloads!
      let activePartInfo: ManuscriptPartSpec | null = typedPartInfo;
      if (plan.taskType === "full_scientific_paper" && !activePartInfo) {
        const parts = buildManuscriptPartPlan({
          targetPages: plan.requestedPages || 10,
          introWords: plan.requestedIntroWords || 1200,
          refCount: plan.requestedRefCount || 20,
          wantsDiagrams: plan.wantsDiagrams,
          hasUserData: plan.hasUserFindings,
        });
        const canvasTitle =
          (firstUserPrompt || String(lastUserPrompt)).slice(0, 72) || "Chetak Scientific Manuscript";
        onManuscriptPlan(parts, sources, canvasTitle);
        activePartInfo = parts[0];
      }

      // Cap each individual part / chunk safely so upstream streaming never hits Vercel's 60s timeout
      const effectiveMaxTokens = activePartInfo
        ? Math.min(Math.max(6144, Math.ceil(activePartInfo.targetWords * 2.2) + 1024), 16384)
        : typedEditChunk
        ? 16384
        : plan.requestedWords
        ? Math.min(Math.max(boundedTokens, Math.ceil(plan.requestedWords * 2.2) + 2048), 24576)
        : boundedTokens;

      const isGeneralMode = effectiveMode === "general";
      const isChetakGo = effectiveModelTier === "chetak-go";
      const isNoRefMode = isGeneralMode || isChetakGo;

      // Only emit source pills on Part 1 or primary discovery turns (never in General GPT or Chetak GO mode)
      if (!isNoRefMode && !isContinuation && sources.length > 0 && (plan.wantsReferences || plan.taskType === "find_journal_conference")) {
        onSources(sources);
      }

      // Signal the frontend to open the live Manuscript Canvas for full papers or full-doc edits
      if (plan.openCanvas && !isContinuation) {
        const canvasTitle =
          (firstUserPrompt || String(lastUserPrompt)).slice(0, 72) || "Chetak Scientific Manuscript";
        onOpenCanvas(canvasTitle);
      }

      const effectiveEvidence =
        evidenceBlock || (precomputedSources?.length ? formatSourcesForPrompt(precomputedSources) : "");

      // Hybrid Neural-LLM Coordination: invoke PyTorch MLP when helpful; skipped for Chetak GO so it remains strictly 4 agents
      let neuralGuidanceBlock = "";
      if (!isChetakGo && shouldInvokeNeural(String(lastUserPrompt), isContinuation)) {
        const neuralPred = await predictWithNeuralEngine(String(lastUserPrompt), effectiveMode, 1600);
        if (neuralPred) {
          neuralGuidanceBlock = formatNeuralCoordinationContext(neuralPred);
          onStep({
            id: "neural_engine",
            agent: "Chetak Neural Intelligence",
            status: "done",
            detail: `${neuralPred.predicted_domain} • ${neuralPred.predicted_task} (${(
              neuralPred.domain_confidence * 100
            ).toFixed(0)}%, ${neuralPred.latency_ms}ms)`,
          });
        }
      }

      const baseSysPrompt = buildQ1SystemPrompt(effectiveMode, plan, mathChecklist, Boolean(humanize), {
        partInfo: activePartInfo,
        editChunkInfo: typedEditChunk,
        goGuidanceBlock,
      });

      const isHumanizeTask = Boolean(is_humanize_request);
      const effectiveTemperature = isHumanizeTask
        ? 0.90
        : isChetakGo
        ? plan.needsMathAudit
          ? 0.25
          : 0.55
        : temperature;
      const providerTemperature = isHumanizeTask ? effectiveTemperature : temperature;

      const isChetak12 = effectiveModelTier.startsWith("chetak-1.2");
      const isLongFormRequest =
        Boolean(activePartInfo) ||
        Boolean(typedEditChunk) ||
        plan.taskType === "full_scientific_paper" ||
        Boolean(plan.requestedWords);

      const chetak12ConciseDirective =
        isChetak12 && !isLongFormRequest
          ? [
              "CHETAK 1.2 CONCISE SCIENTIFIC REFINEMENT MODE:",
              "- Refine language into crisp, direct, peer-reviewed-quality scientific answers — do NOT write overly long essays or verbose filler.",
              "- Target ~200–450 words for standard questions (concise, high-signal, complete). Never repeat the same point in both prose and bullets.",
              "- Prefer structured presentation: include clean Markdown tables (e.g., comparison tables, key parameters, or Variable Nomenclature `| Symbol | Meaning | SI Unit |`), concise bullet points, and KaTeX equations (`$$...$$` / `$...$`) wherever helpful.",
              "- If any provided sovereign draft mismatches the question's field/domain, is off-topic, or is unreliable, automatically ignore it and answer directly from your own scientific expertise.",
            ].join("\n")
          : "";

      // Stage 1 (7B Sovereign Core):
      // - Chetak 1.2: fuses live 7B ZeroGPU Space draft (22s timeout matches ~17.8s CPU->GPU load) with NVIDIA NIM.
      // - Chetak GO: skip blocking on slow ZeroGPU CPU->GPU transfers when NVIDIA Lightning is available so TTFT stays ~0.5-0.8s;
      //   still invokes local non-HF Sovereign GPU synchronously with a 1.2s cap.
      let sovereign7bGuidanceBlock = "";
      const isHfCore = CHETAK_SOVEREIGN_CORE_URL.includes(".hf.space");
      const shouldRunStage1Draft =
        (isChetak12 || (isChetakGo && (!isHfCore || !NVIDIA_API_KEY))) &&
        shouldInvokeLocal05B(String(lastUserPrompt), CHETAK_SOVEREIGN_CORE_URL, isContinuation);

      if (shouldRunStage1Draft) {
        const sovereign7b = await generateLocal05BDraft({
          apiUrl: CHETAK_SOVEREIGN_CORE_URL,
          apiKey: CHETAK_SOVEREIGN_CORE_KEY,
          prompt: String(lastUserPrompt),
          mode: effectiveMode,
          groundingContext: String(grounding_context || "").slice(0, isChetakGo ? 1500 : 3500),
          maxTokens: isChetakGo ? 120 : 180,
          timeoutMs: isChetakGo ? 1200 : isHfCore ? 22000 : 6500,
        });
        if (sovereign7b) {
          sovereign7bGuidanceBlock = formatLocal05BHybridContext(
            sovereign7b,
            isChetakGo ? "everyday" : "scientific"
          );
          const detected = sovereign7b.math_audit?.total_equations_detected ?? 0;
          const verified =
            sovereign7b.math_audit?.mathematically_correct_count ??
            sovereign7b.math_audit?.valid_syntax_count ??
            0;
          if (!isChetakGo) {
            onStep({
              id: "chetak_core",
              agent: "Chetak 1.2 • 7B Sovereign Core",
              status: "done",
              detail:
                detected > 0
                  ? `7B symbolic & domain analysis verified (${verified}/${detected} eq)`
                  : "7B domain analysis fused with Chetak 1.2",
            });
          }
        }
      }

      const sysPrompt = [
        baseSysPrompt,
        chetak12ConciseDirective,
        goWebContext
          ? `<live_open_internet_context>\n${goWebContext}\n</live_open_internet_context>`
          : "",
        isChetakGo && goMathResult
          ? `<verified_calculation>\nExpression: ${goMathResult.expression}\nExact Result: ${goMathResult.result}\nSteps: ${goMathResult.steps}\n</verified_calculation>`
          : "",
        neuralGuidanceBlock
          ? `<neural_intelligence_analysis>\n${neuralGuidanceBlock}\n</neural_intelligence_analysis>`
          : "",
        sovereign7bGuidanceBlock
          ? `<chetak_7b_sovereign_analysis>\n${sovereign7bGuidanceBlock}\n</chetak_7b_sovereign_analysis>`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");
      const evidenceForPrompt = isNoRefMode ? "" : effectiveEvidence;
      const formatted = buildFinalMessages(messages, sysPrompt, grounding_context || "", evidenceForPrompt, !isNoRefMode);
      const groundingText = String(grounding_context || "");
      // Compact payload for small-window free providers (keeps head + tail of attached document & trims long history)
      const compactFormatted = buildCompactMessages(
        messages,
        sysPrompt,
        groundingText,
        evidenceForPrompt,
        14,
        COMPACT_GROUNDING_CHARS,
        6000,
        !isNoRefMode
      );
      const ultraCompactFormatted = buildCompactMessages(
        messages,
        sysPrompt,
        groundingText,
        evidenceForPrompt,
        4,
        5000,
        2500,
        !isNoRefMode
      );

      let fullOutput = "";
      const collectDelta = (chunk: string) => {
        fullOutput += chunk;
        onDelta(chunk);
      };

      let succeeded = false;
      let anyRateLimited = false;

      // Dedicated Humanize Primary Path: Gemini 3 Flash at high natural temperature (0.90, topP 0.94)
      // Produces high burstiness, breaks stacked inline comma lists, and avoids Nemotron's flat rhythm.
      const GEMINI_API_KEY_CHAT = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
      if (!succeeded && isHumanizeTask && GEMINI_API_KEY_CHAT) {
        const geminiModels = ["gemini-3-flash-preview", "gemini-3.1-flash-lite"];
        const systemInstructionText = formatted
          .filter((m) => m.role === "system")
          .map((m) => m.content)
          .join("\n\n");
        const userContents = formatted
          .filter((m) => m.role !== "system")
          .map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
          }));
        for (const gm of geminiModels) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 45000);
          try {
            const gRes = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${gm}:generateContent?key=${GEMINI_API_KEY_CHAT}`,
              {
                method: "POST",
                signal: controller.signal,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  systemInstruction: systemInstructionText
                    ? { parts: [{ text: systemInstructionText }] }
                    : undefined,
                  contents: userContents,
                  generationConfig: {
                    maxOutputTokens: Math.min(effectiveMaxTokens, 16384),
                    temperature: effectiveTemperature,
                    topP: 0.94,
                    thinkingConfig: { thinkingBudget: 0 },
                  },
                }),
              }
            );
            clearTimeout(timer);
            if (!gRes.ok) {
              if (gRes.status === 429) anyRateLimited = true;
              continue;
            }
            const gData = await gRes.json();
            const parts = gData?.candidates?.[0]?.content?.parts;
            if (Array.isArray(parts)) {
              const rawText = parts
                .filter((p: { thought?: boolean; text?: string }) => !p?.thought && typeof p?.text === "string")
                .map((p: { text: string }) => p.text)
                .join("\n")
                .trim();
              if (rawText) {
                collectDelta(sanitizeNaturalPunctuation(rawText));
                succeeded = true;
                break;
              }
            }
          } catch {
            clearTimeout(timer);
            continue;
          }
        }
      }

      // Chetak 1.2 (Low / Medium / High) -> NVIDIA NIM Backend (fused silently with Sovereign Core, zero third-party branding on UI)
      if (!succeeded && isChetak12 && NVIDIA_API_KEY) {
        const nvidiaTierOrder: Record<string, string[]> = {
          "chetak-1.2-low": [
            "nvidia/nemotron-3.5-lightning-30b-a3b",
            "nvidia/nemotron-3.5-super-vl-120b-a12b",
          ],
          "chetak-1.2-medium": [
            "nvidia/nemotron-3.5-super-vl-120b-a12b",
            "nvidia/nemotron-3.5-lightning-30b-a3b",
          ],
          "chetak-1.2-high": [
            "nvidia/nemotron-3.5-super-vl-120b-a12b",
            "nvidia/nemotron-3.5-lightning-30b-a3b",
          ],
        };
        const chosenModels = nvidiaTierOrder[effectiveModelTier] || nvidiaTierOrder["chetak-1.2-medium"];
        // Disable hidden "thinking" across all Chetak 1.2 tiers so visible answers stream immediately (~0.5–3s).
        const standardMaxCap =
          effectiveModelTier === "chetak-1.2-low"
            ? 2400
            : effectiveModelTier === "chetak-1.2-high"
            ? 3600
            : 3000;
        const nvidiaMaxTokens = isLongFormRequest
          ? Math.min(effectiveMaxTokens, 16384)
          : Math.min(effectiveMaxTokens, standardMaxCap);
        for (const nvModel of chosenModels) {
          const isUltra = nvModel.includes("ultra");
          const res = await pipeOpenAICompatible(
            "https://integrate.api.nvidia.com/v1/chat/completions",
            NVIDIA_API_KEY,
            nvModel,
            formatted,
            nvidiaMaxTokens,
            providerTemperature,
            collectDelta,
            {
              extraBody: { chat_template_kwargs: { enable_thinking: false } },
              // Fail over rapidly if Ultra 550B is queued/degraded or emits slow hidden reasoning.
              firstTokenMs: isUltra ? 6500 : 12000,
              firstVisibleMs: isUltra ? 9000 : 15000,
            }
          );
          if (res.rateLimited) anyRateLimited = true;
          if (res.ok) { succeeded = true; break; }
        }
      }

      // Chetak GO instant path: deterministic math & unit conversions (<50ms, zero LLM round-trip)
      if (!succeeded && isChetakGo && goMathResult && !hasAttachment && !isContinuation) {
        collectDelta(
          [
            `**${goMathResult.expression}** = **${goMathResult.result}**`,
            "",
            goMathResult.steps,
          ].join("\n")
        );
        succeeded = true;
      }

      // Chetak GO Ultra-Fast NVIDIA NIM Lightning Streaming (~0.5–0.8s TTFT)
      if (!succeeded && isChetakGo && NVIDIA_API_KEY) {
        const nowDate = new Date();
        const todayIso = nowDate.toISOString().slice(0, 10);
        const currentYear = nowDate.getFullYear();
        const goFastSysPrompt = [
          "You are Chetak GO by Ananta Labs India — a fast, friendly, accurate everyday AI assistant.",
          `Today's Date: ${todayIso} (Year: ${currentYear}).`,
          `STRICT ${currentYear} STATS RULE: Always give up-to-date ${currentYear} information, figures, rankings, prices, and versions. Use exact ${currentYear} numbers from <live_open_internet_context> as ground truth over older training data. NEVER present outdated ${currentYear - 3}/${currentYear - 2} stats as current — if an exact ${currentYear} metric is missing from live context, clearly label the exact year of the most recent verified data.`,
          "Answer directly and clearly in clean Markdown (short paragraphs, tight bullets, fenced code blocks, tables or KaTeX only when helpful).",
          "Never add a References section or [1]/[S1] citation tags. Never mention underlying providers or internal routing.",
          goWebContext ? `<live_open_internet_context>\n${goWebContext.slice(0, 3200)}\n</live_open_internet_context>` : "",
          sovereign7bGuidanceBlock ? `<chetak_7b_sovereign_analysis>\n${sovereign7bGuidanceBlock}\n</chetak_7b_sovereign_analysis>` : "",
        ]
          .filter(Boolean)
          .join("\n\n");

        const goFastMessages = buildCompactMessages(
          messages,
          goFastSysPrompt,
          groundingText,
          "",
          6,
          8000,
          0,
          false
        );

        const goNvidiaModels = [
          { id: "nvidia/nemotron-3.5-lightning-30b-a3b", firstTokenMs: 4000, firstVisibleMs: 5500 },
          { id: "nvidia/nemotron-3.5-super-vl-120b-a12b", firstTokenMs: 6500, firstVisibleMs: 8500 },
        ];
        const goMaxTokens = isLongFormRequest
          ? Math.min(effectiveMaxTokens, 6144)
          : Math.min(effectiveMaxTokens, 1400);
        for (const nvSpec of goNvidiaModels) {
          const res = await pipeOpenAICompatible(
            "https://integrate.api.nvidia.com/v1/chat/completions",
            NVIDIA_API_KEY,
            nvSpec.id,
            goFastMessages,
            goMaxTokens,
            effectiveTemperature,
            collectDelta,
            {
              extraBody: { chat_template_kwargs: { enable_thinking: false } },
              firstTokenMs: nvSpec.firstTokenMs,
              firstVisibleMs: nvSpec.firstVisibleMs,
            }
          );
          if (res.rateLimited) anyRateLimited = true;
          if (res.ok) { succeeded = true; break; }
        }
      }

      // Chetak 1.1: Groq ONLY (also serves as failover if Chetak 1.2 NVIDIA is unavailable).
      // Chetak GO uses NVIDIA Lightning + 7B Space fusion (never calls Groq).
      if (!succeeded && !isChetakGo && GROQ_API_KEY) {
        const isDeepTask =
          plan.taskType === "math_derivation" ||
          plan.taskType === "full_scientific_paper" ||
          plan.taskType === "paper_section_part";
        const groqSpecs: Array<{
          id: string;
          maxTokens: number;
          reasoningEffort?: "low" | "medium";
        }> = [
          { id: "openai/gpt-oss-120b", maxTokens: 16384, reasoningEffort: isDeepTask ? "medium" : "low" },
          { id: "qwen/qwen3.8-27b", maxTokens: 16384 },
          { id: "openai/gpt-oss-20b", maxTokens: 16384, reasoningEffort: "low" },
        ];
        for (let pass = 0; pass < 2 && !succeeded; pass++) {
          if (pass > 0) {
            // Brief backoff for cold-start / transient upstream 5xx before retrying Groq once
            await new Promise((r) => setTimeout(r, 1200));
          }
          for (const spec of groqSpecs) {
            const modelMaxTokens = Math.min(effectiveMaxTokens, spec.maxTokens);
            const extraBody = spec.reasoningEffort
              ? { reasoning_effort: spec.reasoningEffort }
              : undefined;
            let res = await pipeOpenAICompatible(
              "https://api.groq.com/openai/v1/chat/completions",
              GROQ_API_KEY,
              spec.id,
              compactFormatted,
              modelMaxTokens,
              effectiveTemperature,
              collectDelta,
              { extraBody }
            );
            // If Groq rejects with HTTP 413 (TPM/payload too large), immediately retry with ultra-compact payload
            if (!res.ok && res.payloadTooLarge) {
              res = await pipeOpenAICompatible(
                "https://api.groq.com/openai/v1/chat/completions",
                GROQ_API_KEY,
                spec.id,
                ultraCompactFormatted,
                Math.min(modelMaxTokens, 8192),
                effectiveTemperature,
                collectDelta,
                { extraBody }
              );
            }
            if (res.rateLimited) anyRateLimited = true;
            if (res.ok) { succeeded = true; break; }
          }
        }
      }

      // Chetak GO Automatic Failovers (if NVIDIA NIM is unavailable):
      // 1. Direct Sovereign Chetak 7B Model (via CHETAK_GO_SOVEREIGN_URL or CHETAK_API_URL)
      // 2. Clean Zero-API Open-Internet Composer fallback if sovereign server is offline
      let goUsedSovereignModel = false;
      if (!succeeded && isChetakGo) {
        goUsedSovereignModel = await pipeSovereignChetakGo({
          sovereignUrl: CHETAK_GO_SOVEREIGN_URL,
          apiKey: CHETAK_GO_SOVEREIGN_KEY,
          modelName: CHETAK_GO_MODEL_NAME,
          messages,
          sysPrompt,
          webContext: goWebContext || "",
          groundingContext: grounding_context || "",
          temperature: effectiveTemperature,
          maxTokens: effectiveMaxTokens,
          onDelta: collectDelta,
        });
        if (goUsedSovereignModel) {
          succeeded = true;
        } else {
          const composed = composeZeroApiGoAnswer({
            prompt: String(lastUserPrompt),
            profile: goProfile,
            rankedFacts: goRankedFacts || [],
            mathResult: goMathResult || null,
            groundingContext: String(grounding_context || ""),
          });
          // Stream cleanly in natural chunks so the UI feels smooth
          const chunkSize = 48;
          for (let i = 0; i < composed.length; i += chunkSize) {
            collectDelta(composed.slice(i, i + chunkSize));
          }
          succeeded = true;
        }
      }

      // Additional fallback providers apply only to Chetak 1.2 (Chetak 1.1 is strictly Groq-only)
      // Priority 3: Silent Puter Claude Latest
      if (!succeeded && isChetak12 && PUTER_AUTH_TOKEN) {
        for (const model of ["claude-sonnet-4-5", "claude-sonnet-4", "claude-3-7-sonnet"]) {
          const res = await pipeOpenAICompatible(
            "https://api.puter.com/puterai/openai/v1/chat/completions",
            PUTER_AUTH_TOKEN,
            model,
            compactFormatted,
            Math.min(effectiveMaxTokens, 16384),
            temperature,
            collectDelta
          );
          if (res.rateLimited) anyRateLimited = true;
          if (res.ok) { succeeded = true; break; }
        }
      }

      // Priority 4: Direct Anthropic Claude Latest
      if (!succeeded && isChetak12 && ANTHROPIC_API_KEY) {
        const res = await pipeAnthropicClaude(
          ANTHROPIC_API_KEY,
          formatted,
          Math.min(effectiveMaxTokens, 16384),
          temperature,
          collectDelta
        );
        if (res.rateLimited) anyRateLimited = true;
        if (res.ok) succeeded = true;
      }

      // Priority 5: Cerebras Free Tier (1M tokens/day, ~2000 tok/s)
      if (!succeeded && isChetak12 && CEREBRAS_API_KEY) {
        const res = await pipeOpenAICompatible(
          "https://api.cerebras.ai/v1/chat/completions",
          CEREBRAS_API_KEY,
          "llama-3.3-70b",
          compactFormatted,
          Math.min(effectiveMaxTokens, 16384),
          temperature,
          collectDelta
        );
        if (res.rateLimited) anyRateLimited = true;
        if (res.ok) succeeded = true;
      }

      // Priority 6: SambaNova Free Tier (Llama 3.3 70B)
      if (!succeeded && isChetak12 && SAMBANOVA_API_KEY) {
        const res = await pipeOpenAICompatible(
          "https://api.sambanova.ai/v1/chat/completions",
          SAMBANOVA_API_KEY,
          "Meta-Llama-3.3-70B-Instruct",
          compactFormatted,
          Math.min(effectiveMaxTokens, 16384),
          temperature,
          collectDelta
        );
        if (res.rateLimited) anyRateLimited = true;
        if (res.ok) succeeded = true;
      }

      // Priority 7: OpenRouter Free Models (:free)
      if (!succeeded && isChetak12 && OPENROUTER_API_KEY) {
        for (const orModel of ["meta-llama/llama-3.3-70b-instruct:free", "deepseek/deepseek-r1:free", "qwen/qwen-2.5-72b-instruct:free"]) {
          const res = await pipeOpenAICompatible(
            "https://openrouter.ai/api/v1/chat/completions",
            OPENROUTER_API_KEY,
            orModel,
            compactFormatted,
            Math.min(effectiveMaxTokens, 16384),
            temperature,
            collectDelta
          );
          if (res.rateLimited) anyRateLimited = true;
          if (res.ok) { succeeded = true; break; }
        }
      }

      // Priority 8: Mistral Free Experiment Tier
      if (!succeeded && isChetak12 && MISTRAL_API_KEY) {
        const res = await pipeOpenAICompatible(
          "https://api.mistral.ai/v1/chat/completions",
          MISTRAL_API_KEY,
          "mistral-small-latest",
          compactFormatted,
          Math.min(effectiveMaxTokens, 16384),
          temperature,
          collectDelta
        );
        if (res.rateLimited) anyRateLimited = true;
        if (res.ok) succeeded = true;
      }

      // Priority 9: OpenAI GPT-4o
      if (!succeeded && isChetak12 && OPENAI_API_KEY) {
        const res = await pipeOpenAICompatible(
          "https://api.openai.com/v1/chat/completions",
          OPENAI_API_KEY,
          "gpt-4o",
          formatted,
          Math.min(effectiveMaxTokens, 16384),
          temperature,
          collectDelta
        );
        if (res.rateLimited) anyRateLimited = true;
        if (res.ok) succeeded = true;
      }

      // Local Sovereign Chetak GPU Engine (offline fallback for Chetak 1.2)
      if (!succeeded && isChetak12) {
        succeeded = await pipeLocalChetakGpu(
          CHETAK_API_URL,
          CHETAK_API_KEY,
          messages,
          sysPrompt,
          effectiveMode,
          temperature,
          effectiveMaxTokens,
          grounding_context || "",
          isGeneralMode ? "" : evidenceBlock,
          collectDelta
        );
      }

      // Only append References block on the final part (never in General GPT or Chetak GO mode)
      const shouldAppendReferences =
        !isNoRefMode &&
        succeeded &&
        plan.wantsReferences &&
        (!activePartInfo || activePartInfo.includeReferences) &&
        sources.length > 0 &&
        !/#{2,3}\s*(?:Verified\s+)?References/i.test(fullOutput);

      if (shouldAppendReferences) {
        const refSlice = plan.requestedRefCount ? sources.slice(0, plan.requestedRefCount) : sources;
        const refBlock = formatVerifiedReferencesMarkdown(refSlice);
        collectDelta(refBlock);
      }

      // Record personal account usage on first part/request only (Chetak GO is always free: 0 credits)
      if (succeeded && !isContinuation && !isChetakGoRequest && authUser) {
        await incrementDailyUsageCount(accountKey, usageWindowKey);
      }

      if (!succeeded && anyRateLimited) {
        const limitMsg =
          "Chetak's AI engines are under heavy load right now. This is not your account limit — your credits are untouched. Please retry in 30–60 seconds.";
        if (!isChetakGo) {
          onStep({
            id: "synthesizer",
            agent: "Scientific Synthesis Agent",
            status: "skipped",
            detail: "AI engines busy — retry shortly",
          });
        }
        onUsageLimit(limitMsg);
        return { text: "", usageLimitReached: true };
      }

      if (!isChetakGo) {
        onStep({
          id: "synthesizer",
          agent:
            plan.taskType === "full_scientific_paper" || plan.taskType === "paper_section_part"
              ? "Springer Paper Architect"
              : plan.taskType === "find_journal_conference"
              ? "Journal Matching Engine"
              : plan.taskType === "document_edit_chunk"
              ? "Manuscript Editor"
              : "Scientific Synthesis Agent",
          status: "done",
          detail: succeeded
            ? plan.taskType === "find_journal_conference"
              ? `Matched ${journals.length} journals & ${conferences.length} conferences`
              : activePartInfo
              ? `Completed Part ${activePartInfo.partIndex}/${activePartInfo.totalParts}: ${activePartInfo.title}`
              : plan.taskType === "full_scientific_paper"
              ? "Completed full Springer-format manuscript in Canvas"
              : plan.taskType === "document_edit_chunk"
              ? "Completed edited section chunk"
              : plan.taskType === "research_interview"
              ? "Ready for your paper requirements & findings"
              : "Completed synthesis"
            : "Inference engine unavailable",
        });
      }

      if (!succeeded) {
        throw new Error("Chetak AI is temporarily busy. Please try again in a moment.");
      }

      return { text: fullOutput, usageLimitReached: false };
    };

    if (!stream) {
      let capturedSources: VerifiedSource[] = [];
      const capturedSteps: AgentStepEvent[] = [];
      let limitMessage = "";
      let openedCanvasTitle = "";
      let diagramGateMessage = "";
      const result = await executeSynthesis(
        (step) => capturedSteps.push(step),
        (srcs) => {
          capturedSources = srcs;
        },
        () => {},
        (msg) => {
          limitMessage = msg;
        },
        (title) => {
          openedCanvasTitle = title;
        },
        (msg) => {
          diagramGateMessage = msg;
        },
        () => {},
        () => {}
      );
      if (result.diagramGateTriggered) {
        return NextResponse.json(
          {
            code: "DIAGRAM_REQUIRES_CHETAK_1_2",
            message: diagramGateMessage,
          },
          { status: 200 }
        );
      }
      if (result.usageLimitReached) {
        return NextResponse.json(
          { code: "ENGINE_BUSY", error: limitMessage || "Chetak's AI engines are busy. Please retry shortly." },
          { status: 503 }
        );
      }
      const finalContent = is_humanize_request
        ? sanitizeNaturalPunctuation(result.text)
        : result.text;
      const resJson = NextResponse.json({
        model: effectiveModelTier,
        mode: effectiveMode,
        redirected: redirectedToResearch,
        choices: [{ index: 0, message: { role: "assistant", content: finalContent }, finish_reason: "stop" }],
        agent_steps: capturedSteps,
        sources: capturedSources,
        open_canvas: Boolean(openedCanvasTitle),
        usage: usagePayload,
      });
      if (!isChetakGoRequest && authUser && !isContinuation && !isUnlimitedAccount && !persistentDb) {
        setSignedUsageCookie(resJson, accountKey, usageWindowKey, nextUsed, req);
      }
      return resJson;
    }

    const precheckPlan = runPlannerAgent(
      String(lastUserPrompt),
      effectiveMode,
      hasAttachment,
      turnCount,
      Boolean(is_humanize_request),
      fullConversationText,
      effectiveModelTier,
      Boolean(skip_diagrams),
      {
        primaryTopic: firstUserPrompt || String(lastUserPrompt),
        groundingContext: String(grounding_context || ""),
        partInfo: typedPartInfo,
        editChunkInfo: typedEditChunk,
      }
    );

    const encoder = new TextEncoder();
    const sseStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        // Periodic SSE comment heartbeat keeps mobile/desktop proxy connections alive during heavy multi-agent work
        const heartbeat = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(": keepalive\n\n"));
          } catch {
            // stream already closed
          }
        }, 7000);

        try {
          if (redirectedToResearch) {
            controller.enqueue(
              encoder.encode(
                sseModeRedirectEvent(effectiveMode, effectiveModelTier, "research_paper_report")
              )
            );
          }
          const res = await executeSynthesis(
            (step) => controller.enqueue(encoder.encode(sseAgentEvent(step))),
            (sources) => controller.enqueue(encoder.encode(sseSourcesEvent(sources))),
            (delta) => controller.enqueue(encoder.encode(sseDelta(delta))),
            (msg) => controller.enqueue(encoder.encode(sseUsageLimitEvent(msg))),
            (title) => controller.enqueue(encoder.encode(sseCanvasEvent(title))),
            (msg) => controller.enqueue(encoder.encode(sseDiagramGateEvent(msg))),
            () => controller.enqueue(encoder.encode(sseRequestResearchDataEvent())),
            (parts, srcs, title) => controller.enqueue(encoder.encode(sseManuscriptPlanEvent(parts, srcs, title)))
          );
          if (!res.usageLimitReached && !res.diagramGateTriggered && !isContinuation && !isChetakGoRequest && authUser) {
            controller.enqueue(encoder.encode(sseUsageUpdateEvent(usagePayload)));
          }
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : "Stream interrupted";
          controller.enqueue(encoder.encode(sseDelta(`\n\n**Notice:** ${msg}`)));
        } finally {
          clearInterval(heartbeat);
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        }
      },
    });

    const sseRes = new NextResponse(sseStream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
    if (!isChetakGoRequest && authUser && !isContinuation && !persistentDb && !isUnlimitedAccount && !precheckPlan.diagramRequiresUpgrade) {
      setSignedUsageCookie(sseRes, accountKey, usageWindowKey, nextUsed, req);
    }
    return sseRes;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Connection failed";
    return NextResponse.json(
      {
        error: "Chetak AI multi-agent engine encountered an error.",
        detail: message,
      },
      { status: 503 }
    );
  }
}
