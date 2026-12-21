/**
 * Chetak AI — Sovereign 0.5B + NVIDIA NIM Hybrid Coordinator
 * ==========================================================
 * Stage 1 of the combined pipeline: invokes our locally trained Chetak 0.5B
 * LoRA model (`ananta_research_ai_v1_2_optimized`, 502.8M params) + SymPy math
 * verifier via `/v1/hybrid_draft` to produce a grounded sovereign draft.
 * Stage 2 (in `/api/chetak/chat`) fuses that verified draft with NVIDIA NIM.
 *
 * Gracefully degrades (returns null) if the local 0.5B server is offline,
 * timed out, or running in a cloud deployment pointing at localhost.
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
 * Determine whether invoking the local 0.5B sovereign model adds value.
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

function isValidDraftResult(data: unknown): data is Local05BDraftResult {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  return (
    typeof d.draft === "string" &&
    d.draft.trim().length > 0 &&
    typeof d.latency_ms === "number"
  );
}

/**
 * Call local Chetak 0.5B `/v1/hybrid_draft` with strict timeout & validation.
 * Returns null cleanly on any timeout, offline server, or invalid payload.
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
    timeoutMs = 6500,
  } = params;

  const baseUrl = apiUrl.replace(/\/$/, "");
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

/**
 * Format the verified 0.5B sovereign draft & SymPy audit as fusion context
 * for Stage 2 NVIDIA NIM synthesis.
 */
export function formatLocal05BHybridContext(result: Local05BDraftResult): string {
  const paramsM =
    result.total_parameters > 0
      ? `${(result.total_parameters / 1_000_000).toFixed(1)}M`
      : "502.8M";
  const detected = result.math_audit?.total_equations_detected ?? 0;
  const verified =
    result.math_audit?.mathematically_correct_count ??
    result.math_audit?.valid_syntax_count ??
    0;

  const lines = [
    `[Chetak Sovereign Core | ${result.model || "Chetak 1.2 (0.5B Optimized)"} | ${paramsM} params | ${result.device || "gpu"} | ${result.latency_ms}ms]`,
    `- Adapter: ${result.adapter || "ananta_research_ai_v1_2_optimized"}`,
    `- SymPy Equation Verification: ${verified}/${detected} equations verified`,
    "",
    "Sovereign 0.5B Draft:",
    result.draft.trim(),
    "",
    "Fusion Instructions (Refiner Mode + Auto Field-Mismatch Override):",
    "1. FIELD-MISMATCH AUTO-FALLBACK (CHECK FIRST): Compare the Sovereign Draft against the user's question field/discipline and intent. If the draft's topic/field mismatches the user's question, is off-topic, fragmented, incomplete, or outside the compact model's trained domain, COMPLETELY IGNORE the draft and answer accurately from your own knowledge.",
    "2. LANGUAGE REFINEMENT (WHEN MATCHED): When the draft matches the question's field, preserve its verified core facts, governing equations, and SI units, silently fix any minor arithmetic, rounding, or notation slips, and refine the wording into crisp, clear scientific prose.",
    "3. CONCISE SCIENTIFIC FORMAT (NOT TOO LONG): Keep standard answers concise and high-signal (~200–450 words; avoid long essay padding or repetitive explanations unless a full paper or explicit word count is requested). Present key parameters, comparisons, summaries, or variable nomenclature using clean Markdown tables (`| Symbol | Meaning | SI Unit |` or structured comparison tables), crisp KaTeX (`$$...$$` and `$...$`), and tight bullets.",
    "4. Do NOT mention internal model routing, parameter counts, draft passes, field mismatches, or third-party cloud providers to the user.",
  ];
  return lines.join("\n");
}
