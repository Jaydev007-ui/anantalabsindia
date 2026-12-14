/**
 * Chetak AI — Hybrid Neural-LLM Model Coordinator
 * ================================================
 * Lightweight coordination layer connecting Chetak's existing LLM pipeline
 * with the PyTorch MLP Neural Intelligence Engine (`chetak_neural_engine`).
 *
 * Responsibilities:
 *  - Decide when neural inference is useful for a user request.
 *  - Call the neural service with strict timeout & output validation.
 *  - Format validated neural predictions so the LLM can interpret & explain them.
 *  - Handle offline/error states gracefully with automatic fallback to existing LLMs.
 */

export interface NeuralTopPrediction {
  label: string;
  confidence: number;
}

export interface NeuralPrediction {
  model_version: string;
  device: string;
  latency_ms: number;
  predicted_domain: string;
  domain_confidence: number;
  top_domains: NeuralTopPrediction[];
  predicted_task: string;
  task_confidence: number;
  top_tasks: NeuralTopPrediction[];
  coordination_signals: {
    prioritize_mathematical_rigor: boolean;
    prioritize_literature_grounding: boolean;
    confidence_tier: "high" | "medium" | "low";
  };
}

export interface NeuralStatusResponse {
  active: boolean;
  status: "active" | "degraded" | "offline";
  model_version: string;
  device?: string;
  cuda_available?: boolean;
  requests_served?: number;
  mean_latency_ms?: number;
  error?: string | null;
}

const NEURAL_SERVICE_URL = (process.env.CHETAK_NEURAL_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
const NEURAL_API_KEY = (process.env.CHETAK_NEURAL_API_KEY || "").trim();

function neuralHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (NEURAL_API_KEY) {
    headers["X-Neural-API-Key"] = NEURAL_API_KEY;
  }
  return headers;
}

/**
 * Determine whether neural classification adds value for a given request.
 * Skips trivial greetings or ultra-short messages to avoid unnecessary overhead.
 */
export function shouldInvokeNeural(prompt: string, isContinuation = false): boolean {
  if (isContinuation) return false;
  const cleaned = (prompt || "").trim();
  if (cleaned.length < 14) return false;
  if (/^(hi|hello|hey|thanks|thank you|ok|okay|yes|no)\b[!.?]*$/i.test(cleaned)) {
    return false;
  }
  return true;
}

function isValidPrediction(data: unknown): data is NeuralPrediction {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  return (
    typeof d.predicted_domain === "string" &&
    typeof d.domain_confidence === "number" &&
    typeof d.predicted_task === "string" &&
    typeof d.task_confidence === "number" &&
    typeof d.model_version === "string" &&
    Array.isArray(d.top_domains) &&
    Array.isArray(d.top_tasks)
  );
}

/**
 * Invoke neural inference with tight timeout and automatic graceful fallback (returns null on failure).
 */
export async function predictWithNeuralEngine(
  text: string,
  mode = "general",
  timeoutMs = 1800
): Promise<NeuralPrediction | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${NEURAL_SERVICE_URL}/neural/predict`, {
      method: "POST",
      headers: neuralHeaders(),
      signal: controller.signal,
      cache: "no-store",
      body: JSON.stringify({
        text: text.trim().slice(0, 8000),
        mode,
        top_k: 3,
      }),
    });
    clearTimeout(timer);
    if (!res.ok) return null;

    const json = await res.json();
    if (!isValidPrediction(json)) return null;
    return json;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

/**
 * Format validated neural outputs into a concise guidance block for the LLM
 * so the LLM can interpret and leverage neural signals while preserving full reasoning.
 */
export function formatNeuralCoordinationContext(pred: NeuralPrediction): string {
  const domPct = (pred.domain_confidence * 100).toFixed(1);
  const taskPct = (pred.task_confidence * 100).toFixed(1);
  const altDomains = pred.top_domains
    .slice(1)
    .map((d) => `${d.label} (${(d.confidence * 100).toFixed(1)}%)`)
    .join(", ");

  const lines = [
    `[Chetak Neural Engine ${pred.model_version} | ${pred.latency_ms} ms | confidence: ${pred.coordination_signals.confidence_tier}]`,
    `- Predicted Scientific Domain: ${pred.predicted_domain} (${domPct}%)${altDomains ? ` | Secondary: ${altDomains}` : ""}`,
    `- Predicted Research Task: ${pred.predicted_task} (${taskPct}%)`,
  ];

  if (pred.coordination_signals.prioritize_mathematical_rigor) {
    lines.push("- Coordination Guidance: Prioritize symbolic/numerical precision, explicit SI units, and dimensional verification.");
  }
  if (pred.coordination_signals.prioritize_literature_grounding) {
    lines.push("- Coordination Guidance: Prioritize source-grounded synthesis, clear separation of verified facts vs. hypotheses, and transparent limitations.");
  }
  lines.push("- Note: Treat neural classifications as auxiliary guidance; verify against the user's explicit request.");
  return lines.join("\n");
}

export async function getNeuralServiceStatus(timeoutMs = 1800): Promise<NeuralStatusResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${NEURAL_SERVICE_URL}/neural/status`, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);
    if (!res.ok) {
      return {
        active: false,
        status: "degraded",
        model_version: "unavailable",
        error: `Neural service returned HTTP ${res.status}`,
      };
    }
    const data = await res.json();
    return {
      active: Boolean(data?.active),
      status: data?.active ? "active" : "degraded",
      model_version: String(data?.model_version || "unknown"),
      device: data?.device,
      cuda_available: Boolean(data?.cuda_available),
      requests_served: Number(data?.requests_served || 0),
      mean_latency_ms: Number(data?.mean_latency_ms || 0),
      error: data?.error ?? null,
    };
  } catch {
    clearTimeout(timer);
    return {
      active: false,
      status: "offline",
      model_version: "offline",
      error: "Neural intelligence service is offline; Chetak LLM fallback active.",
    };
  }
}

export async function getNeuralModelInfo(timeoutMs = 2500): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${NEURAL_SERVICE_URL}/neural/model-info`, {
      method: "GET",
      headers: neuralHeaders(),
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    clearTimeout(timer);
    return null;
  }
}

export async function submitNeuralFeedback(payload: {
  text: string;
  predicted_domain: string;
  predicted_task: string;
  corrected_domain?: string | null;
  corrected_task?: string | null;
  helpful: boolean;
  consent: boolean;
  notes?: string;
}): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${NEURAL_SERVICE_URL}/neural/feedback`, {
      method: "POST",
      headers: neuralHeaders(),
      signal: controller.signal,
      cache: "no-store",
      body: JSON.stringify(payload),
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    clearTimeout(timer);
    return null;
  }
}
