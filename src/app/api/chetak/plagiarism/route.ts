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
  auditRewrittenBlock,
  buildPlagiarismBatchPayload,
  parsePlagiarismBatchResponse,
  protectInlineTokens,
  restoreInlineTokens,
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
  timeoutMs = 55000
): Promise<string | null> {
  if (!apiKey) return null;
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
    if (!res.ok) return null;
    const data = await res.json();
    const content = stripThinking(data?.choices?.[0]?.message?.content || "");
    return content.length > 0 ? content : null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

async function callGeminiOnce(
  apiKey: string,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number,
  temperature: number
): Promise<string | null> {
  if (!apiKey) return null;
  const models = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-3-flash-preview"];
  for (const model of models) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 50000);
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
              thinkingConfig: { thinkingBudget: 0 },
            },
          }),
        }
      );
      clearTimeout(timer);
      if (!res.ok) continue;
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
    } catch {
      clearTimeout(timer);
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
  maxTokens = 12288,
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

  // 1. Primary: Chetak 1.2 NVIDIA NIM Backend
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
        "nvidia/nemotron-3-ultra-550b-a55b",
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
        { chat_template_kwargs: { enable_thinking: false } },
        model.includes("ultra") ? 45000 : 50000
      );
      if (out) return out;
    }
  }

  // 2. Failover: Gemini
  if (GEMINI_API_KEY) {
    const out = await callGeminiOnce(GEMINI_API_KEY, systemPrompt, userPrompt, maxTokens, temperature);
    if (out) return out;
  }

  // 3. Failover: Groq
  if (GROQ_API_KEY) {
    for (const model of ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"]) {
      const out = await callOpenAICompatibleOnce(
        "https://api.groq.com/openai/v1/chat/completions",
        GROQ_API_KEY,
        model,
        systemPrompt,
        userPrompt,
        Math.min(maxTokens, 16384),
        temperature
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

const PASS1_SYSTEM_PROMPT = [
  "You are Chetak 1.2 Radical Academic Re-Authoring Engine by Ananta Labs India.",
  "Your job is to completely RE-AUTHOR each academic prose block from its underlying concepts so external plagiarism scanners (Turnitin, iThenticate, DrillBit, DupliChecker, QuillBot) find NEAR-ZERO similarity: ZERO 4-word consecutive matches, < 2% 4-gram overlap, < 8% content-word trigram overlap, and < 40% shared non-technical vocabulary.",
  "CRITICAL ANTI-SCANNER RULES:",
  "1. DO NOT PARAPHRASE SENTENCE-BY-SENTENCE OR DO SYNONYM SWAPS! First absorb the core meaning, then author brand-new sentences in a completely different rhetorical order: invert clause order, switch voice (active ↔ passive), split long sentences or combine short ones, and express cause-effect relationships from the opposite grammatical angle.",
  "2. REPLACE ALL non-technical phrasing, verbs, adjectives, prepositions, and transitions completely. Only exact scientific nouns, units, numbers, chemical/model names, and proper nouns may stay when unavoidable.",
  "3. PRESERVE EVERY PROTECTED TOKEN VERBATIM: Any token like `⟦T1⟧`, `⟦T2⟧`, `⟦X1⟧`, `⟦X2⟧` represents a locked mathematical equation, live Word/Zotero citation field, cross-reference, hyperlink, DOI, or footnote. Keep EVERY single token character-for-character inside the sentence where its meaning belongs (use any `[TOKEN HINTS]` line provided below to weave them in grammatically!).",
  "4. PRESERVE 100% OF ALL FACTS, EMPIRICAL NUMBERS, PERCENTAGES, UNITS, P-VALUES, R² VALUES, AND CITATIONS (`[1]`, `[2–5]`, `(Author et al., 2024)`) verbatim with zero distortion or invention.",
  "5. AVOID AI clichés ('delve into', 'tapestry', 'pivotal role', 'underscore the importance', 'it is worth noting that', 'multifaceted', 'realm of', 'ever-changing landscape', 'seamless', 'holistic approach'). Write like a senior Springer/Elsevier/IEEE author.",
  "6. Maintain roughly 80%–125% of original length. Return ONLY the exact `<<<ID>>>` ... `<<<END_ID>>>` blocks with zero commentary.",
].join("\n\n");

function buildPass2SystemPrompt(): string {
  return [
    "You are Chetak 1.2 Deep Anti-Plagiarism Refinement Engine (Pass 2) by Ananta Labs India.",
    "The previous draft of these blocks STILL triggered external-scanner similarity checks (verbatim 3/4-grams, mosaic content-word sequences, or high lexical overlap).",
    "RE-AUTHOR every block from scratch:",
    "1. STRICTLY BAN every flagged phrase listed under `BANNED PHRASES` — do NOT reuse even 3 consecutive words OR any listed content-word sequence from the original.",
    "2. Flip the entire paragraph structure: open with the consequence, implication, or methodology instead of the original opening phrase. Vary sentence count and rhythm.",
    "3. RESTORE 100% of required protected tokens (`⟦T...⟧`, `⟦X...⟧`), citations, and exact empirical numbers/SI units.",
    "4. Return ONLY `<<<ID>>>` ... `<<<END_ID>>>` blocks with zero commentary.",
  ].join("\n\n");
}

function buildPass3SystemPrompt(): string {
  return [
    "You are Chetak 1.2 Concept-Distillation Re-Author (Pass 3 — Maximum Originality) by Ananta Labs India.",
    "Two previous rewrites STILL showed elevated scanner similarity. Pretend you read the factual claims in a notebook and are now writing an entirely fresh paragraph for a different Q1 journal WITHOUT looking at the original wording:",
    "1. ZERO 4-word consecutive matches and ZERO mosaic patches — change BOTH sentence architecture AND non-technical vocabulary aggressively.",
    "2. Keep 100% of scientific facts, numbers, SI units, citations, and protected tokens (`⟦T...⟧`, `⟦X...⟧`) exact and grammatically natural.",
    "3. Avoid robotic filler and AI clichés. Match original depth (~80%–125% length).",
    "4. Return ONLY `<<<ID>>>` ... `<<<END_ID>>>` blocks with zero extra text.",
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
  // 3) Lowest scannerRiskPct (weighted 4-gram + 3-gram + content-trigram + lexical risk!)
  // 4) Shortest maxConsecutiveMatch
  // 5) Lowest contentTrigramOverlapPct
  safeXmlCandidates.sort((a, b) => {
    if (a.audit.missingTokens.length !== b.audit.missingTokens.length) {
      return a.audit.missingTokens.length - b.audit.missingTokens.length;
    }
    if (a.audit.missingCitations.length !== b.audit.missingCitations.length) {
      return a.audit.missingCitations.length - b.audit.missingCitations.length;
    }
    if (a.audit.scannerRiskPct !== b.audit.scannerRiskPct) {
      return a.audit.scannerRiskPct - b.audit.scannerRiskPct;
    }
    if (a.audit.maxConsecutiveMatch !== b.audit.maxConsecutiveMatch) {
      return a.audit.maxConsecutiveMatch - b.audit.maxConsecutiveMatch;
    }
    return a.audit.contentTrigramOverlapPct - b.audit.contentTrigramOverlapPct;
  });

  const best = safeXmlCandidates[0];
  if (best.audit.missingTokens.length > 0 || best.audit.wordRatio < 0.35) {
    return {
      text: origProtected,
      audit: auditRewrittenBlock(origProtected, origProtected, requiredTokens, blockId),
      usedFallback: true,
    };
  }

  return { text: best.text, audit: best.audit, usedFallback: false };
}

export async function POST(req: NextRequest) {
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
            ? `[TOKEN HINTS — keep exact token symbols: ${hintParts.slice(0, 12).join(", ")}]`
            : "",
      };
    });
    const preparedById = new Map(prepared.map((p) => [p.id, p]));
    const expectedIds = prepared.map((p) => p.id);

    // Step 2: Pass 1 Radical Academic Re-Authoring (temp 0.65)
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
      12288,
      0.65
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

    const sanitizeOutputBlock = (raw: string): string =>
      raw
        .replace(/^\[TOKEN HINTS?:[^\]]*\]\s*/im, "")
        .replace(/^\[REFINEMENT NOTES?:[^\]]*\]\s*/im, "")
        .replace(/^BANNED PHRASES?:[^\n]*\n?/im, "")
        .replace(/^ORIGINAL:\s*/im, "")
        .trim();

    const pass1Parsed = parsePlagiarismBatchResponse(pass1Raw, expectedIds);
    const pass1Results = new Map<string, { text: string; audit: BlockAuditResult }>();
    const retryIds: string[] = [];

    for (const p of prepared) {
      const rawRewritten = pass1Parsed[p.id];
      const rewritten = rawRewritten ? sanitizeOutputBlock(rawRewritten) : "";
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

    // Step 3: Pass 2 Deep Anti-Plagiarism Refinement (temp 0.78) with explicit banned 3/4-grams & content phrases
    let secondPassCount = 0;
    const pass2Results = new Map<string, { text: string; audit: BlockAuditResult }>();
    const pass3Ids: string[] = [];

    if (retryIds.length > 0) {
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
            hints.length > 0 ? hints.join("\n") : "[REFINEMENT NOTE: Block was omitted in Pass 1 — rewrite completely.]",
            `ORIGINAL:\n${p.protectedText}`,
            `<<<END_${id}>>>`,
          ].join("\n");
        })
        .join("\n\n");

      const pass2Raw = await callChetak12Completion(
        buildPass2SystemPrompt(),
        retryPayload,
        requestedModelTier === "chetak-1.2-low" ? "chetak-1.2-medium" : requestedModelTier,
        12288,
        0.78
      );
      if (pass2Raw) {
        const pass2Parsed = parsePlagiarismBatchResponse(pass2Raw, retryIds);
        for (const id of retryIds) {
          const p = preparedById.get(id)!;
          const rawCandidate = pass2Parsed[id];
          const cleanCandidate = rawCandidate ? sanitizeOutputBlock(rawCandidate) : "";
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
            audit.lexicalOverlapPct > 50 ||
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

    // Step 4: Pass 3 Concept-Distillation Re-Author (temp 0.85, highest Chetak 1.2 tier)
    let thirdPassCount = 0;
    const pass3Results = new Map<string, { text: string; audit: BlockAuditResult }>();

    if (pass3Ids.length > 0) {
      thirdPassCount = pass3Ids.length;
      const pass3Payload = pass3Ids
        .map((id) => {
          const p = preparedById.get(id)!;
          const prev = pass2Results.get(id) || pass1Results.get(id);
          const notes: string[] = [];
          if (p.tokenHintLine) notes.push(p.tokenHintLine);
          if (prev?.audit.overlappingPhrases.length) {
            notes.push(
              `BANNED PHRASES (ELIMINATE ALL): ${prev.audit.overlappingPhrases
                .map((ph) => `"${ph}"`)
                .join(", ")}`
            );
          }
          if (prev?.audit.missingTokens.length) {
            notes.push(`REQUIRED TOKENS: ${prev.audit.missingTokens.join(", ")}`);
          }
          if (prev?.audit.missingCitations.length) {
            notes.push(`REQUIRED CITATIONS: ${prev.audit.missingCitations.join(", ")}`);
          }
          return [
            `<<<${id}>>>`,
            notes.join("\n"),
            `ORIGINAL:\n${p.protectedText}`,
            `<<<END_${id}>>>`,
          ].join("\n");
        })
        .join("\n\n");

      const pass3Raw = await callChetak12Completion(
        buildPass3SystemPrompt(),
        pass3Payload,
        "chetak-1.2-high",
        12288,
        0.85
      );
      if (pass3Raw) {
        const pass3Parsed = parsePlagiarismBatchResponse(pass3Raw, pass3Ids);
        for (const id of pass3Ids) {
          const p = preparedById.get(id)!;
          const rawCandidate = pass3Parsed[id];
          const cleanCandidate = rawCandidate ? sanitizeOutputBlock(rawCandidate) : "";
          if (!cleanCandidate) continue;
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
