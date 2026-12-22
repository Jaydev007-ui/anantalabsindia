/**
 * Chetak AI — Sovereign 7B (CHETAK v1.3) + NVIDIA NIM Hybrid Coordinator
 * ======================================================================
 * Stage 1 of the combined pipeline: invokes our trained Chetak 1.3 (7B)
 * LoRA model (`ananta_research_ai_v1_3_7b`, ~7.78B params incl. LoRA r=64)
 * + SymPy math verifier via either:
 *   - Hugging Face ZeroGPU Space Gradio 6 API (`/gradio_api/call/hybrid_draft`), or
 *   - FastAPI Sovereign Server (`/v1/hybrid_draft`)
 * Stage 2 (in `/api/chetak/chat`) fuses that verified 7B draft with NVIDIA NIM.
 *
 * Gracefully degrades (returns null) if the 7B server is offline, timed out,
 * or running in a cloud deployment pointing at localhost.
 */

export interface Local05BMathAudit {
  total_equations_detected: number;
  valid_syntax_count: number;
  mathematically_correct_count?: number;
  verified_equalities_count?: number;
}

export interface Local05BDraftResult {
  draft: string;
  model: string;
  adapter: string;
  device: string;
  total_parameters: number;
  latency_ms: number;
  tokens_per_second: number;
  math_audit: Local05BMathAudit | null;
}

export interface Local05BDraftParams {
  apiUrl: string;
  apiKey?: string;
  prompt: string;
  mode?: string;
  groundingContext?: string;
  maxTokens?: number;
  timeoutMs?: number;
}

// Clean 7B aliases (keep legacy symbol names exported for backwards compatibility)
export type SovereignDraftResult = Local05BDraftResult;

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

/**
 * Determine whether invoking the Sovereign 7B model adds value.
 * Skips continuations, ultra-short greetings, and Vercel-to-localhost calls.
 */
export function shouldInvokeLocal05B(
  prompt: string,
  apiUrl: string,
  isContinuation = false
): boolean {
  if (isContinuation) return false;
  if (!apiUrl || !apiUrl.trim()) return false;
  if (process.env.VERCEL === "1" && isLocalhostUrl(apiUrl)) {
    return false;
  }
  const cleaned = (prompt || "").trim();
  if (cleaned.length < 8) return false;
  if (/^(hi|hello|hey|thanks|thank you|ok|okay|yes|no|bye)\b[!.?]*$/i.test(cleaned)) {
    return false;
  }
  return true;
}

export const shouldInvokeSovereign7B = shouldInvokeLocal05B;

function isValidDraftResult(data: unknown): data is Local05BDraftResult {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  return (
    typeof d.draft === "string" &&
    d.draft.trim().length > 0 &&
    typeof d.latency_ms === "number"
  );
}

async function fetchGradio7BDraft(params: {
  baseUrl: string;
  apiKey: string;
  prompt: string;
  mode: string;
  groundingContext: string;
  maxTokens: number;
  timeoutMs: number;
}): Promise<Local05BDraftResult | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  const hfToken = (process.env.HF_TOKEN || "").trim();
  const postHeaders: Record<string, string> = { "Content-Type": "application/json" };
  const sseHeaders: Record<string, string> = { Accept: "text/event-stream" };
  if (hfToken) {
    postHeaders["Authorization"] = `Bearer ${hfToken}`;
    sseHeaders["Authorization"] = `Bearer ${hfToken}`;
  }

  try {
    const startRes = await fetch(`${params.baseUrl}/gradio_api/call/hybrid_draft`, {
      method: "POST",
      headers: postHeaders,
      signal: controller.signal,
      cache: "no-store",
      body: JSON.stringify({
        data: [
          params.apiKey || "",
          params.prompt.trim().slice(0, 4000),
          params.mode || "general",
          params.groundingContext.trim().slice(0, 2500),
          Math.min(Math.max(params.maxTokens, 48), 220),
        ],
      }),
    });
    if (!startRes.ok) {
      clearTimeout(timer);
      return null;
    }
    const startJson = (await startRes.json()) as { event_id?: string };
    const eventId = startJson?.event_id;
    if (!eventId) {
      clearTimeout(timer);
      return null;
    }

    const sseRes = await fetch(
      `${params.baseUrl}/gradio_api/call/hybrid_draft/${encodeURIComponent(eventId)}`,
      {
        method: "GET",
        headers: sseHeaders,
        signal: controller.signal,
        cache: "no-store",
      }
    );
    if (!sseRes.ok || !sseRes.body) {
      clearTimeout(timer);
      return null;
    }

    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let currentEvent = "";
    let completedRaw = "";

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) {
        currentEvent = "";
        return;
      }
      if (trimmed.startsWith("event:")) {
        currentEvent = trimmed.slice(6).trim();
        return;
      }
      if (trimmed.startsWith("data:") && currentEvent === "complete") {
        completedRaw = trimmed.slice(5).trim();
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        handleLine(line);
      }
      if (completedRaw) break;
    }
    if (!completedRaw && buf.trim()) handleLine(buf);
    clearTimeout(timer);

    if (!completedRaw || completedRaw === "null") return null;
    const arr = JSON.parse(completedRaw);
    const jsonStr = Array.isArray(arr) && typeof arr[0] === "string" ? arr[0] : "";
    if (!jsonStr) return null;
    const payload = JSON.parse(jsonStr);
    return isValidDraftResult(payload) ? payload : null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

/**
 * Call Chetak 7B `/gradio_api/call/hybrid_draft` (HF Space) or `/v1/hybrid_draft` (FastAPI)
 * with strict timeout & validation. Returns null cleanly on timeout/offline/error.
 */
export async function generateLocal05BDraft(
  params: Local05BDraftParams
): Promise<Local05BDraftResult | null> {
  const {
    apiUrl,
    apiKey = "",
    prompt,
    mode = "general",
    groundingContext = "",
    maxTokens = 180,
  } = params;

  const baseUrl = apiUrl.replace(/\/$/, "");
  const isHfSpace = baseUrl.includes(".hf.space");
  const timeoutMs = params.timeoutMs ?? (isHfSpace ? 16000 : 6500);

  if (isHfSpace) {
    return fetchGradio7BDraft({
      baseUrl,
      apiKey,
      prompt,
      mode,
      groundingContext,
      maxTokens,
      timeoutMs,
    });
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey.trim()) {
    headers["X-API-Key"] = apiKey.trim();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${baseUrl}/v1/hybrid_draft`, {
      method: "POST",
      headers,
      signal: controller.signal,
      cache: "no-store",
      body: JSON.stringify({
        prompt: prompt.trim().slice(0, 4000),
        mode,
        grounding_context: groundingContext.trim()
          ? groundingContext.trim().slice(0, 3500)
          : undefined,
        max_tokens: Math.min(Math.max(maxTokens, 48), 220),
      }),
    });
    clearTimeout(timer);
    if (!res.ok) return null;

    const json = await res.json();
    if (!isValidDraftResult(json)) return null;
    return json;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

export const generateSovereign7BDraft = generateLocal05BDraft;

/**
 * Format the verified 7B sovereign draft & SymPy audit as fusion context
 * for Stage 2 NVIDIA NIM synthesis.
 */
export function formatLocal05BHybridContext(
  result: Local05BDraftResult,
  style: "scientific" | "everyday" = "scientific"
): string {
  const paramsLabel =
    result.total_parameters >= 1_000_000_000
      ? `${(result.total_parameters / 1_000_000_000).toFixed(2)}B`
      : result.total_parameters > 0
      ? `${(result.total_parameters / 1_000_000).toFixed(1)}M`
      : "7.78B";
  const detected = result.math_audit?.total_equations_detected ?? 0;
  const verified =
    result.math_audit?.mathematically_correct_count ??
    result.math_audit?.valid_syntax_count ??
    0;

  if (style === "everyday") {
    return [
      `[Chetak GO Core | ${result.model || "Chetak 1.3 (7B)"} | ${paramsLabel} params | ${result.latency_ms}ms]`,
      `- SymPy Check: ${verified}/${detected} equations verified`,
      "",
      "Sovereign 7B Draft:",
      result.draft.trim(),
      "",
      "Fast Fusion Instructions (Chetak GO Everyday Mode):",
      "1. Compare the Sovereign 7B Draft with the user's question. Keep accurate facts, equations, and helpful details; silently fix any minor errors, rounding slips, or gaps using your own knowledge.",
      "2. Respond FAST, clearly, warmly, and naturally in crisp Markdown (short paragraphs, tight bullets, code blocks, or tables only when helpful). Do NOT force rigid academic Nomenclature tables or References sections.",
      "3. Do NOT mention internal model routing, parameter counts, draft passes, or third-party cloud providers.",
    ].join("\n");
  }

  const lines = [
    `[Chetak Sovereign Core | ${result.model || "Chetak 1.3 (7B)"} | ${paramsLabel} params | ${result.device || "gpu"} | ${result.latency_ms}ms]`,
    `- Adapter: ${result.adapter || "ananta_research_ai_v1_3_7b"}`,
    `- SymPy Equation Verification: ${verified}/${detected} equations verified`,
    "",
    "Sovereign 7B Draft:",
    result.draft.trim(),
    "",
    "Fusion Instructions (Refiner Mode + Auto Field-Mismatch Override):",
    "1. FIELD-MISMATCH AUTO-FALLBACK (CHECK FIRST): Compare the Sovereign 7B Draft against the user's question field/discipline and intent. If the draft's topic/field mismatches the user's question, is off-topic, fragmented, incomplete, or contains an error, IGNORE the flawed parts and answer accurately from your own knowledge.",
    "2. LANGUAGE REFINEMENT (WHEN MATCHED): When the draft matches the question's field, preserve its verified core facts, governing equations, and SI units, silently fix any minor arithmetic, rounding, or notation slips, and refine the wording into crisp, clear scientific prose.",
    "3. CONCISE SCIENTIFIC FORMAT (NOT TOO LONG): Keep standard answers concise and high-signal (~200–450 words; avoid long essay padding or repetitive explanations unless a full paper or explicit word count is requested). Present key parameters, comparisons, summaries, or variable nomenclature using clean Markdown tables (`| Symbol | Meaning | SI Unit |` or structured comparison tables), crisp KaTeX (`$$...$$` and `$...$`), and tight bullets.",
    "4. Do NOT mention internal model routing, parameter counts, draft passes, field mismatches, or third-party cloud providers to the user.",
  ];
  return lines.join("\n");
}

export const formatSovereign7BHybridContext = formatLocal05BHybridContext;
