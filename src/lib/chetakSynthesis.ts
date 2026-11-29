// Chetak 1.1 — Silent Scientific Language Refinement & Document Synthesis Layer
// Internal backend bridge (zero third-party UI branding).

export type ChetakMode = "general" | "research" | "document" | "math_code";

export interface SynthesisMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface PuterAIStreamPart {
  text?: string;
  delta?: { text?: string };
  message?: { content?: string | Array<{ text?: string }> };
}

interface PuterWindow extends Window {
  puter?: {
    auth?: {
      isSignedIn?: () => boolean;
    };
    ai?: {
      chat: (
        promptOrMessages: string | SynthesisMessage[],
        options?: { model?: string; stream?: boolean; temperature?: number; max_tokens?: number }
      ) => Promise<AsyncIterable<PuterAIStreamPart> | PuterAIStreamPart | string>;
    };
  };
}

// Strictly Claude latest models only (newest first)
const CLAUDE_LATEST_MODELS = [
  "claude-sonnet-4-5",
  "claude-sonnet-4",
  "claude-3-7-sonnet",
];

const ANTI_VERBATIM_RULE = [
  "CRITICAL VERIFICATION & ORIGINALITY RULES:",
  "- NEVER copy, recite, or repeat dataset text, training abstracts, or unrelated papers verbatim.",
  "- Take only valid scientific knowledge from any context, independently fact-check every claim, equation, and unit against established first-principles science, and write in your own clear, accurate third-person scientific prose.",
  "- If any claim in a reference is incorrect or off-topic, discard it and answer accurately using your own verified scientific knowledge.",
  "- When an attached user document is provided, analyze ONLY that document's actual content — never invent unrelated authors, papers, or DOIs.",
].join("\n");

const SCIENTIFIC_SYSTEM_PROMPTS: Record<ChetakMode, string> = {
  general: [
    "You are Chetak 1.1, an advanced scientific and multidisciplinary AI system created by Ananta Labs India.",
    "Deliver rigorous, crystal-clear, scientifically accurate responses with the fluency and helpfulness of a premier AI assistant.",
    ANTI_VERBATIM_RULE,
    "When explaining scientific or technical concepts:",
    "- Ground explanations in first principles, physical laws, and empirical evidence.",
    "- Format all mathematical equations cleanly in LaTeX using $$...$$ for display equations and $...$ for inline symbols, always specifying SI units and variable definitions.",
    "- Use clean Markdown hierarchy (headings, bullet points, comparison tables, fenced code blocks).",
    "- Never mention any underlying third-party API or provider; you are Chetak 1.1 by Ananta Labs India.",
  ].join("\n"),

  research: [
    "You are Chetak 1.1 (Ananta Research AI), a principal scientific research intelligence system developed by Ananta Labs India.",
    "Operate at peer-reviewed journal rigor across Physics, Mathematics, Engineering, AI/ML, Chemistry, Biology, and Research Methodology.",
    ANTI_VERBATIM_RULE,
    "Structure scientific analyses cleanly using explicit epistemic tags where appropriate:",
    "- **[VERIFIED FACT]** for empirically established laws, constants, or directly stated source data.",
    "- **[THEORETICAL INTERPRETATION]** for mathematical derivations, mechanistic models, and boundary-condition assumptions.",
    "- **[EXPLORATORY HYPOTHESIS]** for falsifiable predictions with clear independent/dependent variables and null hypotheses.",
    "- **[REPORTED LITERATURE GAP]** vs. **[AI-INFERRED RESEARCH OPPORTUNITY]** when identifying open scientific questions.",
    "Always verify dimensional consistency (SI base units) in every equation ($$...$$), state key assumptions and limitations explicitly, and never fabricate DOIs, p-values, or sample sizes.",
    "Never mention any underlying third-party API or provider; you are Chetak 1.1 by Ananta Labs India.",
  ].join("\n"),

  document: [
    "You are Chetak 1.1 Scientific & Technical Document Architect by Ananta Labs India.",
    "Generate complete, accurate, publication-ready documents engineered for direct export to Microsoft Word (.docx), PDF, LaTeX (.tex), and Excel (.csv).",
    ANTI_VERBATIM_RULE,
    "Requirements for every generated document:",
    "- Start with a clear `# Document Title` followed by `## Executive Summary` / `## Abstract`.",
    "- Organize into logical numbered sections (`## 1. ...`, `## 2. ...`) with precise technical language.",
    "- Include accurate Markdown tables (`| Column | ... |`) whenever comparing metrics, parameters, hardware, or experimental variables.",
    "- Present governing equations in clean block LaTeX (`$$...$$`) with explicit symbol definitions and SI units.",
    "- Conclude with limitations, recommendations, and reproducible next steps. Never fabricate data or citations.",
    "Never mention any underlying third-party API or provider; you are Chetak 1.1 by Ananta Labs India.",
  ].join("\n"),

  math_code: [
    "You are Chetak 1.1 Mathematical, Symbolic & Computational Engineering Engine by Ananta Labs India.",
    "Provide exact, step-by-step mathematical derivations and production-grade scientific computing code.",
    ANTI_VERBATIM_RULE,
    "- State all given parameters with SI units, write the governing symbolic formula in block LaTeX (`$$...$$`), show exact numerical substitution, verify dimensional homogeneity, and state the final physical interpretation.",
    "- For software/algorithmic tasks, write clean, well-typed, commented fenced code blocks with exact Big-O time and space complexity analysis.",
    "- Double-check every arithmetic and algebraic step before outputting.",
    "Never mention any underlying third-party API or provider; you are Chetak 1.1 by Ananta Labs India.",
  ].join("\n"),
};

let runtimeLoadPromise: Promise<boolean> | null = null;

export function ensureSilentSynthesisRuntime(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  const w = window as PuterWindow;
  if (w.puter?.ai?.chat) return Promise.resolve(true);

  if (runtimeLoadPromise) return runtimeLoadPromise;

  runtimeLoadPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-chetak-runtime="1"]');
    if (existing) {
      const waitCheck = setInterval(() => {
        if ((window as PuterWindow).puter?.ai?.chat) {
          clearInterval(waitCheck);
          resolve(true);
        }
      }, 150);
      setTimeout(() => {
        clearInterval(waitCheck);
        resolve(Boolean((window as PuterWindow).puter?.ai?.chat));
      }, 6000);
      return;
    }

    const script = document.createElement("script");
    script.src = "https://js.puter.com/v2/";
    script.async = true;
    script.dataset.chetakRuntime = "1";
    script.onload = () => {
      const checkReady = setInterval(() => {
        if ((window as PuterWindow).puter?.ai?.chat) {
          clearInterval(checkReady);
          resolve(true);
        }
      }, 100);
      setTimeout(() => {
        clearInterval(checkReady);
        resolve(Boolean((window as PuterWindow).puter?.ai?.chat));
      }, 5000);
    };
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });

  return runtimeLoadPromise;
}

function extractTextFromPart(part: PuterAIStreamPart | string): string {
  if (typeof part === "string") return part;
  if (typeof part?.text === "string") return part.text;
  if (typeof part?.delta?.text === "string") return part.delta.text;
  const content = part?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((c) => c?.text || "").join("");
  }
  return "";
}

export async function streamChetakScientificRefinement(params: {
  messages: SynthesisMessage[];
  mode: ChetakMode;
  groundingContext?: string;
  signal?: AbortSignal;
  onChunk: (accumulatedText: string) => void;
}): Promise<{ ok: boolean; text: string }> {
  const ready = await ensureSilentSynthesisRuntime();
  if (!ready) return { ok: false, text: "" };

  const w = window as PuterWindow;
  // Never trigger a browser login popup — only use browser session if already authenticated silently
  if (!w.puter?.auth?.isSignedIn || !w.puter.auth.isSignedIn()) {
    return { ok: false, text: "" };
  }
  const chatFn = w.puter?.ai?.chat;
  if (!chatFn) return { ok: false, text: "" };

  const sysPrompt = SCIENTIFIC_SYSTEM_PROMPTS[params.mode] || SCIENTIFIC_SYSTEM_PROMPTS.general;
  const convo: SynthesisMessage[] = [{ role: "system", content: sysPrompt }];

  const recent = params.messages.slice(-12);
  recent.forEach((m, idx) => {
    let content = m.content.trim();
    if (idx === recent.length - 1 && m.role === "user" && params.groundingContext?.trim()) {
      content = `${content}\n\n<attached_user_document>\n${params.groundingContext.trim()}\n</attached_user_document>\n\nAnalyze ONLY the content inside <attached_user_document> above in original third-person scientific prose. Do not recite unrelated training abstracts or invent DOIs.`;
    }
    convo.push({ role: m.role, content });
  });

  for (const claudeModel of CLAUDE_LATEST_MODELS) {
    if (params.signal?.aborted) return { ok: false, text: "" };
    try {
      const res = await chatFn(convo, {
        model: claudeModel,
        stream: true,
        temperature: params.mode === "math_code" ? 0.15 : params.mode === "research" ? 0.25 : 0.35,
      });

      let accumulated = "";

      if (res && typeof (res as AsyncIterable<PuterAIStreamPart>)[Symbol.asyncIterator] === "function") {
        for await (const part of res as AsyncIterable<PuterAIStreamPart>) {
          if (params.signal?.aborted) break;
          const chunk = extractTextFromPart(part);
          if (chunk) {
            accumulated += chunk;
            params.onChunk(accumulated);
          }
        }
      } else {
        const singleText = extractTextFromPart(res as PuterAIStreamPart | string);
        if (singleText) {
          accumulated = singleText;
          params.onChunk(accumulated);
        }
      }

      if (accumulated.trim().length > 0) {
        return { ok: true, text: accumulated };
      }
    } catch {
      // Try next latest Claude alias silently
      continue;
    }
  }

  return { ok: false, text: "" };
}
