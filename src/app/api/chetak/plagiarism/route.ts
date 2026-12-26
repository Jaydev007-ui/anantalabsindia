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

const MAX_BLOCKS_PER_BATCH = 25;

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
  "You are Chetak 1.2 Academic Plagiarism Remover by Ananta Labs India.",
  "Your mission is to deeply paraphrase and restructure each numbered academic prose block so that it achieves NEAR-ZERO textual overlap (< 10% 5-gram overlap, NEVER 6 or more consecutive words identical to the original) while preserving 100% scientific meaning, precision, and academic rigor.",
  "MANDATORY STRUCTURAL & ACCURACY RULES:",
  "1. COMPLETELY RESTRUCTURE every sentence: change clause ordering, voice (active/passive), sentence boundaries (split or merge clauses naturally), and academic phrasing. Do NOT do lazy synonym swaps.",
  "2. PRESERVE EVERY PROTECTED TOKEN VERBATIM: Any token shaped like `⟦T1⟧`, `⟦T2⟧`, `⟦X1⟧`, `⟦X2⟧`, etc. represents a locked mathematical equation, code snippet, hyperlink, DOI, or footnote XML node. You MUST keep EVERY single one exact, character-for-character, in its proper logical position. NEVER delete, alter, or translate them.",
  "3. PRESERVE 100% OF ALL FACTS, NUMBERS, PERCENTAGES, UNITS, P-VALUES, R² VALUES, AND CITATIONS (e.g., `[1]`, `[2–5]`, `(Author et al., 2024)`) verbatim with zero distortion or invention.",
  "4. NEVER add AI clichés ('delve into', 'tapestry', 'pivotal role', 'underscore the importance', 'it is worth noting that', 'multifaceted', 'realm of', 'ever-changing landscape', 'seamless', 'holistic approach'). Write like a senior Springer/Elsevier/IEEE journal author.",
  "5. Maintain approximately the same word count (80%–125% of original). Never summarize, truncate, or drop technical claims.",
  "6. STRICT OUTPUT FORMAT: Return EVERY block wrapped in the exact matching delimiter tags `<<<ID>>>` and `<<<END_ID>>>` with zero commentary, greetings, or explanations outside those tags.",
].join("\n\n");

function buildPass2SystemPrompt(): string {
  return [
    "You are Chetak 1.2 Deep Anti-Plagiarism Refinement Engine (Pass 2) by Ananta Labs India.",
    "The previous rewrite of these blocks failed automated n-gram overlap or fidelity verification.",
    "For each block, rewrite from scratch using a COMPLETELY DIFFERENT sentence architecture, argument sequence, and scholarly vocabulary:",
    "1. ELIMINATE every flagged overlapping phrase completely — NEVER reuse 5+ consecutive words from the ORIGINAL block.",
    "2. RESTORE 100% of any missing protected tokens (`⟦T1⟧`, `⟦X1⟧`, ...), citations (`[1]`, `(Author et al., 2024)`), and exact numeric values/SI units.",
    "3. Keep scientific accuracy 100% intact and word length within 80%–125% of the ORIGINAL block.",
    "4. Return ONLY the exact `<<<ID>>>` ... `<<<END_ID>>>` blocks with zero extra text.",
  ].join("\n\n");
}

function chooseBetterCandidate(
  origProtected: string,
  requiredTokens: string[],
  blockId: string,
  cand1: { text: string; audit: BlockAuditResult } | null,
  cand2: { text: string; audit: BlockAuditResult } | null
): { text: string; audit: BlockAuditResult; usedFallback: boolean } {
  const candidates = [cand1, cand2].filter(Boolean) as Array<{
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

  // Sort by: (1) fewest missing tokens, (2) fewest missing citations, (3) lowest overlapPct, (4) lowest maxConsecutiveMatch
  safeXmlCandidates.sort((a, b) => {
    if (a.audit.missingTokens.length !== b.audit.missingTokens.length) {
      return a.audit.missingTokens.length - b.audit.missingTokens.length;
    }
    if (a.audit.missingCitations.length !== b.audit.missingCitations.length) {
      return a.audit.missingCitations.length - b.audit.missingCitations.length;
    }
    if (a.audit.overlapPct !== b.audit.overlapPct) {
      return a.audit.overlapPct - b.audit.overlapPct;
    }
    return a.audit.maxConsecutiveMatch - b.audit.maxConsecutiveMatch;
  });

  const best = safeXmlCandidates[0];
  // Never accept an empty or severely mangled rewrite missing inline tokens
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
      return {
        id: b.id,
        original: b.text,
        protectedText: vault.protectedText,
        tokenMap: vault.tokenMap,
        requiredTokens: vault.requiredTokens,
      };
    });
    const preparedById = new Map(prepared.map((p) => [p.id, p]));
    const expectedIds = prepared.map((p) => p.id);

    // Step 2: Pass 1 deep academic restructuring
    const pass1Payload = buildPlagiarismBatchPayload(
      prepared.map((p) => ({ id: p.id, text: p.protectedText }))
    );
    const pass1Raw = await callChetak12Completion(
      PASS1_SYSTEM_PROMPT,
      pass1Payload,
      requestedModelTier,
      12288,
      0.5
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

    const pass1Parsed = parsePlagiarismBatchResponse(pass1Raw, expectedIds);
    const pass1Results = new Map<string, { text: string; audit: BlockAuditResult }>();
    const retryIds: string[] = [];

    for (const p of prepared) {
      const rewritten = pass1Parsed[p.id];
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

    // Step 3: Pass 2 automatic targeted refinement for any block exceeding overlap or fidelity bounds
    let secondPassCount = 0;
    const pass2Results = new Map<string, { text: string; audit: BlockAuditResult }>();

    if (retryIds.length > 0) {
      secondPassCount = retryIds.length;
      const retryPayload = retryIds
        .map((id) => {
          const p = preparedById.get(id)!;
          const prev = pass1Results.get(id);
          const hints: string[] = [];
          if (prev?.audit.overlappingPhrases.length) {
            hints.push(
              `FORBIDDEN OVERLAPPING PHRASES (do NOT repeat): ${prev.audit.overlappingPhrases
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
            hints.length > 0 ? `[REFINEMENT NOTES: ${hints.join(" | ")}]` : "[REFINEMENT NOTE: Block was omitted in Pass 1 — rewrite completely.]",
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
        0.65
      );
      if (pass2Raw) {
        const pass2Parsed = parsePlagiarismBatchResponse(pass2Raw, retryIds);
        for (const id of retryIds) {
          const p = preparedById.get(id)!;
          const candidate = pass2Parsed[id];
          if (!candidate) continue;
          // Remove any leaked refinement note line if echoed
          const cleanCandidate = candidate
            .replace(/^\[REFINEMENT NOTES?:[^\]]*\]\s*/i, "")
            .replace(/^ORIGINAL:\s*/i, "")
            .trim();
          if (!cleanCandidate) continue;
          const audit = auditRewrittenBlock(p.protectedText, cleanCandidate, p.requiredTokens, id);
          pass2Results.set(id, { text: cleanCandidate, audit });
        }
      }
    }

    // Step 4: Choose best verified candidate and restore inline ⟦T...⟧ tokens (keep ⟦X...⟧ intact)
    const rewrittenMap: Record<string, string> = {};
    const blockAudits: BlockAuditResult[] = [];
    let fallbackOriginalCount = 0;

    for (const p of prepared) {
      const winner = chooseBetterCandidate(
        p.protectedText,
        p.requiredTokens,
        p.id,
        pass1Results.get(p.id) || null,
        pass2Results.get(p.id) || null
      );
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
