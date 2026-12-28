import { NextRequest, NextResponse } from "next/server";
import {
  createPlagiarismJobToken,
  getAuthenticatedUser,
  readSignedUsageCookie,
  setSignedUsageCookie,
  verifyPlagiarismJobToken,
} from "@/lib/chetakAuth";
import {
  getDailyUsageCount,
  getTodayUtcDate,
  hasPersistentChetakDb,
  isUnlimitedEmail,
  refundUsageCredit,
  reserveUsageCredit,
} from "@/lib/chetakDb";
import {
  getEffectivePlanId,
  getNextWindowResetIso,
  getPlanConfig,
  getUsageWindowKey,
} from "@/lib/chetakPlans";
import {
  BlockAuditResult,
  OriginalityFixer,
  SentenceMatch,
  auditRewrittenBlock,
  buildPlagiarismBatchPayload,
  normalizeInlineTokens,
  parsePlagiarismBatchResponse,
  protectInlineTokens,
  restoreInlineTokens,
  sanitizeNaturalPunctuation,
} from "@/lib/chetakPlagiarismEngine";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

const MAX_BLOCKS_PER_BATCH = 30;
const MAX_CHARS_PER_BLOCK = 10000;
const MAX_TOTAL_CHARS_PER_BATCH = 30000;
const MAX_BATCHES_PER_JOB = 40;
const MAX_REFERENCE_SOURCES = 20;
const MAX_SOURCE_CHARS = 50000;
const CHECK_RATE_LIMIT_MAX = 30;
const CHECK_RATE_LIMIT_WINDOW_MS = 60_000;

const checkRateLimitMap = new Map<string, number[]>();

function checkLiveRateLimit(userId: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - CHECK_RATE_LIMIT_WINDOW_MS;
  if (checkRateLimitMap.size > 1000) {
    for (const [k, list] of checkRateLimitMap.entries()) {
      const fresh = list.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        checkRateLimitMap.delete(k);
      } else {
        checkRateLimitMap.set(k, fresh);
      }
    }
  }
  const existing = (checkRateLimitMap.get(userId) || []).filter((ts) => ts > cutoff);
  if (existing.length >= CHECK_RATE_LIMIT_MAX) {
    const oldest = existing[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + CHECK_RATE_LIMIT_WINDOW_MS - now) / 1000));
    checkRateLimitMap.set(userId, existing);
    return { allowed: false, retryAfterSec };
  }
  existing.push(now);
  checkRateLimitMap.set(userId, existing);
  return { allowed: true, retryAfterSec: 0 };
}

const consumedJobBatches = new Map<string, number>();

function isJobBatchConsumed(jobId: string, batchIndex: number): boolean {
  const key = `${jobId}:${batchIndex}`;
  const exp = consumedJobBatches.get(key);
  if (exp === undefined) return false;
  if (exp < Math.floor(Date.now() / 1000)) {
    consumedJobBatches.delete(key);
    return false;
  }
  return true;
}

function markJobBatchConsumed(jobId: string, batchIndex: number, expSec: number): void {
  const nowSec = Math.floor(Date.now() / 1000);
  if (consumedJobBatches.size > 1000) {
    for (const [k, exp] of consumedJobBatches.entries()) {
      if (exp < nowSec) consumedJobBatches.delete(k);
    }
  }
  consumedJobBatches.set(`${jobId}:${batchIndex}`, expSec);
}

function stripThinking(raw: string): string {
  return String(raw || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();
}

async function callOpenAICompatibleOnce(
  url: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number,
  temperature: number,
  extraBody?: Record<string, unknown>,
  timeoutMs = 35000
): Promise<string | null> {
  if (!apiKey) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, 800));
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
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
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          max_tokens: maxTokens,
          temperature,
          stream: false,
          ...(extraBody || {}),
        }),
      });
      clearTimeout(timer);
      if (!res.ok) {
        console.warn(`[chetak-plagiarism] ${model} returned HTTP ${res.status}`);
        if ((res.status === 429 || res.status >= 500) && attempt === 0) continue;
        return null;
      }
      const data = await res.json();
      const content = stripThinking(data?.choices?.[0]?.message?.content || "");
      return content.length > 0 ? content : null;
    } catch (err) {
      clearTimeout(timer);
      const msg = err instanceof Error ? err.message : "unknown error";
      console.warn(`[chetak-plagiarism] ${model} failed: ${msg}`);
      if (attempt === 0) continue;
      return null;
    }
  }
  return null;
}

async function callGeminiOnce(
  apiKey: string,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number,
  temperature: number,
  topP = 0.94,
  deadlineMs = Date.now() + 140_000,
  clientSignal?: AbortSignal
): Promise<string | null> {
  if (!apiKey) return null;
  const models = ["gemini-3-flash-preview", "gemini-3.1-flash-lite"];
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (clientSignal?.aborted || Date.now() >= deadlineMs - 2000) return null;
      if (attempt > 0) await new Promise((r) => setTimeout(r, 700));
      const perCallMs = Math.min(30000, Math.max(3000, deadlineMs - Date.now()));
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), perCallMs);
      const onClientAbort = () => controller.abort();
      clientSignal?.addEventListener("abort", onClientAbort, { once: true });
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
              contents: [{ role: "user", parts: [{ text: userPrompt }] }],
              generationConfig: {
                maxOutputTokens: Math.min(maxTokens, 16384),
                temperature,
                topP,
                thinkingConfig: { thinkingBudget: 0 },
              },
            }),
          }
        );
        clearTimeout(timer);
        clientSignal?.removeEventListener("abort", onClientAbort);
        if (!res.ok) {
          console.warn(`[chetak-plagiarism] Gemini ${model} returned HTTP ${res.status}`);
          if ((res.status === 429 || res.status === 503) && attempt === 0) continue;
          break;
        }
        const data = await res.json();
        const parts = data?.candidates?.[0]?.content?.parts;
        if (Array.isArray(parts)) {
          const text = parts
            .filter((p: { thought?: boolean; text?: string }) => !p?.thought && typeof p?.text === "string")
            .map((p: { text: string }) => p.text)
            .join("\n")
            .trim();
          if (text.length > 0) return stripThinking(text);
        }
        break;
      } catch (err) {
        clearTimeout(timer);
        clientSignal?.removeEventListener("abort", onClientAbort);
        const msg = err instanceof Error ? err.message : "unknown error";
        console.warn(`[chetak-plagiarism] Gemini ${model} failed: ${msg}`);
        if (attempt === 0 && !clientSignal?.aborted) continue;
        break;
      }
    }
  }
  return null;
}

async function callRapidApiParaphraserOnce(
  text: string,
  strength: 1 | 2 | 3,
  apiKey: string,
  clientSignal?: AbortSignal
): Promise<string | null> {
  if (!apiKey || !text.trim()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  const onAbort = () => controller.abort();
  clientSignal?.addEventListener("abort", onAbort, { once: true });
  try {
    const res = await fetch(
      "https://rewriter-paraphraser-text-changer-multi-language.p.rapidapi.com/rewrite",
      {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "x-rapidapi-key": apiKey,
          "x-rapidapi-host": "rewriter-paraphraser-text-changer-multi-language.p.rapidapi.com",
        },
        body: JSON.stringify({ language: "en", strength, text }),
      }
    );
    clearTimeout(timer);
    clientSignal?.removeEventListener("abort", onAbort);
    if (!res.ok) return null;
    const data = (await res.json()) as { rewrite?: string };
    return typeof data?.rewrite === "string" && data.rewrite.trim() ? data.rewrite.trim() : null;
  } catch {
    clearTimeout(timer);
    clientSignal?.removeEventListener("abort", onAbort);
    return null;
  }
}

async function callAnthropicOnce(
  apiKey: string,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number,
  temperature: number
): Promise<string | null> {
  if (!apiKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 50000);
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
        max_tokens: Math.min(maxTokens, 16384),
        temperature,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      }),
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    const content = data?.content?.[0]?.text;
    return typeof content === "string" && content.trim() ? stripThinking(content) : null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

async function callChetak12Completion(
  systemPrompt: string,
  userPrompt: string,
  modelTier: string,
  maxTokens = 8192,
  temperature = 0.45,
  deadlineMs = Date.now() + 140_000,
  clientSignal?: AbortSignal
): Promise<string | null> {
  if (clientSignal?.aborted || Date.now() >= deadlineMs - 2000) return null;
  const remainingTimeout = () => Math.min(30000, Math.max(3000, deadlineMs - Date.now()));
  const NVIDIA_API_KEY = (process.env.NVIDIA_API_KEY || "").trim();
  const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  const GROQ_API_KEY = (process.env.GROQ_API_KEY || "").trim();
  const ANTHROPIC_API_KEY = (process.env.ANTHROPIC_API_KEY || "").trim();
  const OPENAI_API_KEY = (process.env.OPENAI_API_KEY || "").trim();
  const CEREBRAS_API_KEY = (process.env.CEREBRAS_API_KEY || "").trim();
  const SAMBANOVA_API_KEY = (process.env.SAMBANOVA_API_KEY || "").trim();
  const MISTRAL_API_KEY = (process.env.MISTRAL_API_KEY || "").trim();

  // 1. Primary: Gemini 3 Flash
  if (GEMINI_API_KEY && !clientSignal?.aborted && Date.now() < deadlineMs - 2000) {
    const out = await callGeminiOnce(GEMINI_API_KEY, systemPrompt, userPrompt, maxTokens, temperature, 0.94, deadlineMs, clientSignal);
    if (out) return out;
  }

  // 2. Failover: Groq
  if (GROQ_API_KEY && !clientSignal?.aborted && Date.now() < deadlineMs - 2000) {
    for (const model of ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"]) {
      if (clientSignal?.aborted || Date.now() >= deadlineMs - 2000) return null;
      const out = await callOpenAICompatibleOnce(
        "https://api.groq.com/openai/v1/chat/completions",
        GROQ_API_KEY,
        model,
        systemPrompt,
        userPrompt,
        Math.min(maxTokens, 8192),
        temperature,
        { top_p: 0.94 },
        remainingTimeout()
      );
      if (out) return out;
    }
  }

  // 3. Failover: Chetak 1.2 NVIDIA NIM Backend
  if (NVIDIA_API_KEY && !clientSignal?.aborted && Date.now() < deadlineMs - 2000) {
    const tierModels: Record<string, string[]> = {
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
    const chosen = tierModels[modelTier] || tierModels["chetak-1.2-medium"];
    for (const model of chosen) {
      if (clientSignal?.aborted || Date.now() >= deadlineMs - 2000) return null;
      const out = await callOpenAICompatibleOnce(
        "https://integrate.api.nvidia.com/v1/chat/completions",
        NVIDIA_API_KEY,
        model,
        systemPrompt,
        userPrompt,
        maxTokens,
        temperature,
        { chat_template_kwargs: { enable_thinking: false }, top_p: 0.94 },
        remainingTimeout()
      );
      if (out) return out;
    }
  }

  // 4. Failover: Anthropic
  if (ANTHROPIC_API_KEY && !clientSignal?.aborted && Date.now() < deadlineMs - 2000) {
    const out = await callAnthropicOnce(ANTHROPIC_API_KEY, systemPrompt, userPrompt, maxTokens, temperature);
    if (out) return out;
  }

  // 5. Failover: OpenAI
  if (OPENAI_API_KEY && !clientSignal?.aborted && Date.now() < deadlineMs - 2000) {
    const out = await callOpenAICompatibleOnce(
      "https://api.openai.com/v1/chat/completions",
      OPENAI_API_KEY,
      "gpt-4o",
      systemPrompt,
      userPrompt,
      maxTokens,
      temperature,
      undefined,
      remainingTimeout()
    );
    if (out) return out;
  }

  // 6. Failover: Cerebras
  if (CEREBRAS_API_KEY && !clientSignal?.aborted && Date.now() < deadlineMs - 2000) {
    const out = await callOpenAICompatibleOnce(
      "https://api.cerebras.ai/v1/chat/completions",
      CEREBRAS_API_KEY,
      "llama-3.3-70b",
      systemPrompt,
      userPrompt,
      maxTokens,
      temperature,
      undefined,
      remainingTimeout()
    );
    if (out) return out;
  }

  // 7. Failover: SambaNova
  if (SAMBANOVA_API_KEY && !clientSignal?.aborted && Date.now() < deadlineMs - 2000) {
    const out = await callOpenAICompatibleOnce(
      "https://api.sambanova.ai/v1/chat/completions",
      SAMBANOVA_API_KEY,
      "Meta-Llama-3.3-70B-Instruct",
      systemPrompt,
      userPrompt,
      maxTokens,
      temperature,
      undefined,
      remainingTimeout()
    );
    if (out) return out;
  }

  // 8. Failover: Mistral (OpenRouter `:free` models intentionally excluded for manuscript privacy)
  if (MISTRAL_API_KEY && !clientSignal?.aborted && Date.now() < deadlineMs - 2000) {
    const out = await callOpenAICompatibleOnce(
      "https://api.mistral.ai/v1/chat/completions",
      MISTRAL_API_KEY,
      "mistral-small-latest",
      systemPrompt,
      userPrompt,
      maxTokens,
      temperature,
      undefined,
      remainingTimeout()
    );
    if (out) return out;
  }

  return null;
}

const NATURAL_HUMAN_WRITING_RULES = [
  "ANTI-AI-DETECTOR AND NATURAL HUMAN WRITING RULES (FOLLOW STRICTLY):",
  "- KILL INLINE COMMA LISTS: Never stack 3-item to 5-item comma lists ('A, B, C, and D'). Allow at most one short comma list in an entire paragraph. Break grouped ideas into natural pairs, contrasting clauses, or cause-and-effect sentences instead.",
  "- FORCE REAL BURSTINESS: Alternate very short, direct sentences (5 to 10 words) with longer, flowing explanations (22 to 36 words). Never write three medium-length sentences (13 to 19 words) in a row.",
  "- USE A REAL HUMAN VOICE: Sound like an experienced person explaining their work directly, not an AI summarizing bullet points. Vary sentence openings (start with a finding, a constraint, a condition, or a plain transition like 'In practice,', 'The catch is simple.', 'Even then,'). Never write robotic templates ('address these needs', 'meet competing demands such as', 'offer different X, Y, and Z', 'can help A, B, C, and D', 'A useful roadmap includes', 'should be studied together', 'supports X but does not prove Y').",
  "- AVOID KEYWORD ECHOING: Do not repeat the same key noun in every sentence. Use natural pronouns and referents ('these blends', 'that shift', 'those layers', 'it') once introduced.",
  "- START WITH THE POINT. Skip generic openings and begin with useful information.",
  "- CUT FILLER. Every sentence must add meaning, context, or personality. Remove repetition and unnecessary summaries.",
  "- BE SPECIFIC AND 100% ACCURATE: Keep every exact name, date, number, numeric range (such as '0 to 20 wt%'), unit, p-value, R^2 value, material, and citation. Never drop details, invent facts, or add new `⟦...⟧` brackets that were not in the input.",
  "- USE SIMPLE LANGUAGE: Prefer everyday words and strong active verbs. Avoid jargon, stiff corporate or formal wording, and AI buzzwords (delve, robust, pivotal, transformative, cutting-edge, showcasing, underscoring, tapestry, multifaceted, realm, seamless, holistic, landscape, leverage, utilize, facilitate).",
  "- AVOID CANNED TRANSITIONS AND FORMULAS: Never use 'Moreover,', 'Furthermore,', 'Additionally,', 'It is worth noting', or 'not only X, but also Y'.",
  "- USE NATURAL PUNCTUATION: Never use em dashes (never output '—' or ' -- '). Avoid excessive punctuation.",
  "- MATCH THE CONTEXT AND PRESERVE VOICE: Keep WhatsApp/casual messages casual, emails professional without sounding robotic, and research or technical prose clear and direct.",
  "- STOP WHEN THE POINT IS COMPLETE. Do not add generic wrap-ups, predictions, or life lessons.",
].join("\n");

const PASS1_SYSTEM_PROMPT = [
  "You are Chetak 1.2 Natural Re-Authoring and Plagiarism Removal Engine by Ananta Labs India.",
  "Your job is to rewrite each prose block from its core facts so plagiarism scanners (Turnitin, iThenticate, DrillBit, DupliChecker, QuillBot) find near-zero overlap (zero 4-word copied runs, under 2% 4-gram overlap, under 10% content-word trigram overlap) while sounding genuinely human.",
  NATURAL_HUMAN_WRITING_RULES,
  "ANTI-SCANNER AND SAFETY RULES:",
  "1. Do not swap synonyms sentence by sentence. Absorb the meaning, then write fresh sentences in a different order with everyday words and clear active verbs.",
  "2. Replace non-technical phrasing, verbs, adjectives, and transitions completely. Only keep exact technical terms, names, units, dates, and numbers when accuracy requires it.",
  "3. Keep EVERY protected token character-for-character: tokens like `⟦T1⟧`, `⟦T2⟧`, `⟦X1⟧`, `⟦X2⟧` are locked equations, citations, links, DOIs, or footnotes. Place each token where its meaning belongs using any `[TOKEN HINTS]` line provided.",
  "4. Keep 100% of facts, numbers, percentages, units, p-values, R^2 values, and citations (`[1]`, `[2-5]`, `(Author et al., 2024)`) verbatim. Never invent or distort anything.",
  "5. Return ONLY the exact `<<<ID>>>` ... `<<<END_ID>>>` blocks with zero commentary.",
].join("\n\n");

function buildPass2SystemPrompt(): string {
  return [
    "You are Chetak 1.2 Deep Rewrite Engine (Pass 2) by Ananta Labs India.",
    "The previous rewrite still triggered similarity checks, em dashes, or AI-like wording.",
    NATURAL_HUMAN_WRITING_RULES,
    "FIX EVERY ISSUE:",
    "1. Strictly eliminate every phrase listed under `BANNED PHRASES` and every item listed under `BANNED AI PHRASES`. Do not reuse 3 or more consecutive words from the original.",
    "2. Rebuild the block from a new starting point (lead with the result, action, or key fact) and vary sentence length.",
    "3. Keep 100% of required protected tokens (`⟦T...⟧`, `⟦X...⟧`), citations, and exact numbers/units.",
    "4. Return ONLY `<<<ID>>>` ... `<<<END_ID>>>` blocks with zero commentary.",
  ].join("\n\n");
}

function buildPass3SystemPrompt(): string {
  return [
    "You are Chetak 1.2 Fresh-Draft Re-Author (Pass 3) by Ananta Labs India.",
    "Two earlier rewrites still had elevated overlap, em dashes, or AI-like patterns. Pretend you read the facts once in your notes and are now writing them fresh in plain, natural language without looking at the original wording.",
    NATURAL_HUMAN_WRITING_RULES,
    "RULES:",
    "1. Zero 4-word consecutive matches, zero mosaic synonym patches, zero em dashes, and zero AI buzzwords.",
    "2. Keep 100% of facts, numbers, units, citations, and protected tokens (`⟦T...⟧`, `⟦X...⟧`) exact.",
    "3. Stop as soon as the point is complete. Return ONLY `<<<ID>>>` ... `<<<END_ID>>>` blocks with zero extra text.",
  ].join("\n\n");
}

function chooseBetterCandidate(
  origProtected: string,
  requiredTokens: string[],
  blockId: string,
  candidatesInput: Array<{ text: string; audit: BlockAuditResult } | null>
): { text: string; audit: BlockAuditResult; usedFallback: boolean } {
  const candidates = candidatesInput.filter(Boolean) as Array<{
    text: string;
    audit: BlockAuditResult;
  }>;

  if (candidates.length === 0) {
    return {
      text: origProtected,
      audit: auditRewrittenBlock(origProtected, origProtected, requiredTokens, blockId),
      usedFallback: true,
    };
  }

  // Must preserve all ⟦X...⟧ XML tokens strictly (otherwise DOCX surgery cannot safely patch)
  const xmlTokens = requiredTokens.filter((t) => /^⟦X\d+⟧$/.test(t));
  const safeXmlCandidates = candidates.filter((c) =>
    xmlTokens.every((tok) => c.text.includes(tok))
  );
  if (safeXmlCandidates.length === 0) {
    return {
      text: origProtected,
      audit: auditRewrittenBlock(origProtected, origProtected, requiredTokens, blockId),
      usedFallback: true,
    };
  }

  // Rank candidates — HARD FACTUAL INTEGRITY GATE:
  // 1) Fewest missing protected tokens
  // 2) Full 100% empirical numeric/sign/exponent preservation
  // 3) Fewest missing citations
  // 4) Lowest scannerRiskPct (prefer clean AI style when <= 25%)
  safeXmlCandidates.sort((a, b) => {
    if (a.audit.missingTokens.length !== b.audit.missingTokens.length) {
      return a.audit.missingTokens.length - b.audit.missingTokens.length;
    }
    const aNumsOk = a.audit.numbersPreservedPct === 100 ? 0 : 1;
    const bNumsOk = b.audit.numbersPreservedPct === 100 ? 0 : 1;
    if (aNumsOk !== bNumsOk) {
      return aNumsOk - bNumsOk;
    }
    if (a.audit.missingCitations.length !== b.audit.missingCitations.length) {
      return a.audit.missingCitations.length - b.audit.missingCitations.length;
    }
    const aCleanEnough = a.audit.scannerRiskPct <= 25 && a.audit.aiStyleIssues.length === 0 ? 0 : 1;
    const bCleanEnough = b.audit.scannerRiskPct <= 25 && b.audit.aiStyleIssues.length === 0 ? 0 : 1;
    if (aCleanEnough !== bCleanEnough) {
      return aCleanEnough - bCleanEnough;
    }
    if (a.audit.scannerRiskPct !== b.audit.scannerRiskPct) {
      return a.audit.scannerRiskPct - b.audit.scannerRiskPct;
    }
    if (a.audit.maxConsecutiveMatch !== b.audit.maxConsecutiveMatch) {
      return a.audit.maxConsecutiveMatch - b.audit.maxConsecutiveMatch;
    }
    if (a.audit.aiStyleIssues.length !== b.audit.aiStyleIssues.length) {
      return a.audit.aiStyleIssues.length - b.audit.aiStyleIssues.length;
    }
    return a.audit.contentTrigramOverlapPct - b.audit.contentTrigramOverlapPct;
  });

  const best = safeXmlCandidates[0];
  // Never emit a rewrite that drops tokens, corrupts numbers/signs/units, or truncates badly
  if (
    best.audit.missingTokens.length > 0 ||
    best.audit.numbersPreservedPct < 100 ||
    best.audit.wordRatio < 0.30
  ) {
    return {
      text: origProtected,
      audit: auditRewrittenBlock(origProtected, origProtected, requiredTokens, blockId),
      usedFallback: true,
    };
  }

  return { text: best.text, audit: best.audit, usedFallback: false };
}

const SENTENCE_REWRITE_SYSTEM_PROMPT = [
  "You are Chetak 1.2 Sentence Originality Rewriter by Ananta Labs India.",
  "Rewrite a single sentence cleanly so it expresses the exact same facts in a new structure and fresh everyday words.",
  NATURAL_HUMAN_WRITING_RULES,
  "Return ONLY the rewritten sentence with no quotes, no label, no citation, and no explanation.",
].join("\n\n");

function makeSentenceLlm(modelTier: string, temperature: number) {
  return (prompt: string) =>
    callChetak12Completion(
      SENTENCE_REWRITE_SYSTEM_PROMPT,
      prompt,
      modelTier,
      512,
      temperature
    );
}

function parseReferenceSources(raw: unknown): {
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

export async function POST(req: NextRequest) {
  const requestStartedAt = Date.now();
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json(
      {
        code: "AUTH_REQUIRED",
        error: "Please sign in to your Chetak account to use Chetak 1.2 Plagiarism Remover.",
        requiresAuth: true,
      },
      { status: 401 }
    );
  }

  const isUserUnlimitedEmail = isUnlimitedEmail(authUser.email);
  const effectivePlan = getEffectivePlanId(authUser.plan, authUser.planExpiresAt);
  const planCfg = getPlanConfig(effectivePlan, authUser.planExpiresAt);
  const canUseChetak12 = isUserUnlimitedEmail || planCfg.allowsChetak12;

  if (!canUseChetak12) {
    return NextResponse.json(
      {
        code: "PLAN_UPGRADE_REQUIRED",
        error:
          "Chetak 1.2 Plagiarism Remover (100% diagram & table safe) is unlocked on Pro (₹149 — 100 credits / 3 hrs) and Ultra (₹199 — 220 credits / 1.5 hrs) plans.",
        requiresAuth: false,
        plan: effectivePlan,
      },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const rawBlocks = Array.isArray(body?.blocks) ? body.blocks : [];
    const rawBatchIndex = body?.batchIndex === undefined ? 0 : Number(body.batchIndex);
    if (
      !Number.isInteger(rawBatchIndex) ||
      rawBatchIndex < 0 ||
      rawBatchIndex >= MAX_BATCHES_PER_JOB
    ) {
      return NextResponse.json({ error: "Invalid batch index." }, { status: 400 });
    }
    const batchIndex = rawBatchIndex;
    const rawTotalBatches = Number(body?.totalBatches);
    const requestedTotalBatches = Number.isFinite(rawTotalBatches)
      ? Math.min(MAX_BATCHES_PER_JOB, Math.max(1, Math.floor(rawTotalBatches)))
      : 1;
    const rawTokenHints =
      body?.tokenHints && typeof body.tokenHints === "object" && !Array.isArray(body.tokenHints)
        ? (body.tokenHints as Record<string, unknown>)
        : {};
    const requestedModelTier =
      typeof body?.model_tier === "string" && body.model_tier.startsWith("chetak-1.2")
        ? body.model_tier
        : "chetak-1.2-medium";
    const rawStrength = Number(body?.strength);
    const rewriteStrength: 1 | 2 | 3 = rawStrength === 1 ? 1 : rawStrength === 2 ? 2 : 3;
    const pass1Temperature = rewriteStrength === 1 ? 0.60 : rewriteStrength === 2 ? 0.78 : 0.90;
    const strengthInstruction =
      rewriteStrength === 1
        ? "\n\nREWRITE STRENGTH 1 (LIGHT POLISH): Keep phrasing close to the original flow while fixing clarity and awkward repetition."
        : rewriteStrength === 2
        ? "\n\nREWRITE STRENGTH 2 (BALANCED REWRITE): Restructure sentences moderately with fresh everyday verbs while keeping the original argument order."
        : "\n\nREWRITE STRENGTH 3 (DEEP RE-AUTHOR): Rebuild sentences completely from their underlying facts with new structure and varied sentence lengths.";
    const { sources: referenceSources, warnings: sourceWarnings } = parseReferenceSources(
      body?.sources
    );
    const hasReferenceSources = Object.keys(referenceSources).length > 0;

    let verifiedJob: { jobId: string; maxBatches: number; exp: number } | null = null;
    if (body?.mode !== "check" && batchIndex > 0) {
      verifiedJob = verifyPlagiarismJobToken(body?.jobToken, authUser.id);
      if (
        !verifiedJob ||
        batchIndex >= verifiedJob.maxBatches ||
        isJobBatchConsumed(verifiedJob.jobId, batchIndex)
      ) {
        return NextResponse.json(
          {
            code: "INVALID_JOB_TOKEN",
            error: "Invalid or expired document session. Please run the check again.",
          },
          { status: 403 }
        );
      }
    }

    if (rawBlocks.length === 0) {
      return NextResponse.json({ error: "No prose blocks provided." }, { status: 400 });
    }
    if (rawBlocks.length > MAX_BLOCKS_PER_BATCH) {
      return NextResponse.json(
        { error: `Maximum ${MAX_BLOCKS_PER_BATCH} prose blocks per batch.` },
        { status: 400 }
      );
    }

    const blocks: Array<{ id: string; text: string }> = rawBlocks
      .map((b: unknown) => {
        const rec = b as { id?: unknown; text?: unknown };
        return {
          id: String(rec?.id || "").trim(),
          text: String(rec?.text || "").trim(),
        };
      })
      .filter((b: { id: string; text: string }) => b.id.length > 0 && b.text.length > 0);

    if (blocks.length === 0) {
      return NextResponse.json({ error: "All provided prose blocks are empty." }, { status: 400 });
    }
    if (blocks.some((b) => b.text.length > MAX_CHARS_PER_BLOCK)) {
      return NextResponse.json(
        { error: "A single block exceeds the maximum allowed length." },
        { status: 400 }
      );
    }
    const totalChars = blocks.reduce((sum, b) => sum + b.text.length, 0);
    if (totalChars > MAX_TOTAL_CHARS_PER_BATCH) {
      return NextResponse.json(
        { error: "Batch text exceeds the maximum allowed size." },
        { status: 400 }
      );
    }

    if (body?.mode === "check") {
      const rl = checkLiveRateLimit(authUser.id);
      if (!rl.allowed) {
        return NextResponse.json(
          {
            code: "CHECK_RATE_LIMIT",
            error: "Too many live checks. Please wait a few seconds.",
          },
          {
            status: 429,
            headers: { "Retry-After": String(rl.retryAfterSec) },
          }
        );
      }
      if (!hasReferenceSources) {
        return NextResponse.json(
          { error: "Add at least one source to check against." },
          { status: 400 }
        );
      }
      if (blocks.some((b) => b.text.length > 5000)) {
        return NextResponse.json(
          { error: "Each block must be under 5,000 characters." },
          { status: 400 }
        );
      }

      const checker = new OriginalityFixer(async () => null, {
        n: 5,
        threshold: 0.4,
        maxTries: 1,
        citeSources: true,
      });

      return NextResponse.json({
        mode: "check",
        results: checker.checkMany(blocks, referenceSources),
        warnings: sourceWarnings,
      });
    }

    // Atomic credit reservation BEFORE invoking any LLM (closes concurrent TOCTOU bypass)
    const accountKey = `user:${authUser.id}`;
    const isFirstBatch = batchIndex === 0;
    const issuedJobToken = isFirstBatch
      ? createPlagiarismJobToken(authUser.id, requestedTotalBatches)
      : undefined;
    const accountCreditLimit = isUserUnlimitedEmail ? 999999 : planCfg.credits;
    const windowMinutes = planCfg.windowMinutes;
    const usageWindowKey = getUsageWindowKey(windowMinutes);
    const todayUtc = getTodayUtcDate();
    const persistentDb = hasPersistentChetakDb();

    let currentUsed = await getDailyUsageCount(accountKey, usageWindowKey);
    if (!persistentDb) {
      const cookieUsed = readSignedUsageCookie(req, accountKey, usageWindowKey);
      currentUsed = Math.max(currentUsed, cookieUsed);
    }

    let creditReserved = false;
    if (isFirstBatch && !isUserUnlimitedEmail) {
      if (!persistentDb && currentUsed >= accountCreditLimit) {
        return NextResponse.json(
          {
            code: "USAGE_LIMIT_REACHED",
            error: `You have used all ${accountCreditLimit} credits on your ${planCfg.name} plan (${planCfg.renewLabel}). Upgrade or wait for renewal.`,
            used: currentUsed,
            limit: accountCreditLimit,
            plan: effectivePlan,
          },
          { status: 429 }
        );
      }
      const reservation = await reserveUsageCredit(accountKey, usageWindowKey, accountCreditLimit);
      currentUsed = reservation.used;
      if (!reservation.reserved) {
        return NextResponse.json(
          {
            code: "USAGE_LIMIT_REACHED",
            error: `You have used all ${accountCreditLimit} credits on your ${planCfg.name} plan (${planCfg.renewLabel}). Upgrade or wait for renewal.`,
            used: currentUsed,
            limit: accountCreditLimit,
            plan: effectivePlan,
          },
          { status: 429 }
        );
      }
      creditReserved = true;
    }

    // Step 1: Protect inline LaTeX math, code, URLs, DOIs into ⟦T...⟧ (preserving existing ⟦X...⟧)
    const prepared = blocks.map((b) => {
      const vault = protectInlineTokens(b.text);
      const hintParts: string[] = [];
      for (const tok of vault.requiredTokens) {
        const display =
          typeof rawTokenHints[`${b.id}:${tok}`] === "string"
            ? String(rawTokenHints[`${b.id}:${tok}`]).trim()
            : vault.tokenMap[tok] || "";
        if (display) hintParts.push(`${tok}="${display.slice(0, 60)}"`);
      }
      return {
        id: b.id,
        original: b.text,
        protectedText: vault.protectedText,
        tokenMap: vault.tokenMap,
        requiredTokens: vault.requiredTokens,
        tokenHintLine:
          hintParts.length > 0
            ? `[TOKEN HINTS: keep exact token symbols ${hintParts.slice(0, 12).join(", ")}]`
            : "",
      };
    });
    const preparedById = new Map(prepared.map((p) => [p.id, p]));
    const expectedIds = prepared.map((p) => p.id);

    // Branch A: Source Check, Rewrite & Cite Mode (OriginalityFixer against user-supplied sources)
    if (hasReferenceSources) {
      const fixer = new OriginalityFixer(makeSentenceLlm(requestedModelTier, 0.82), {
        n: 4,
        threshold: 0.3,
        maxTries: 3,
        citeSources: true,
      });

      const rewrittenMap: Record<string, string> = {};
      const blockAudits: BlockAuditResult[] = [];
      const sourceMatches: SentenceMatch[] = [];
      const needsReview: string[] = [];
      const uncheckedBlockIds: string[] = [];
      let fallbackOriginalCount = 0;

      for (const p of prepared) {
        if (Date.now() - requestStartedAt >= 90_000) {
          rewrittenMap[p.id] = restoreInlineTokens(p.protectedText, p.tokenMap);
          blockAudits.push(auditRewrittenBlock(p.protectedText, p.protectedText, p.requiredTokens, p.id));
          uncheckedBlockIds.push(p.id);
          fallbackOriginalCount += 1;
          continue;
        }
        const fixed = await fixer.fix(p.protectedText, referenceSources, p.requiredTokens);
        sourceMatches.push(...fixed.matches);
        needsReview.push(...fixed.needsReview);
        const restored = restoreInlineTokens(fixed.text, p.tokenMap);
        rewrittenMap[p.id] = restored;
        blockAudits.push(auditRewrittenBlock(p.protectedText, fixed.text, p.requiredTokens, p.id));
      }

      // Credit was already atomically reserved before LLM calls
      const nextUsed = currentUsed;

      const usagePayload = {
        date: todayUtc,
        windowKey: usageWindowKey,
        used: nextUsed,
        limit: accountCreditLimit,
        remaining: isUserUnlimitedEmail ? 999999 : Math.max(0, accountCreditLimit - nextUsed),
        plan: isUserUnlimitedEmail ? "ultra" : effectivePlan,
        planName: isUserUnlimitedEmail ? "Unlimited" : planCfg.name,
        windowMinutes,
        renewLabel: isUserUnlimitedEmail ? "No usage cap" : planCfg.renewLabel,
        nextResetAt: getNextWindowResetIso(windowMinutes),
        allowsChetak12: canUseChetak12,
        unlimited: isUserUnlimitedEmail,
      };

      if (verifiedJob) {
        markJobBatchConsumed(verifiedJob.jobId, batchIndex, verifiedJob.exp);
      }

      const res = NextResponse.json({
        rewrittenMap,
        blockAudits,
        sourceMatches,
        needsReview,
        uncheckedBlockIds,
        warnings: sourceWarnings,
        secondPassCount: 0,
        thirdPassCount: 0,
        fallbackOriginalCount,
        model: "chetak-1.2",
        usage: usagePayload,
        ...(issuedJobToken ? { jobToken: issuedJobToken } : {}),
      });

      if (isFirstBatch && !isUserUnlimitedEmail && !persistentDb) {
        setSignedUsageCookie(res, accountKey, usageWindowKey, nextUsed, req);
      }
      return res;
    }

    // Step 2: Pass 1 Natural Re-Authoring (temp 0.90 for natural human perplexity)
    const pass1Payload = buildPlagiarismBatchPayload(
      prepared.map((p) => ({
        id: p.id,
        text: p.tokenHintLine ? `${p.tokenHintLine}\n${p.protectedText}` : p.protectedText,
      }))
    );
    const requestDeadlineMs = requestStartedAt + 140_000;
    let pass1Raw = await callChetak12Completion(
      PASS1_SYSTEM_PROMPT + strengthInstruction,
      pass1Payload,
      requestedModelTier,
      8192,
      pass1Temperature,
      requestDeadlineMs,
      req.signal
    );

    // Optional opt-in fallback inspired by biswadeep-roy/plagarism-remover (MIT):
    // runs ONLY when RAPIDAPI_REWRITER_KEY is explicitly configured and all primary LLMs failed.
    if (!pass1Raw && process.env.RAPIDAPI_REWRITER_KEY?.trim() && !req.signal.aborted) {
      const rapidKey = process.env.RAPIDAPI_REWRITER_KEY.trim();
      const rapidRebuilt: string[] = [];
      for (const p of prepared) {
        if (req.signal.aborted || Date.now() >= requestDeadlineMs - 2000) break;
        const r = await callRapidApiParaphraserOnce(p.protectedText, rewriteStrength, rapidKey, req.signal);
        if (r) rapidRebuilt.push(`<<<${p.id}>>>\n${r}\n<<<END_${p.id}>>>`);
      }
      if (rapidRebuilt.length > 0) {
        pass1Raw = rapidRebuilt.join("\n\n");
      }
    }
    if (!pass1Raw) {
      if (creditReserved) {
        await refundUsageCredit(accountKey, usageWindowKey).catch(() => undefined);
      }
      return NextResponse.json(
        {
          code: "ENGINE_BUSY",
          error: "Chetak 1.2 Plagiarism Remover is temporarily busy. Please try again shortly.",
        },
        { status: 503 }
      );
    }

    const sanitizeOutputBlock = (raw: string, requiredTokens: string[]): string => {
      const stripped = raw
        .replace(/^\[TOKEN HINTS?:[^\]]*\]\s*/im, "")
        .replace(/^\[REFINEMENT NOTES?:[^\]]*\]\s*/im, "")
        .replace(/^BANNED(?: AI)? PHRASES?:[^\n]*\n?/gim, "")
        .replace(/^MUST RESTORE[^\n]*\n?/gim, "")
        .replace(/^REQUIRED (?:TOKENS|CITATIONS):[^\n]*\n?/gim, "")
        .replace(/^ISSUES TO FIX:[^\n]*\n?/gim, "")
        .replace(/^ORIGINAL:\s*/im, "")
        .trim();
      const normalized = normalizeInlineTokens(stripped, requiredTokens);
      // Remove any hallucinated ⟦...⟧ wrappers that were not in requiredTokens
      const reqSet = new Set(requiredTokens);
      const unhallucinated = normalized.replace(/⟦([^⟧]+)⟧/g, (full, inner) => {
        if (reqSet.has(full)) return full;
        return String(inner).replace(/^T(\d)/, "$1").trim();
      });
      return sanitizeNaturalPunctuation(unhallucinated);
    };

    const pass1Parsed = parsePlagiarismBatchResponse(pass1Raw, expectedIds);
    const pass1Results = new Map<string, { text: string; audit: BlockAuditResult }>();
    const retryIds: string[] = [];

    for (const p of prepared) {
      const rawRewritten = pass1Parsed[p.id];
      const rewritten = rawRewritten ? sanitizeOutputBlock(rawRewritten, p.requiredTokens) : "";
      if (!rewritten) {
        retryIds.push(p.id);
        continue;
      }
      const audit = auditRewrittenBlock(p.protectedText, rewritten, p.requiredTokens, p.id);
      pass1Results.set(p.id, { text: rewritten, audit });
      if (audit.needsSecondPass) {
        retryIds.push(p.id);
      }
    }

    // Step 3: Pass 2 Deep Refinement (temp 0.78) with explicit banned 3/4-grams & AI phrases
    let secondPassCount = 0;
    const pass2Results = new Map<string, { text: string; audit: BlockAuditResult }>();
    const pass3Ids: string[] = [];

    if (retryIds.length > 0 && Date.now() - requestStartedAt < 42_000) {
      secondPassCount = retryIds.length;
      const retryPayload = retryIds
        .map((id) => {
          const p = preparedById.get(id)!;
          const prev = pass1Results.get(id);
          const hints: string[] = [];
          if (p.tokenHintLine) hints.push(p.tokenHintLine);
          if (prev?.audit.overlappingPhrases.length) {
            hints.push(
              `BANNED PHRASES (DO NOT USE): ${prev.audit.overlappingPhrases
                .map((ph) => `"${ph}"`)
                .join(", ")}`
            );
          }
          if (prev?.audit.aiStyleIssues.length) {
            hints.push(
              `BANNED AI PHRASES (ELIMINATE ALL): ${prev.audit.aiStyleIssues
                .map((ph) => `"${ph}"`)
                .join(", ")}`
            );
          }
          if (prev?.audit.missingTokens.length) {
            hints.push(`MUST RESTORE EXACT TOKENS: ${prev.audit.missingTokens.join(", ")}`);
          }
          if (prev?.audit.missingCitations.length) {
            hints.push(`MUST RESTORE EXACT CITATIONS: ${prev.audit.missingCitations.join(", ")}`);
          }
          if (prev?.audit.reasons.length) {
            hints.push(`ISSUES TO FIX: ${prev.audit.reasons.join("; ")}`);
          }
          return [
            `<<<${id}>>>`,
            hints.length > 0 ? hints.join("\n") : "[REFINEMENT NOTE: Block was omitted in Pass 1. Rewrite completely.]",
            `ORIGINAL:\n${p.protectedText}`,
            `<<<END_${id}>>>`,
          ].join("\n");
        })
        .join("\n\n");

      const pass2Raw = await callChetak12Completion(
        buildPass2SystemPrompt(),
        retryPayload,
        requestedModelTier === "chetak-1.2-low" ? "chetak-1.2-medium" : requestedModelTier,
        8192,
        0.95
      );
      if (pass2Raw) {
        const pass2Parsed = parsePlagiarismBatchResponse(pass2Raw, retryIds);
        for (const id of retryIds) {
          const p = preparedById.get(id)!;
          const rawCandidate = pass2Parsed[id];
          const cleanCandidate = rawCandidate ? sanitizeOutputBlock(rawCandidate, p.requiredTokens) : "";
          if (!cleanCandidate) {
            pass3Ids.push(id);
            continue;
          }
          const audit = auditRewrittenBlock(p.protectedText, cleanCandidate, p.requiredTokens, id);
          pass2Results.set(id, { text: cleanCandidate, audit });
          if (
            audit.maxConsecutiveMatch >= 4 ||
            audit.overlap4GramPct > 2 ||
            audit.contentTrigramOverlapPct > 10 ||
            audit.lexicalOverlapPct > 55 ||
            audit.aiStyleIssues.length > 0 ||
            audit.missingTokens.length > 0 ||
            audit.missingCitations.length > 0
          ) {
            pass3Ids.push(id);
          }
        }
      } else {
        pass3Ids.push(...retryIds);
      }
    }

    // Step 4: Pass 3 Surgical Sentence-Level OriginalityFixer (self-originality mode, no fake citations)
    let thirdPassCount = 0;
    const pass3Results = new Map<string, { text: string; audit: BlockAuditResult }>();
    const MAX_SENTENCE_FIXES_PER_REQUEST = 12;

    if (pass3Ids.length > 0 && Date.now() - requestStartedAt < 75_000) {
      const sentenceFixer = new OriginalityFixer(makeSentenceLlm(requestedModelTier, 0.85), {
        n: 4,
        threshold: 0.25,
        maxTries: 2,
        citeSources: false,
      });

      let sentenceBudgetUsed = 0;
      for (const id of pass3Ids) {
        if (Date.now() - requestStartedAt >= 75_000 || sentenceBudgetUsed >= MAX_SENTENCE_FIXES_PER_REQUEST) {
          break;
        }
        const p = preparedById.get(id)!;
        const currentBest = chooseBetterCandidate(p.protectedText, p.requiredTokens, id, [
          pass1Results.get(id) || null,
          pass2Results.get(id) || null,
        ]);
        const seedText = currentBest.usedFallback ? p.protectedText : currentBest.text;
        const needsSentencePass =
          currentBest.usedFallback ||
          currentBest.audit.scannerRiskPct > 15 ||
          currentBest.audit.maxConsecutiveMatch >= 4 ||
          currentBest.audit.overlap4GramPct > 2 ||
          currentBest.audit.aiStyleIssues.length > 0;
        if (!needsSentencePass) continue;

        const matches = sentenceFixer.check(seedText, { original: p.protectedText });
        if (matches.length === 0) continue;

        thirdPassCount += 1;
        const remainingBudget = MAX_SENTENCE_FIXES_PER_REQUEST - sentenceBudgetUsed;
        const targetedMatches = matches.slice(0, remainingBudget);
        let updatedText = seedText;
        for (const m of targetedMatches) {
          if (Date.now() - requestStartedAt >= 75_000) break;
          sentenceBudgetUsed += 1;
          const rewrittenSentence = await sentenceFixer.rewrite(m, p.protectedText, p.requiredTokens);
          if (rewrittenSentence) {
            const idx = updatedText.indexOf(m.sentence);
            if (idx !== -1) {
              updatedText =
                updatedText.slice(0, idx) +
                rewrittenSentence +
                updatedText.slice(idx + m.sentence.length);
            }
          }
        }

        const cleanCandidate = sanitizeOutputBlock(updatedText, p.requiredTokens);
        if (cleanCandidate) {
          const audit = auditRewrittenBlock(p.protectedText, cleanCandidate, p.requiredTokens, id);
          pass3Results.set(id, { text: cleanCandidate, audit });
        }
      }
    }

    // Step 5: Pick the best scanner-verified candidate across Pass 1, 2, 3 and restore ⟦T...⟧ tokens
    const rewrittenMap: Record<string, string> = {};
    const blockAudits: BlockAuditResult[] = [];
    let fallbackOriginalCount = 0;

    for (const p of prepared) {
      const winner = chooseBetterCandidate(p.protectedText, p.requiredTokens, p.id, [
        pass1Results.get(p.id) || null,
        pass2Results.get(p.id) || null,
        pass3Results.get(p.id) || null,
      ]);
      if (winner.usedFallback) fallbackOriginalCount += 1;
      const restoredText = restoreInlineTokens(winner.text, p.tokenMap);
      rewrittenMap[p.id] = restoredText;
      blockAudits.push(winner.audit);
    }

    // Credit was already atomically reserved before LLM calls
    const nextUsed = currentUsed;

    const usagePayload = {
      date: todayUtc,
      windowKey: usageWindowKey,
      used: nextUsed,
      limit: accountCreditLimit,
      remaining: isUserUnlimitedEmail ? 999999 : Math.max(0, accountCreditLimit - nextUsed),
      plan: isUserUnlimitedEmail ? "ultra" : effectivePlan,
      planName: isUserUnlimitedEmail ? "Unlimited" : planCfg.name,
      windowMinutes,
      renewLabel: isUserUnlimitedEmail ? "No usage cap" : planCfg.renewLabel,
      nextResetAt: getNextWindowResetIso(windowMinutes),
      allowsChetak12: canUseChetak12,
      unlimited: isUserUnlimitedEmail,
    };

    if (verifiedJob) {
      markJobBatchConsumed(verifiedJob.jobId, batchIndex, verifiedJob.exp);
    }

    const res = NextResponse.json({
      rewrittenMap,
      blockAudits,
      sourceMatches: [],
      needsReview: [],
      uncheckedBlockIds: [],
      warnings: [],
      secondPassCount,
      thirdPassCount,
      fallbackOriginalCount,
      model: "chetak-1.2",
      usage: usagePayload,
      ...(issuedJobToken ? { jobToken: issuedJobToken } : {}),
    });

    if (isFirstBatch && !isUserUnlimitedEmail && !persistentDb) {
      setSignedUsageCookie(res, accountKey, usageWindowKey, nextUsed, req);
    }
    return res;
  } catch (err: unknown) {
    console.error("[chetak-plagiarism]", err);
    return NextResponse.json({ error: "Processing failed. Please try again." }, { status: 500 });
  }
}
