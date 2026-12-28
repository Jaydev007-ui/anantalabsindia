import { NextRequest, NextResponse } from "next/server";
import {
  getAuthenticatedUser,
  readSignedUsageCookie,
  setSignedUsageCookie,
} from "@/lib/chetakAuth";
import {
  getDailyUsageCount,
  getTodayUtcDate,
  hasPersistentChetakDb,
  incrementDailyUsageCount,
  isUnlimitedEmail,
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
  topP = 0.94
): Promise<string | null> {
  if (!apiKey) return null;
  const models = ["gemini-3-flash-preview", "gemini-3.1-flash-lite"];
  for (const model of models) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35000);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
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
      if (!res.ok) {
        console.warn(`[chetak-plagiarism] Gemini ${model} returned HTTP ${res.status}`);
        continue;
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
    } catch (err) {
      clearTimeout(timer);
      const msg = err instanceof Error ? err.message : "unknown error";
      console.warn(`[chetak-plagiarism] Gemini ${model} failed: ${msg}`);
      continue;
    }
  }
  return null;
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
  temperature = 0.45
): Promise<string | null> {
  const NVIDIA_API_KEY = (process.env.NVIDIA_API_KEY || "").trim();
  const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  const GROQ_API_KEY = (process.env.GROQ_API_KEY || "").trim();
  const ANTHROPIC_API_KEY = (process.env.ANTHROPIC_API_KEY || "").trim();
  const OPENAI_API_KEY = (process.env.OPENAI_API_KEY || "").trim();
  const CEREBRAS_API_KEY = (process.env.CEREBRAS_API_KEY || "").trim();
  const SAMBANOVA_API_KEY = (process.env.SAMBANOVA_API_KEY || "").trim();
  const OPENROUTER_API_KEY = (process.env.OPENROUTER_API_KEY || "").trim();
  const MISTRAL_API_KEY = (process.env.MISTRAL_API_KEY || "").trim();

  // 1. Primary: Gemini 3 Flash (best anti-list, high-burstiness, natural human prose)
  if (GEMINI_API_KEY) {
    const out = await callGeminiOnce(GEMINI_API_KEY, systemPrompt, userPrompt, maxTokens, temperature, 0.94);
    if (out) return out;
  }

  // 2. Failover: Groq (gpt-oss-120b avoids comma-list spam)
  if (GROQ_API_KEY) {
    for (const model of ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"]) {
      const out = await callOpenAICompatibleOnce(
        "https://api.groq.com/openai/v1/chat/completions",
        GROQ_API_KEY,
        model,
        systemPrompt,
        userPrompt,
        Math.min(maxTokens, 8192),
        temperature,
        { top_p: 0.94 }
      );
      if (out) return out;
    }
  }

  // 3. Failover: Chetak 1.2 NVIDIA NIM Backend
  if (NVIDIA_API_KEY) {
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
      const out = await callOpenAICompatibleOnce(
        "https://integrate.api.nvidia.com/v1/chat/completions",
        NVIDIA_API_KEY,
        model,
        systemPrompt,
        userPrompt,
        maxTokens,
        temperature,
        { chat_template_kwargs: { enable_thinking: false }, top_p: 0.94 },
        35000
      );
      if (out) return out;
    }
  }

  // 4. Failover: Anthropic
  if (ANTHROPIC_API_KEY) {
    const out = await callAnthropicOnce(ANTHROPIC_API_KEY, systemPrompt, userPrompt, maxTokens, temperature);
    if (out) return out;
  }

  // 5. Failover: OpenAI
  if (OPENAI_API_KEY) {
    const out = await callOpenAICompatibleOnce(
      "https://api.openai.com/v1/chat/completions",
      OPENAI_API_KEY,
      "gpt-4o",
      systemPrompt,
      userPrompt,
      maxTokens,
      temperature
    );
    if (out) return out;
  }

  // 6. Failover: Cerebras
  if (CEREBRAS_API_KEY) {
    const out = await callOpenAICompatibleOnce(
      "https://api.cerebras.ai/v1/chat/completions",
      CEREBRAS_API_KEY,
      "llama-3.3-70b",
      systemPrompt,
      userPrompt,
      maxTokens,
      temperature
    );
    if (out) return out;
  }

  // 7. Failover: SambaNova
  if (SAMBANOVA_API_KEY) {
    const out = await callOpenAICompatibleOnce(
      "https://api.sambanova.ai/v1/chat/completions",
      SAMBANOVA_API_KEY,
      "Meta-Llama-3.3-70B-Instruct",
      systemPrompt,
      userPrompt,
      maxTokens,
      temperature
    );
    if (out) return out;
  }

  // 8. Failover: OpenRouter
  if (OPENROUTER_API_KEY) {
    for (const model of ["meta-llama/llama-3.3-70b-instruct:free", "qwen/qwen-2.5-72b-instruct:free"]) {
      const out = await callOpenAICompatibleOnce(
        "https://openrouter.ai/api/v1/chat/completions",
        OPENROUTER_API_KEY,
        model,
        systemPrompt,
        userPrompt,
        maxTokens,
        temperature
      );
      if (out) return out;
    }
  }

  // 9. Failover: Mistral
  if (MISTRAL_API_KEY) {
    const out = await callOpenAICompatibleOnce(
      "https://api.mistral.ai/v1/chat/completions",
      MISTRAL_API_KEY,
      "mistral-small-latest",
      systemPrompt,
      userPrompt,
      maxTokens,
      temperature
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

  // Rank candidates:
  // 1) Fewest missing protected tokens
  // 2) Fewest missing citations
  // 3) Prefer candidates with zero AI-style issues when scanner risk is already acceptable (<= 25%)
  // 4) Lowest scannerRiskPct
  // 5) Shortest maxConsecutiveMatch
  // 6) Fewest aiStyleIssues
  // 7) Lowest contentTrigramOverlapPct
  safeXmlCandidates.sort((a, b) => {
    if (a.audit.missingTokens.length !== b.audit.missingTokens.length) {
      return a.audit.missingTokens.length - b.audit.missingTokens.length;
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
  if (best.audit.missingTokens.length > 0 || best.audit.wordRatio < 0.30) {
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

function parseReferenceSources(raw: unknown): Record<string, string> {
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
    const batchIndex = Math.max(0, Number(body?.batchIndex) || 0);
    const rawTokenHints =
      body?.tokenHints && typeof body.tokenHints === "object" && !Array.isArray(body.tokenHints)
        ? (body.tokenHints as Record<string, unknown>)
        : {};
    const requestedModelTier =
      typeof body?.model_tier === "string" && body.model_tier.startsWith("chetak-1.2")
        ? body.model_tier
        : "chetak-1.2-medium";
    const referenceSources = parseReferenceSources(body?.sources);
    const hasReferenceSources = Object.keys(referenceSources).length > 0;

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

    // Rolling plan credit check — charge 1 credit ONLY on batchIndex === 0
    const accountKey = `user:${authUser.id}`;
    const isFirstBatch = batchIndex === 0;
    const accountCreditLimit = isUserUnlimitedEmail ? 999999 : planCfg.credits;
    const windowMinutes = planCfg.windowMinutes;
    const usageWindowKey = getUsageWindowKey(windowMinutes);
    const todayUtc = getTodayUtcDate();
    const persistentDb = hasPersistentChetakDb();

    const dbUsed = await getDailyUsageCount(accountKey, usageWindowKey);
    const cookieUsed = readSignedUsageCookie(req, accountKey, usageWindowKey);
    const currentUsed = persistentDb ? dbUsed : Math.max(dbUsed, cookieUsed);

    if (isFirstBatch && !isUserUnlimitedEmail && currentUsed >= accountCreditLimit) {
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
      let fallbackOriginalCount = 0;

      for (const p of prepared) {
        if (Date.now() - requestStartedAt >= 90_000) {
          rewrittenMap[p.id] = restoreInlineTokens(p.protectedText, p.tokenMap);
          blockAudits.push(auditRewrittenBlock(p.protectedText, p.protectedText, p.requiredTokens, p.id));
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

      if (isFirstBatch && !isUserUnlimitedEmail) {
        await incrementDailyUsageCount(accountKey, usageWindowKey);
      }
      const nextUsed = isFirstBatch && !isUserUnlimitedEmail ? currentUsed + 1 : currentUsed;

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

      const res = NextResponse.json({
        rewrittenMap,
        blockAudits,
        sourceMatches,
        needsReview,
        secondPassCount: 0,
        thirdPassCount: 0,
        fallbackOriginalCount,
        model: "chetak-1.2",
        usage: usagePayload,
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
    const pass1Raw = await callChetak12Completion(
      PASS1_SYSTEM_PROMPT,
      pass1Payload,
      requestedModelTier,
      8192,
      0.90
    );
    if (!pass1Raw) {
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

    // Increment credit strictly once on batchIndex === 0
    if (isFirstBatch && !isUserUnlimitedEmail) {
      await incrementDailyUsageCount(accountKey, usageWindowKey);
    }
    const nextUsed = isFirstBatch && !isUserUnlimitedEmail ? currentUsed + 1 : currentUsed;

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

    const res = NextResponse.json({
      rewrittenMap,
      blockAudits,
      sourceMatches: [],
      needsReview: [],
      secondPassCount,
      thirdPassCount,
      fallbackOriginalCount,
      model: "chetak-1.2",
      usage: usagePayload,
    });

    if (isFirstBatch && !isUserUnlimitedEmail && !persistentDb) {
      setSignedUsageCookie(res, accountKey, usageWindowKey, nextUsed, req);
    }
    return res;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Plagiarism removal failed.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
