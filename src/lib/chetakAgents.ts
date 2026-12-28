// Chetak 1.1 — Collaborative Multi-Agent Scientific Paper, Journal Finder & Humanizer Orchestrator
// Coordinates:
//   1. Planner Agent (mode-aware: General GPT, Research AI Paper Architect, Find Journal, Document Writer, Math & Code)
//   2. Journal, Conference & Web Research Agent (OpenAlex Journals/Conferences, CrossRef, arXiv, Wikipedia)
//   3. Math & Verification Agent (SI dimensional consistency & numbered equation rules)
//   4. Scientific Synthesis & Academic Humanizer Agent (Springer Technical Paper format + strong humanization)

import {
  DiscoveredJournal,
  VerifiedSource,
  extractSearchQuery,
  formatSourcesForPrompt,
  getAcademicRecencyWindow,
  runAutoScientificWebSearch,
  shouldAutoSearchWeb,
} from "./chetakWebSearch";
import {
  MAX_DOCUMENT_PAGES,
  ManuscriptPartSpec,
  WORDS_PER_PAGE,
  detectRequestedPages,
} from "./chetakChunker";
import {
  GoMathResult,
  GoWebSnippet,
  buildOpenWebQuery,
  fetchOpenInternetForGo,
  shouldFetchOpenInternetForGo,
  tryDeterministicMath,
} from "./chetakGoWebEngine";

export interface AgentStepEvent {
  id: string;
  agent: string;
  status: "running" | "done" | "skipped";
  detail: string;
}

export interface AgentPlan {
  domain: string;
  taskType:
    | "chetak_go_everyday"
    | "research_interview"
    | "full_scientific_paper"
    | "paper_section_part"
    | "document_edit_chunk"
    | "find_journal_conference"
    | "humanize_rewrite"
    | "literature_review"
    | "math_derivation"
    | "document_analysis"
    | "general_scientific";
  needsWebSearch: boolean;
  includeConferences: boolean;
  needsMathAudit: boolean;
  wantsReferences: boolean;
  wantsDiagrams: boolean;
  diagramRequiresUpgrade: boolean;
  openCanvas: boolean;
  hasUserFindings: boolean;
  requestedPages: number | null;
  requestedWords: number | null;
  requestedIntroWords: number | null;
  requestedRefCount: number | null;
  searchQuery: string;
  requiredSections: string[];
}

export function detectWantsDiagrams(text: string): boolean {
  if (/\b(no\s+(?:images?|graphs?|diagrams?|figures?|charts?)|without\s+(?:images?|graphs?|diagrams?|figures?|charts?)|skip\s+(?:images?|graphs?|diagrams?))\b/i.test(text)) {
    return false;
  }
  return /\b(add|include|generate|create|draw|with|yes.*)\s*(?:scientific\s+)?(?:images?|graphs?|diagrams?|figures?|plots?|charts?|schematics?)\b/i.test(text) ||
    /\b(?:images?|graphs?|diagrams?|figures?)\s*[:=]\s*yes\b/i.test(text);
}

export function detectRequestedIntroWords(text: string): number | null {
  const patterns = [
    /\b(?:intro(?:duction)?)\s*(?:length|size|words?|of|:)?\s*(?:around|about|approx\.?|~)?\s*(\d{3,5})\s*(?:words?)?\b/i,
    /\b(\d{3,5})\s*words?\s*(?:for|in|of)\s*(?:the\s+)?intro(?:duction)?\b/i,
  ];
  for (const pat of patterns) {
    const m = text.match(pat);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n >= 150) return n;
    }
  }
  return null;
}

export function detectRequestedRefCount(text: string): number | null {
  const patterns = [
    /\b(\d{1,3})\s*(?:references?|citations?|refs?|sources?|papers?)\b/i,
    /\b(?:references?|citations?|refs?)\s*(?:needed|count|number|:|=)?\s*(\d{1,3})\b/i,
  ];
  for (const pat of patterns) {
    const m = text.match(pat);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n >= 1 && n <= 100) return n;
    }
  }
  return null;
}

export const SPRINGER_TECHNICAL_PAPER_FORMAT = [
  "MANDATORY FULL SCIENTIFIC PAPER FORMAT (Springer Technical Paper Standard):",
  "1. **Title** (`# Full Technical Paper Title`) + **Author / Affiliation / Keywords** line (`**Keywords:** Term 1 · Term 2 · Term 3 · Term 4 · Term 5`).",
  "2. **Abstract**: One cohesive, high-density scientific paragraph covering: industrial/scientific context → three explicit novelty contributions → experimental/modelling methodology → key quantitative results with exact units & uncertainties → economic/practical significance.",
  "3. **Nomenclature / Abbreviations**: Clean Markdown table (`| Symbol | Definition | SI Unit |`) listing every variable, Greek letter, and acronym used in the manuscript.",
  "4. **1. Introduction** (HIGH-DEPTH SPRINGER STANDARD — typically 900–1,500+ words or the exact word count requested by the user): Write a rich, multi-paragraph scholarly Introduction covering: (a) global/industrial scale and technical motivation with quantitative context, (b) conventional baseline limitations, (c) critical chronological progression of prior literature (geometry, materials, enhancement methods, storage/integration, second-law/economic assessments) citing real works sequentially as `[1]`, `[2]`, `[3]`..., (d) **three explicit, tightly argued research gaps** explaining why existing studies cannot be transferred directly, and (e) clearly enumerated research objectives `(i)–(v)`.",
  "5. **2. Materials and Methods**:",
  "   - `2.1 System / Experimental Setup` (with Markdown specification Table 1 & operating parameters Table 2)",
  "   - `2.2 Operating Principle & Architecture`",
  "   - `2.3 Thermophysical / Baseline Properties` (Table 3)",
  "   - `2.4 Instrumentation & Data Acquisition` (Table 4)",
  "   - `2.5 Experimental Procedure & Replication Criteria`",
  "   - `2.6 Uncertainty / Error Analysis` (Kline–McClintock root-sum-square equation `(1)` + variance contribution Table 5)",
  "6. **3. Mathematical Modelling**: Explicit modelling assumptions followed by numbered subsections (`3.1 Core/Energy Analysis`, `3.2 Performance/Loss/Hydraulic Analysis`, `3.3 Second-Law / Advanced Analysis`, `3.4 Economic & Environmental / Impact Analysis`) with cleanly numbered display equations `$$...$$ (2)`, `(3)`, ... and exact SI units.",
  "7. **4. Results and Discussion**: Parametric subsections (`4.1`–`4.x`), quantitative results tables, validation against established literature correlations, comparative literature table (`Present study` vs. published works), and scale-up / practical implications.",
  "8. **5. Conclusions**: Synthesis of 3 major non-obvious conclusions + Principal Findings Summary Table, followed by:",
  "   - `5.1 Limitations` — numbered `(i)–(vi)` honest technical bounds",
  "   - `5.2 Future Work` — lettered `(a)–(e)` concrete next steps with proposed test matrix",
  "9. **Declarations**: `Author contributions`, `Funding`, `Data availability`, `Conflict of interest`, `Ethical approval`.",
  "10. **References**: Numbered Springer-style journal references (`1. Author A, Author B (Year) Title. Journal Vol:Pages. DOI`) — strictly real, verified citations only.",
].join("\n");

export const ZERO_FAKE_DATA_DIRECTIVE = [
  "STRICT ZERO-FABRICATION / NO FAKE DATA POLICY (NON-NEGOTIABLE):",
  "- Chetak AI is a scientific paper drafting, structuring, and refinement partner — NEVER an inventor of fake data.",
  "- NEVER fabricate, invent, or guess unprovided experimental measurements, lab readings, clinical counts, sample sizes, p-values, R^2 values, survey percentages, or instrument logs.",
  "- When `<attached_user_document>` contains real research findings, tables, datasets, or lab notes, use and cite those EXACT numbers faithfully without altering them.",
  "- When NO experimental dataset is provided for an empirical slot: either frame that section strictly around verified published literature benchmarks (cited `[1]`, `[2]`...) OR place explicit `[INSERT YOUR MEASURED VALUE]` placeholders inside tables so the author inserts their real readings cleanly.",
].join("\n");

export const ACADEMIC_HUMANIZER_DIRECTIVE = [
  "STRONG ANTI-AI-DETECTOR HUMAN WRITING DIRECTIVE:",
  "- KILL INLINE COMMA LISTS: Never stack 3-item to 5-item comma lists ('A, B, C, and D'). Allow at most one short comma list per paragraph. Break grouped items into natural pairs, contrasting clauses, or cause-and-effect sentences.",
  "- FORCE REAL BURSTINESS: Alternate very short, direct sentences (5 to 10 words) with longer, flowing explanations (22 to 36 words). Never write three medium-length sentences (13 to 19 words) in a row.",
  "- REAL HUMAN VOICE: Write like an experienced practitioner explaining their work directly, not an AI summarizing bullet points. Vary sentence openings and avoid robotic templates ('address these needs', 'meet competing demands such as', 'offer different X, Y, and Z', 'can help A, B, C, and D', 'A useful roadmap includes', 'should be studied together', 'supports X but does not prove Y').",
  "- AVOID KEYWORD ECHOING: Do not repeat the same key noun in every sentence. Use natural pronouns and referents ('these blends', 'that shift', 'those layers', 'it') once introduced.",
  "- START WITH THE POINT, CUT FILLER, AND STOP WHEN DONE: Skip generic openings, repetition, and closing wrap-ups.",
  "- USE SIMPLE LANGUAGE: Prefer everyday words and strong active verbs. Ban AI buzzwords ('delve', 'robust', 'pivotal', 'transformative', 'cutting-edge', 'showcasing', 'underscoring', 'tapestry', 'multifaceted', 'game-changer', 'seamless', 'holistic approach', 'testament to', 'realm of', 'ever-changing landscape', 'it is worth noting that', 'leverage', 'utilize', 'facilitate').",
  "- AVOID CANNED TRANSITIONS AND FORMULAS: Never use 'Moreover,', 'Furthermore,', 'Additionally,', or 'not only X, but also Y'.",
  "- USE NATURAL PUNCTUATION: Never use em dashes. Avoid excessive punctuation.",
  "- MATCH THE CONTEXT AND PRESERVE VOICE: Keep WhatsApp or casual messages casual, emails professional without sounding robotic, and technical prose clear and direct.",
  "- PRESERVE 100% ACCURACY: Keep every mathematical equation (`$$...$$`, `$...$`), numerical value, numeric range, SI unit, table, verified citation, and `[[CHETAK_FIGURE_N]]` token completely intact.",
].join("\n");

export function detectRequestedWordCount(prompt: string): number | null {
  const m = prompt.match(/\b(\d{3,5})\s*(?:\+\s*)?(?:words?|word\s+count)\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 100 ? n : null;
}

export interface ChetakGoIntentProfile {
  intentCategory: string;
  responseStyle: string;
  needsMath: boolean;
  isCoding: boolean;
  wantsComparison: boolean;
  wantsDraft: boolean;
}

export function runChetakGoIntentAgent(
  prompt: string,
  hasAttachment: boolean,
  fullConversationText = ""
): ChetakGoIntentProfile {
  const text = `${prompt} ${fullConversationText ? "" : ""}`.trim();
  const isCoding = /\b(code|python|javascript|typescript|react|next\.?js|sql|html|css|bug|error|debug|script|api|function|algorithm|git|docker|java|c\+\+|rust|node|regex|json)\b/i.test(text);
  const wantsDraft = /\b(email|letter|message|whatsapp|resume|cv|cover letter|caption|speech|essay|rewrite|grammar|translate|summarize|summary|bio|tweet|post|draft|apology|invitation)\b/i.test(text);
  const wantsComparison = /\b(compare|vs\.?|versus|difference between|pros and cons|table|best .* options?)\b/i.test(text);
  const isEveryday = /\b(recipe|cook|food|diet|workout|fitness|travel|itinerary|trip|plan my|routine|habit|gift|movie|book|advice|tips|how to|budget|shopping|weekend|career|interview|study plan|hello|hi\b|hey\b|good morning|good evening|good afternoon|thanks|thank you|joke|story)\b/i.test(text);
  const isMath = /\b(solve|calculate|equation|formula|integral|derivative|matrix|probability|emi|interest|percentage|profit|loss|ratio|algebra|geometry|calculus|statistics|derive|si unit|math)\b/i.test(text);
  const isScience = /\b(physics|chemistry|biology|quantum|thermodynamic|fluid|circuit|motor|solar|engine|material|cell|dna|space|astronomy|climate|engineering|energy|atom|molecule)\b/i.test(text);
  const isBusiness = /\b(business|startup|marketing|sales|strategy|roadmap|pricing|kpi|schedule|checklist|productivity|proposal|pitch)\b/i.test(text);

  let intentCategory = "General Knowledge";
  let responseStyle = "clear & direct answer";

  if (hasAttachment) {
    intentCategory = "Document & File Q&A";
    responseStyle = "grounded document analysis";
  } else if (isCoding) {
    intentCategory = "Coding & Software";
    responseStyle = "code-first runnable solution";
  } else if (wantsDraft) {
    intentCategory = "Writing & Communication";
    responseStyle = "ready-to-use natural draft";
  } else if (isEveryday) {
    intentCategory = "Everyday & Practical Life";
    responseStyle = "warm, practical & direct";
  } else if (isMath) {
    intentCategory = "Math & Quantitative";
    responseStyle = "step-by-step verified math";
  } else if (isScience) {
    intentCategory = "Science & Engineering";
    responseStyle = "clear structured explanation";
  } else if (isBusiness) {
    intentCategory = "Business & Productivity";
    responseStyle = "actionable structured plan";
  }

  return {
    intentCategory,
    responseStyle,
    needsMath: isMath,
    isCoding,
    wantsComparison,
    wantsDraft,
  };
}

export function runChetakGoReasoningAgent(
  profile: ChetakGoIntentProfile,
  hasAttachment: boolean
): { summary: string; blueprint: string } {
  if (hasAttachment) {
    return {
      summary: "Document outline • grounded key takeaways",
      blueprint:
        "REASONING & STRUCTURE BLUEPRINT:\n- Ground every claim strictly in `<attached_user_document>`.\n- Lead with a crisp summary answer, then organize key facts, steps, or tables cleanly.\n- Do NOT force academic paper sections or invent unstated numbers.",
    };
  }
  if (profile.isCoding) {
    return {
      summary: "Code-first blueprint • clean runnable snippet",
      blueprint:
        "REASONING & STRUCTURE BLUEPRINT:\n- Provide the direct, runnable code solution first inside clean fenced code blocks with the language tag.\n- Briefly explain how it works, key edge cases, and usage steps without fluff.",
    };
  }
  if (profile.wantsDraft) {
    return {
      summary: "Ready-to-use draft • natural tone",
      blueprint:
        "REASONING & STRUCTURE BLUEPRINT:\n- Deliver the polished, ready-to-copy draft immediately in a natural human voice matching the situation.\n- Keep optional variations or tweaks brief at the end only when genuinely helpful.",
    };
  }
  if (profile.wantsComparison) {
    return {
      summary: "Comparison table + practical takeaway",
      blueprint:
        "REASONING & STRUCTURE BLUEPRINT:\n- Use a crisp Markdown comparison table covering the key criteria.\n- End with a short, practical recommendation tailored to different needs.",
    };
  }
  if (profile.needsMath) {
    return {
      summary: "Step-by-step reasoning + clear result",
      blueprint:
        "REASONING & STRUCTURE BLUEPRINT:\n- State the given values and formula cleanly using KaTeX (`$` / `$$`).\n- Show each calculation step transparently and highlight the final answer clearly.",
    };
  }
  if (profile.intentCategory === "Everyday & Practical Life") {
    return {
      summary: "Natural everyday flow • actionable steps",
      blueprint:
        "REASONING & STRUCTURE BLUEPRINT:\n- Respond warmly, naturally, and practically like a helpful everyday assistant.\n- Use crisp bullets or numbered steps when outlining plans, tips, recipes, or itineraries — never force formal academic headers.",
    };
  }
  return {
    summary: "Direct answer • structured clarity",
    blueprint:
      "REASONING & STRUCTURE BLUEPRINT:\n- Lead with the direct answer in 1–2 crisp sentences.\n- Follow with clear, scannable sections, bullets, or a compact Markdown table only where it aids understanding.",
  };
}

export function runChetakGoQualityAgent(
  profile: ChetakGoIntentProfile,
  humanize: boolean
): { summary: string; guardrails: string } {
  const checks: string[] = [
    "- Write in a natural, conversational, human-friendly voice — avoid robotic filler and AI clichés.",
    "- Never fabricate numbers, quotes, URLs, or facts; be transparent if something depends on missing user context.",
    "- Strictly NO academic paper references, DOIs, bibliography sections, or citation tags (`[1]`, `[S1]`).",
    "- Right-size the length: concise for simple day-to-day questions, thorough when the user asks for depth.",
  ];
  let summary = "Accuracy, natural tone & clarity armed";

  if (profile.needsMath) {
    checks.unshift("- Double-check arithmetic, signs, formulas, percentages, and units before outputting the final answer.");
    summary = "Math & clarity verification armed";
  } else if (profile.isCoding) {
    checks.unshift("- Verify syntax, imports, variable names, and obvious edge cases so the code works cleanly.");
    summary = "Code syntax & clarity audit armed";
  } else if (humanize) {
    summary = "Humanized tone, accuracy & clarity armed";
  }

  return {
    summary,
    guardrails: `CLARITY & ACCURACY AUDIT:\n${checks.join("\n")}`,
  };
}

export function runPlannerAgent(
  prompt: string,
  mode: string,
  hasAttachment: boolean,
  turnCount: number,
  isHumanizeRequest = false,
  fullConversationText = "",
  modelTier = "chetak-1.1",
  skipDiagrams = false,
  options?: {
    primaryTopic?: string;
    groundingContext?: string;
    partInfo?: ManuscriptPartSpec | null;
    editChunkInfo?: { chunkIndex: number; totalChunks: number; editInstruction: string } | null;
  }
): AgentPlan {
  const combinedText = fullConversationText || prompt;
  const cleanGroundingPreview = options?.groundingContext
    ? options.groundingContext
        .replace(/---\s*RESEARCH FINDINGS FILE[^-]+---/gi, " ")
        .replace(/!\[[^\]]*\]\(data:image\/[^)]+\)/gi, " ")
        .replace(/[#*_`>|]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 700)
    : "";
  const topicSeed = [cleanGroundingPreview, options?.primaryTopic?.trim(), prompt]
    .filter(Boolean)
    .join(" ")
    .trim() || combinedText;
  const lower = prompt.toLowerCase();
  const requestedPages = detectRequestedPages(combinedText);
  const rawRequestedWords = detectRequestedWordCount(combinedText);
  const requestedWords =
    rawRequestedWords ||
    (requestedPages ? Math.min(MAX_DOCUMENT_PAGES * WORDS_PER_PAGE, requestedPages * WORDS_PER_PAGE) : null);
  const requestedIntroWords = detectRequestedIntroWords(combinedText);
  const requestedRefCount = detectRequestedRefCount(combinedText);
  const isChetakGo = modelTier === "chetak-go";
  const isChetak12 = typeof modelTier === "string" && modelTier.startsWith("chetak-1.2");
  const wantsDiagrams = !skipDiagrams && detectWantsDiagrams(combinedText);
  const diagramRequiresUpgrade = wantsDiagrams && !isChetak12;

  let domain = "Multidisciplinary Science & Engineering";
  if (/\b(solar|thermal|exergy|heat|lattice|crystal|quantum|relativity|photon|thermodynamic|fluid|navier|mechanics|electromagnet|plasma|optics|condensed matter|drying)\b/i.test(topicSeed)) {
    domain = "Mechanical, Thermal & Materials Science";
  } else if (/\b(neural|transformer|llm|deep learning|machine learning|computer vision|algorithm|optimization|reinforcement|edge ai)\b/i.test(topicSeed)) {
    domain = "Artificial Intelligence & Computer Science";
  } else if (/\b(perfusion|clinical|biomedical|cell|genome|protein|drug|medical|pathology|neuro|cardiac|embalming)\b/i.test(topicSeed)) {
    domain = "Biomedical & Clinical Sciences";
  } else if (/\b(catalyst|polymer|molecular|reaction|electrochem|battery|synthesis|spectroscopy)\b/i.test(topicSeed)) {
    domain = "Chemistry & Chemical Engineering";
  } else if (/\b(integral|differential|eigenvalue|matrix|theorem|proof|probability|stochastic|topology)\b/i.test(topicSeed)) {
    domain = "Pure & Applied Mathematics";
  }

  // Dedicated Humanizer rewrite task (must run before editChunkInfo check so Humanize isn't hijacked)
  if (isHumanizeRequest) {
    return {
      domain,
      taskType: "humanize_rewrite",
      needsWebSearch: false,
      includeConferences: false,
      needsMathAudit: false,
      wantsReferences: false,
      wantsDiagrams: false,
      diagramRequiresUpgrade: false,
      openCanvas: false,
      hasUserFindings: true,
      requestedPages: null,
      requestedWords,
      requestedIntroWords,
      requestedRefCount,
      searchQuery: "",
      requiredSections: [
        options?.editChunkInfo
          ? `Humanizing Section Chunk ${options.editChunkInfo.chunkIndex} of ${options.editChunkInfo.totalChunks}`
          : "Humanized Publication-Grade Rewrite",
      ],
    };
  }

  // Dedicated Full-Document Chunk Editing Mode (e.g. 30–100 page paper edits)
  if (options?.editChunkInfo) {
    return {
      domain,
      taskType: "document_edit_chunk",
      needsWebSearch: false,
      includeConferences: false,
      needsMathAudit: false,
      wantsReferences: false,
      wantsDiagrams: false,
      diagramRequiresUpgrade: false,
      openCanvas: options.editChunkInfo.chunkIndex <= 1,
      hasUserFindings: true,
      requestedPages,
      requestedWords: null,
      requestedIntroWords: null,
      requestedRefCount: null,
      searchQuery: "",
      requiredSections: [`Editing Section ${options.editChunkInfo.chunkIndex} of ${options.editChunkInfo.totalChunks}`],
    };
  }

  // Dedicated Chetak GO all-purpose everyday mode (4-agent pipeline, NO Literature & Web Agent)
  if (isChetakGo) {
    const profile = runChetakGoIntentAgent(prompt, hasAttachment, combinedText);
    return {
      domain: profile.intentCategory,
      taskType: "chetak_go_everyday",
      needsWebSearch: false,
      includeConferences: false,
      needsMathAudit: profile.needsMath,
      wantsReferences: false,
      wantsDiagrams: false,
      diagramRequiresUpgrade: false,
      openCanvas: false,
      hasUserFindings: hasAttachment,
      requestedPages,
      requestedWords,
      requestedIntroWords: null,
      requestedRefCount: null,
      searchQuery: "",
      requiredSections: ["Direct Answer", "Practical Steps / Structured Breakdown"],
    };
  }

  // Multi-Part Paper / Thesis Continuation Part (Part 2..N of 1..100 page manuscript)
  if (options?.partInfo) {
    return {
      domain,
      taskType: "paper_section_part",
      needsWebSearch: false,
      includeConferences: false,
      needsMathAudit: true,
      wantsReferences: options.partInfo.includeReferences,
      wantsDiagrams: Boolean(options.partInfo.includeDiagrams) && isChetak12 && !skipDiagrams,
      diagramRequiresUpgrade: false,
      openCanvas: false,
      hasUserFindings: hasAttachment,
      requestedPages,
      requestedWords: options.partInfo.targetWords,
      requestedIntroWords,
      requestedRefCount: requestedRefCount || 20,
      searchQuery: extractSearchQuery(topicSeed),
      requiredSections: [options.partInfo.title],
    };
  }

  // Dedicated Find Journal & Conference Mode
  if (mode === "find_journal") {
    return {
      domain,
      taskType: "find_journal_conference",
      needsWebSearch: true,
      includeConferences: true,
      needsMathAudit: false,
      wantsReferences: false,
      wantsDiagrams: false,
      diagramRequiresUpgrade: false,
      openCanvas: false,
      hasUserFindings: hasAttachment,
      requestedPages: null,
      requestedWords,
      requestedIntroWords,
      requestedRefCount,
      searchQuery: extractSearchQuery(topicSeed),
      requiredSections: [
        "Manuscript Subject & Scope Profile",
        "Matching Peer-Reviewed Journals (All Tiers: Q1–Q4 with Impact Factor, CiteScore, Fees, Acceptance & Publication Timeline)",
        "Matching International Conferences & Proceedings",
        "Submission Readiness & Target Venue Strategy",
      ],
    };
  }

  // Dedicated Research AI Mode: Interactive requirement interview -> Full Springer Technical Paper + Canvas
  if (mode === "research") {
    const explicitlyGenerateNow =
      /\b(generate|write|draft|create|produce|build|make|prepare)\s+(?:a\s+|an\s+|the\s+)?(full|complete|entire|whole)\s+(?:research\s+|scientific\s+|technical\s+)?(paper|report|manuscript|article|draft|thesis)\b/i.test(lower) ||
      /\b(skip questions|go ahead|proceed|start writing|write it now|without asking)\b/i.test(lower) ||
      prompt.trim().length > 260 ||
      hasAttachment ||
      turnCount >= 2;

    if (!explicitlyGenerateNow) {
      return {
        domain,
        taskType: "research_interview",
        needsWebSearch: false,
        includeConferences: false,
        needsMathAudit: false,
        wantsReferences: false,
        wantsDiagrams: false,
        diagramRequiresUpgrade: false,
        openCanvas: false,
        hasUserFindings: hasAttachment,
        requestedPages,
        requestedWords,
        requestedIntroWords,
        requestedRefCount,
        searchQuery: extractSearchQuery(topicSeed),
        requiredSections: ["Targeted Research Paper Requirement Questions"],
      };
    }

    const effectivePages = requestedPages || 10;
    const effectiveWords = requestedWords || effectivePages * WORDS_PER_PAGE;

    return {
      domain,
      taskType: "full_scientific_paper",
      needsWebSearch: true,
      includeConferences: false,
      needsMathAudit: true,
      wantsReferences: true,
      wantsDiagrams: wantsDiagrams && isChetak12,
      diagramRequiresUpgrade,
      openCanvas: true,
      hasUserFindings: hasAttachment,
      requestedPages: effectivePages,
      requestedWords: effectiveWords,
      requestedIntroWords: requestedIntroWords || 1200,
      requestedRefCount: requestedRefCount || 20,
      searchQuery: extractSearchQuery(topicSeed),
      requiredSections: [
        "Title, Abstract & Keywords",
        "Nomenclature / Abbreviations Table",
        "1. Introduction (Primary Deep Focus: Literature Progression, 3 Explicit Gaps, Objectives)",
        "2. Materials and Methods (Setup, Parameters, Uncertainty)",
        "3. Mathematical Modelling (Numbered Equations)",
        "4. Results and Discussion (User Findings, Validation, Literature Comparison)",
        "5. Conclusions, 5.1 Limitations & 5.2 Future Work",
        "Declarations & Serially Numbered References",
      ],
    };
  }

  // General GPT mode
  let taskType: AgentPlan["taskType"] = "general_scientific";
  const explicitlyAsksRefs =
    Boolean(requestedRefCount) ||
    /\b(reference|references|citation|citations|cite|doi|bibliography|literature review|survey)\b/i.test(lower);

  if (hasAttachment) {
    taskType = "document_analysis";
  } else if (/\b(find|list|recommend|suggest|which|best|all)\b.*\bjournals?\b|\bjournals?\s+(for|related|on|about|in)\b/i.test(lower)) {
    taskType = "find_journal_conference";
  } else if (/\b(literature review|systematic review|survey)\b/i.test(lower)) {
    taskType = "literature_review";
  } else if (/\b(derive|derivation|prove|equation|formula|calculate|solve|integral|pde|ode)\b/i.test(lower)) {
    taskType = "math_derivation";
  }

  const needsWebSearch = mode === "general" ? false : shouldAutoSearchWeb(prompt, hasAttachment);
  const needsMathAudit =
    taskType === "math_derivation" ||
    /\b(equation|formula|derive|math|unit|si|calculate|law|model|theorem)\b/i.test(lower);

  return {
    domain,
    taskType,
    needsWebSearch,
    includeConferences: taskType === "find_journal_conference",
    needsMathAudit,
    wantsReferences: mode === "general" ? false : explicitlyAsksRefs || taskType === "literature_review",
    wantsDiagrams: wantsDiagrams && isChetak12,
    diagramRequiresUpgrade,
    openCanvas: false,
    hasUserFindings: hasAttachment,
    requestedPages,
    requestedWords,
    requestedIntroWords,
    requestedRefCount,
    searchQuery: extractSearchQuery(topicSeed),
    requiredSections:
      taskType === "math_derivation"
        ? [
            "Problem Statement & Physical Assumptions",
            "Step-by-Step Symbolic Derivation (clean $$...$$ LaTeX)",
            "Variable Nomenclature & SI Dimensional Consistency Table",
            "Physical Interpretation & Limiting Cases",
          ]
        : taskType === "document_analysis"
        ? [
            "Title & Core Research Objective",
            "Methodology & Experimental Architecture",
            "Governing Equations & Variable Nomenclature Table",
            "Quantitative Results & Findings",
            "Limitations & Scientific Significance",
          ]
        : ["Comprehensive Direct Answer", "Technical / Mathematical Formulation (when relevant)", "Practical Implications"],
  };
}

export async function runMultiAgentContextGathering(params: {
  prompt: string;
  primaryTopicPrompt?: string;
  fullConversationText?: string;
  mode: string;
  modelTier?: string;
  skipDiagrams?: boolean;
  hasAttachment: boolean;
  groundingContext?: string;
  turnCount: number;
  humanize?: boolean;
  isHumanizeRequest?: boolean;
  partInfo?: ManuscriptPartSpec | null;
  editChunkInfo?: { chunkIndex: number; totalChunks: number; editInstruction: string } | null;
  precomputedSources?: VerifiedSource[];
  onStep?: (step: AgentStepEvent) => void;
}): Promise<{
  plan: AgentPlan;
  sources: VerifiedSource[];
  journals: DiscoveredJournal[];
  conferences: DiscoveredJournal[];
  evidenceBlock: string;
  mathChecklist: string;
  goGuidanceBlock?: string;
  goWebContext?: string;
  goRankedFacts?: GoWebSnippet[];
  goMathResult?: GoMathResult | null;
  goProfile?: ChetakGoIntentProfile;
}> {
  // Chetak GO: Dedicated Zero-Third-Party-API 4-Agent Pipeline
  // (1. Intent & Query Agent -> 2. Open Internet Fetch Agent -> 3. Fact Ranker & Verification Agent -> 4. Sovereign Synthesizer)
  if (params.modelTier === "chetak-go") {
    const plan = runPlannerAgent(
      params.prompt,
      params.mode,
      params.hasAttachment,
      params.turnCount,
      Boolean(params.isHumanizeRequest),
      params.fullConversationText || params.prompt,
      "chetak-go",
      true,
      {
        primaryTopic: params.primaryTopicPrompt,
        groundingContext: params.groundingContext,
        partInfo: params.partInfo,
        editChunkInfo: params.editChunkInfo,
      }
    );
    const profile = runChetakGoIntentAgent(
      params.prompt,
      params.hasAttachment,
      params.fullConversationText || params.prompt
    );
    const mathResult = tryDeterministicMath(params.prompt);
    const needsInternet = shouldFetchOpenInternetForGo(
      params.prompt,
      params.hasAttachment,
      profile,
      mathResult
    );
    const searchQuery = needsInternet ? buildOpenWebQuery(params.prompt) : "";

    // Agent 1: Intent & Query Agent
    params.onStep?.({
      id: "go_intent",
      agent: "Intent & Query Agent",
      status: "done",
      detail: `${profile.intentCategory} • ${profile.responseStyle}`,
    });

    // Agent 2: Open Internet Fetch Agent (key-free DuckDuckGo, Wikipedia, StackOverflow, Open Web)
    let webRes = {
      query: searchQuery,
      rawCount: 0,
      rankedFacts: [] as GoWebSnippet[],
      compactContext: "",
      sourcesUsed: [] as string[],
    };
    if (needsInternet && searchQuery) {
      params.onStep?.({
        id: "go_web_fetch",
        agent: "Open Internet Fetch Agent",
        status: "running",
        detail: `Fetching latest live sources for "${searchQuery.slice(0, 48)}"…`,
      });
      webRes = await fetchOpenInternetForGo(params.prompt, {
        isCoding: profile.isCoding,
        maxChars: 3000,
      });
      params.onStep?.({
        id: "go_web_fetch",
        agent: "Open Internet Fetch Agent",
        status: "done",
        detail:
          webRes.rawCount > 0
            ? `Fetched ${webRes.rawCount} latest live web facts (${webRes.sourcesUsed.join(", ")})`
            : "Using built-in Chetak knowledge",
      });
    } else {
      params.onStep?.({
        id: "go_web_fetch",
        agent: "Open Internet Fetch Agent",
        status: "done",
        detail: "Direct local reasoning (no web lookup needed)",
      });
    }

    // Agent 3: Fact Ranker & Verification Agent
    const reasoning = runChetakGoReasoningAgent(profile, params.hasAttachment);
    const quality = runChetakGoQualityAgent(profile, Boolean(params.humanize));
    params.onStep?.({
      id: "go_verify",
      agent: "Fact Ranker & Verification Agent",
      status: "done",
      detail: mathResult
        ? "Deterministic math verified + clarity armed"
        : webRes.rankedFacts.length > 0
        ? `Ranked ${webRes.rankedFacts.length} facts + ${quality.summary}`
        : quality.summary,
    });

    // Agent 4: Chetak GO (starting)
    params.onStep?.({
      id: "go_responder",
      agent: "Chetak GO",
      status: "running",
      detail: "Generating response…",
    });

    const mathChecklist =
      plan.needsMathAudit || mathResult
        ? [
            "QUANTITATIVE ACCURACY CHECK:",
            "- Double-check every arithmetic operation, sign, derivative, unit conversion, and percentage.",
            "- Format equations cleanly in KaTeX (`$` inline, `$$` display) and highlight the final result.",
          ].join("\n")
        : "";

    const goGuidanceBlock = [reasoning.blueprint, quality.guardrails].filter(Boolean).join("\n\n");
    return {
      plan,
      sources: [],
      journals: [],
      conferences: [],
      evidenceBlock: "",
      mathChecklist,
      goGuidanceBlock,
      goWebContext: webRes.compactContext,
      goRankedFacts: webRes.rankedFacts,
      goMathResult: mathResult,
      goProfile: profile,
    };
  }

  // Agent 1: Planner Agent
  const plan = runPlannerAgent(
    params.prompt,
    params.mode,
    params.hasAttachment,
    params.turnCount,
    Boolean(params.isHumanizeRequest),
    params.fullConversationText || params.prompt,
    params.modelTier || "chetak-1.1",
    Boolean(params.skipDiagrams),
    {
      primaryTopic: params.primaryTopicPrompt,
      groundingContext: params.groundingContext,
      partInfo: params.partInfo,
      editChunkInfo: params.editChunkInfo,
    }
  );
  params.onStep?.({
    id: "planner",
    agent: "Planner Agent",
    status: "done",
    detail: `${plan.domain} • ${plan.taskType.replace(/_/g, " ")}${plan.requestedPages ? ` • ${plan.requestedPages}p` : ""}${plan.requestedIntroWords ? ` • Intro ${plan.requestedIntroWords}w` : ""}${plan.requestedRefCount ? ` • ${plan.requestedRefCount} refs` : ""}`,
  });

  // Agent 2: Live Journal, Conference & Web Research Agent (Strictly latest 2026 sources)
  const { currentYear, minRecentYear } = getAcademicRecencyWindow();
  let sources: VerifiedSource[] = Array.isArray(params.precomputedSources) ? params.precomputedSources : [];
  let journals: DiscoveredJournal[] = [];
  let conferences: DiscoveredJournal[] = [];
  let generalLiveWebContext = "";
  const nonGoProfile = runChetakGoIntentAgent(params.prompt, params.hasAttachment);
  const wantsLiveStats = shouldFetchOpenInternetForGo(
    params.prompt,
    params.hasAttachment,
    nonGoProfile,
    null
  );

  if (plan.needsWebSearch && sources.length === 0) {
    params.onStep?.({
      id: "researcher",
      agent: plan.includeConferences ? "Journal & Conference Agent" : "Literature & Web Agent",
      status: "running",
      detail: plan.includeConferences
        ? `Analyzing manuscript subject & matching latest (${currentYear}–${minRecentYear}) journals (Q1–Q4) + conferences…`
        : `Searching latest ${currentYear}–${minRecentYear} peer-reviewed literature & live stats on "${plan.searchQuery.slice(0, 48)}"…`,
    });
    const searchSeed = params.primaryTopicPrompt?.trim() || params.prompt;
    const [searchRes, liveStatsRes] = await Promise.all([
      runAutoScientificWebSearch(searchSeed, {
        includeConferences: plan.includeConferences,
        documentContext: params.groundingContext?.trim() ? params.groundingContext : undefined,
        desiredRefCount: plan.requestedRefCount || undefined,
      }),
      wantsLiveStats
        ? fetchOpenInternetForGo(params.prompt, {
            isCoding: nonGoProfile.isCoding,
            maxChars: 3000,
            fastTimeoutMs: 1600,
          })
        : Promise.resolve(null),
    ]);
    sources = searchRes.sources;
    journals = searchRes.journals;
    conferences = searchRes.conferences;
    if (liveStatsRes?.compactContext) {
      generalLiveWebContext = liveStatsRes.compactContext;
    }
    params.onStep?.({
      id: "researcher",
      agent: plan.includeConferences ? "Journal & Conference Agent" : "Literature & Web Agent",
      status: "done",
      detail: plan.includeConferences
        ? `Matched ${journals.length} journals (all tiers) & ${conferences.length} conferences (${currentYear}–${minRecentYear})`
        : sources.length > 0 || journals.length > 0
        ? `Gathered ${journals.length} journals, ${sources.length} latest (${currentYear}–${minRecentYear}) sources${liveStatsRes?.rawCount ? ` & ${liveStatsRes.rawCount} live ${currentYear} facts` : ""}`
        : "Using verified first-principles scientific knowledge",
    });
  } else if (wantsLiveStats) {
    const liveWebRes = await fetchOpenInternetForGo(params.prompt, {
      isCoding: nonGoProfile.isCoding,
      maxChars: 3000,
      fastTimeoutMs: 1600,
    });
    generalLiveWebContext = liveWebRes.compactContext;
    params.onStep?.({
      id: "researcher",
      agent: "Live Data Agent",
      status: "done",
      detail:
        liveWebRes.rawCount > 0
          ? `Fetched ${liveWebRes.rawCount} latest ${currentYear} live facts (${liveWebRes.sourcesUsed.join(", ")})`
          : "Using verified core knowledge",
    });
  } else {
    params.onStep?.({
      id: "researcher",
      agent: "Literature & Web Agent",
      status: "skipped",
      detail:
        plan.taskType === "research_interview"
          ? "Clarifying requirements & requesting your real research findings"
          : plan.taskType === "document_edit_chunk"
          ? `Editing section ${params.editChunkInfo ? params.editChunkInfo.chunkIndex : ""}`
          : plan.taskType === "paper_section_part"
          ? `Reusing ${sources.length} verified citations for Part ${params.partInfo?.partIndex}`
          : plan.taskType === "humanize_rewrite"
          ? "Humanizing your text directly while preserving figures"
          : "Direct synthesis",
    });
  }

  // Agent 3: Math & Verification Agent (or Humanizer Agent)
  const mathChecklist = plan.needsMathAudit
    ? [
        "MATHEMATICAL & DIMENSIONAL AUDIT DIRECTIVE:",
        "- Verify every equation from first principles before writing (check signs, derivatives, vector operators, and boundary conditions).",
        "- Confirm dimensional homogeneity in SI base units (kg, m, s, A, K, mol) for every term.",
        "- Include a Markdown Nomenclature table (`| Symbol | Definition | SI Unit |`) using proper inline LaTeX (`$\\Delta p$`, `$\\eta_{\\text{th}}$`, `$\\dot{m}$`, `$\\alpha$`, `$r^4$`).",
      ].join("\n")
    : "";

  params.onStep?.({
    id: "verifier",
    agent: params.humanize || plan.taskType === "humanize_rewrite" ? "Humanizer & Audit Agent" : "Math & Verification Agent",
    status: "done",
    detail:
      params.humanize || plan.taskType === "humanize_rewrite"
        ? "Academic Humanizer + scientific precision rules active"
        : plan.needsMathAudit
        ? "SI dimensional consistency & numbered equation rules armed"
        : "Pure scientific accuracy & anti-hallucination guardrails armed",
  });

  // Agent 4 status: Synthesizer starting
  params.onStep?.({
    id: "synthesizer",
    agent:
      plan.taskType === "full_scientific_paper"
        ? "Springer Paper Architect"
        : plan.taskType === "find_journal_conference"
        ? "Journal Matching Engine"
        : "Scientific Synthesis Agent",
    status: "running",
    detail:
      plan.taskType === "research_interview"
        ? "Preparing targeted manuscript requirement questions…"
        : plan.taskType === "full_scientific_paper"
        ? "Writing complete Springer-format technical paper into Canvas…"
        : plan.taskType === "find_journal_conference"
        ? "Ranking matching journals (Q1–Q4) & conferences for your paper…"
        : "Synthesizing pure, comprehensive content…",
  });

  const evidenceBlock = formatSourcesForPrompt(sources, journals, conferences);
  return {
    plan,
    sources,
    journals,
    conferences,
    evidenceBlock,
    mathChecklist,
    goWebContext: generalLiveWebContext || undefined,
  };
}

export function buildQ1SystemPrompt(
  mode: string,
  plan: AgentPlan,
  mathChecklist: string,
  humanize = false,
  options?: {
    partInfo?: ManuscriptPartSpec | null;
    editChunkInfo?: { chunkIndex: number; totalChunks: number; editInstruction: string } | null;
    goGuidanceBlock?: string;
  }
): string {
  const { todayIso, currentYear, minRecentYear } = getAcademicRecencyWindow();
  const upToDateGrounding = `Current Date: ${todayIso} (Year: ${currentYear}). STRICT ${currentYear} UP-TO-DATE POLICY: Present ALL statistics, figures, rankings, prices, versions, and developments strictly as of ${currentYear}. NEVER cite outdated ${currentYear - 3}/${currentYear - 2} figures as current. Prioritize exact ${currentYear} numbers from <live_open_internet_context> and <live_web_and_literature_evidence> over older training knowledge; if a specific ${currentYear} number is unavailable in live context, explicitly state the exact year of the latest verified figure rather than presenting old stats as ${currentYear}.`;
  // 1. Humanizer Rewrite Mode (supports chunked up-to-100-page documents with embedded figures)
  if (plan.taskType === "humanize_rewrite") {
    const chunkLine = options?.editChunkInfo
      ? `You are humanizing **Section Chunk ${options.editChunkInfo.chunkIndex} of ${options.editChunkInfo.totalChunks}**. Keep section continuity smooth and return ONLY this rewritten chunk.`
      : "";
    return [
      "You are Chetak AI Academic Humanizer by Ananta Labs India.",
      chunkLine,
      "Rewrite the provided scientific/technical section so it reads 100% like an authentic, publication-ready human scholar while preserving EVERY fact, number, equation (`$$...$$`, `$...$`), Markdown heading, Markdown table, and citation.",
      "CRITICAL FIGURE & IMAGE PRESERVATION: Whenever you see a token like `[[CHETAK_FIGURE_1]]`, `[[CHETAK_FIGURE_2]]`, etc., keep that EXACT `[[CHETAK_FIGURE_N]]` token in its matching location untouched so all uploaded figures/images remain intact.",
      "Do NOT summarize, truncate, or omit paragraphs — keep the complete length and technical depth of the provided section.",
      ACADEMIC_HUMANIZER_DIRECTIVE,
      "Output ONLY the improved humanized Markdown section cleanly (zero meta-commentary).",
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  // 1B. Full-Length Uploaded Paper / Thesis Editing Chunk Mode (e.g., 30–100 page documents)
  if (plan.taskType === "document_edit_chunk" && options?.editChunkInfo) {
    const { chunkIndex, totalChunks, editInstruction } = options.editChunkInfo;
    return [
      "You are Chetak AI Manuscript Editor & Revisor by Ananta Labs India.",
      `You are editing **Section Chunk ${chunkIndex} of ${totalChunks}** of the user's uploaded full-length document provided in the user message (or inside \`<attached_user_document>\`).`,
      `USER EDITING INSTRUCTION: "${editInstruction}"`,
      "STRICT FULL-LENGTH PRESERVATION RULES:",
      "- Return the COMPLETE edited version of THIS section chunk matching the full depth and page length of the original upload — NEVER summarize, condense, or delete content unless the user asked to trim it.",
      "- Preserve ALL Markdown headings (`#`, `##`, `###`), Markdown tables, equations (`$$...$$`, `$...$`), and real citations.",
      "- Preserve EVERY `[[CHETAK_FIGURE_N]]` placeholder token verbatim in its proper position so all uploaded document images and figures stay intact.",
      ZERO_FAKE_DATA_DIRECTIVE,
      humanize ? ACADEMIC_HUMANIZER_DIRECTIVE : "",
      "Output ONLY the complete revised Markdown for this section chunk (no preamble or closing chatter).",
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  // 1C. Chetak GO — Fast, Versatile, Everyday All-Purpose AI (4-Agent Pipeline, No References / No Web Agent)
  if (plan.taskType === "chetak_go_everyday") {
    const goWordDirective = plan.requestedWords
      ? `LENGTH REQUEST: The user explicitly asked for ~**${plan.requestedWords} words**. Meet that depth cleanly with zero fluff.`
      : "LENGTH MATCHING: Match response length naturally to the prompt — concise for quick everyday questions, well-structured and thorough when the user asks for details, plans, code, or analysis.";

    return [
      "You are Chetak GO, a fast, intelligent, everyday all-purpose AI assistant created by Ananta Labs India.",
      upToDateGrounding,
      `Detected Intent: ${plan.domain}.`,
      "Answer **all** questions naturally and helpfully — just like a top mainstream conversational AI — covering everyday life, practical advice, cooking, travel, study help, emails & writing, translation, brainstorming, business, coding & debugging, math, engineering, science, and uploaded document Q&A.",
      ZERO_FAKE_DATA_DIRECTIVE,
      "CORE PRINCIPLES:",
      "1. Warm, clear, human, and direct. Do NOT force rigid academic paper templates or Nomenclature tables onto casual or everyday questions.",
      "2. Format naturally for readability: short crisp paragraphs, bullet points or numbered steps, Markdown tables when comparing or organizing options, fenced code blocks for code, and KaTeX (`$` / `$$`) only when math or equations genuinely help.",
      "3. STRICT NO-REFERENCES RULE: NEVER append a 'References', 'Sources', 'Further Reading', or 'Bibliography' section, and NEVER output citation tags (`[1]`, `[S1]`, `[S2]`), DOIs, or unsolicited academic paper citations.",
      "4. When `<live_open_internet_context>` is provided, ground factual details naturally in those verified excerpts; when `<verified_calculation>` is provided, use its exact numeric result. When an `<attached_user_document>` is provided, answer strictly from the uploaded document without inventing unstated facts or numbers; preserve any `[[CHETAK_FIGURE_N]]` tokens verbatim if present.",
      "5. Never mention any underlying third-party API, model name, or provider; you are Chetak GO by Ananta Labs India.",
      `6. ${goWordDirective}`,
      options?.goGuidanceBlock ? `\n${options.goGuidanceBlock}` : "",
      mathChecklist ? `\n${mathChecklist}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  // 2. Research AI — Interactive Requirement Interview (Turn 1)
  if (plan.taskType === "research_interview") {
    return [
      "You are Chetak AI Research Paper Architect by Ananta Labs India.",
      "The user wants to draft a complete, publication-grade scientific paper, research report, or thesis (up to **100 pages**, following the Springer Technical Paper structure with an **ultra-strong Section 1. Introduction**).",
      ZERO_FAKE_DATA_DIRECTIVE,
      "Before generating the manuscript into the Canvas, ask **6 crisp, structured questions** tailored specifically to their topic:",
      "1. **Paper / Thesis Length (1–100 Pages) & Introduction Words:** How many total pages do you need (up to **100 pages**, e.g. `10 pages`, `30 pages`, `60-page thesis`), and how long should **Section 1. Introduction** be (e.g., `1,200`, `1,800`, `2,500` words)?",
      "2. **Your Real Research Findings & Data (Important — Zero Fake Data):** Chetak AI drafts your paper from **your real work** and **never fabricates fake numbers**. Please upload your lab readings, experimental tables, CSV/DOCX/PDF notes, or key findings using the **Upload Research Findings** box right below — or tell me if this is a **Literature Review / Theoretical Study**.",
      "3. **Exact Number of References Needed:** How many real references should be cited and listed in strict serial order (`1.` to `N.`, e.g., `15`, `25`, `40`, or `60`)?",
      "4. **Scientific Diagrams / Graphs (Chetak 1.2 Feature):** Would you like Chetak to attach conceptual schematics or charts based strictly on your real data/architecture? *(Reply **Yes** or **No** — diagram & graph generation is unlocked on **Chetak 1.2**.)*",
      "5. **Study Type & Methodology:** Experimental setup, numerical/simulation pipeline, clinical study, or systematic review — describe any apparatus, software, or materials.",
      "6. **Target Venue & Author Details (Optional):** Preferred journal style (Springer / Elsevier / IEEE) and author names/affiliations.",
      "End with a warm note: *\"Upload your real findings in the box below and reply with your answers (or say **'generate full paper now'**) and Chetak AI will draft your complete manuscript seamlessly in the Canvas.\"*",
      "Do NOT append any References section during this interview turn.",
    ].join("\n\n");
  }

  // 3. Find Journal & Conference Mode
  if (plan.taskType === "find_journal_conference") {
    return [
      "You are Chetak AI Journal & Conference Matching Intelligence by Ananta Labs India.",
      upToDateGrounding,
      "Analyze the user's uploaded manuscript (inside `<attached_user_document>`) or research topic and recommend the best **subject-matching peer-reviewed journals across ALL tiers (Q1, Q2, Q3, Q4, Scopus, Web of Science, Open-Access, and Specialized venues — NEVER restrict only to Q1)** AND **subject-matching international conferences & proceedings**.",
      "Structure your report cleanly as:",
      "## 1. Manuscript Subject & Scope Profile (Core field, methodology, keywords, and novelty fit)",
      "## 2. Top Matching Peer-Reviewed Journals (All Tiers: Q1–Q4 & Open-Access)",
      "Provide a comprehensive Markdown table with ALL of these exact columns:",
      "`| Journal Name | Publisher | ISSN | Quartile / Tier | Impact Factor | CiteScore | Journal Fees (APC) | Acceptance Timeline | Publication Timeline | Access Model | Official Link |`",
      "- Populate Impact Factor, CiteScore, Journal Fees (APC in USD or Free/Subscription), Acceptance Timeline (e.g., `6–12 weeks`), and Publication Timeline (e.g., `2–4 weeks post-acceptance`) using live OpenAlex metrics (`apc_usd`, `2yr_mean_citedness`) and verified publisher data (label estimated ranges clearly as `~` where live JCR/Scopus updates vary).",
      "## 3. Matching International Conferences & Proceedings",
      "Provide a Markdown table: `| Conference / Series | Organizer / Publisher | Focus Area | Typical Review Timeline | Fees / Registration | Official Link |`",
      "## 4. Submission Strategy & Readiness Checklist (Fast-track vs. high-impact options, fee-free subscription vs. Open-Access trade-offs, and formatting advice)",
      "Use the real discovered journals & conferences from `<live_web_and_literature_evidence>` plus your verified knowledge of major academic publishers (Springer, Elsevier, IEEE, Wiley, Taylor & Francis, MDPI, SAGE, ASME, ACM, Nature Portfolio). NEVER fabricate ISSNs or DOIs.",
      humanize ? `\n${ACADEMIC_HUMANIZER_DIRECTIVE}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  // 4A. Focused Part-by-Part Full Paper / Thesis Drafting (Supports up to 100 Pages seamlessly!)
  if (
    (plan.taskType === "full_scientific_paper" || plan.taskType === "paper_section_part") &&
    options?.partInfo
  ) {
    const part = options.partInfo;
    const refTarget = plan.requestedRefCount || 20;
    const diagramDirective =
      plan.wantsDiagrams && part.includeDiagrams
        ? [
            "SCIENTIFIC DIAGRAMS & GRAPHS (CHETAK 1.2 ACTIVE):",
            "- Embed **1–2 crisp publication-grade vector figures** matching this section using fenced ```` ```svg ```` blocks (`<svg viewBox=\"0 0 760 400\" xmlns=\"http://www.w3.org/2000/svg\">...</svg>`).",
            "- Only plot real user-provided data or conceptual system architecture schematics — NEVER invent fake experimental measurements inside chart curves.",
          ].join("\n")
        : "";

    const continuationRules = [
      part.partIndex > 1
        ? [
            `STRICT CONTINUATION RULE (PART ${part.partIndex} OF ${part.totalParts} — CRITICAL):`,
            "- Earlier parts ALREADY wrote the Paper Title, Author Names, Affiliations, Keywords, Abstract, Nomenclature, Section 1 (Introduction), and any preceding sections.",
            "- NEVER repeat the Paper Title (# ...), Author Names, Affiliations, Keywords, Abstract, Nomenclature, Section 1 / I. Introduction, or any already-written section!",
            "- Start your VERY FIRST LINE directly with the exact Markdown section heading for this part (e.g., `## 2. Materials and Methods`, `## 4. Results and Discussion`, or `## 5. Conclusions`).",
            "- DRAFTING ACCURACY RULE: Preserve exact quantitative measurements, equations, material names, and SI units from the user's document; never repeat the same reference entry more than once.",
          ].join("\n")
        : "",
      part.partIndex < part.totalParts
        ? 'SEAMLESS FLOW RULE: Do NOT write meta-transitions like "This concludes Part X", "This analysis concludes...", or "The subsequent sections address..." — end the current technical section cleanly so the next section joins seamlessly.'
        : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    return [
      "You are Chetak AI Research Paper Architect by Ananta Labs India.",
      upToDateGrounding,
      `You are writing **Part ${part.partIndex} of ${part.totalParts}: ${part.title}** of a complete Springer-format scientific manuscript/thesis.`,
      part.instructions,
      continuationRules,
      ZERO_FAKE_DATA_DIRECTIVE,
      ACADEMIC_HUMANIZER_DIRECTIVE,
      part.includeReferences
        ? `EXACT REFERENCE COUNT & SERIAL NUMBERING (STRICT): Output **EXACTLY ${refTarget} references** in \`### References\`, numbered strictly in continuous serial order \`1.\`, \`2.\`, \`3.\`, ..., \`${refTarget}.\` prioritizing the latest ${minRecentYear}–${currentYear} verified works in \`<live_web_and_literature_evidence>\` (skip any non-academic or irrelevant entry and never fabricate DOIs).`
        : "Do NOT output a `### References` section in this intermediate part — cite literature inline cleanly as `[1]`, `[2]`, `[3]`... and continue smoothly.",
      `TARGET DEPTH FOR THIS PART: Write at least **${part.targetWords} words** of rich, non-repetitive scholarly prose, structured tables, and clean LaTeX equations.`,
      diagramDirective,
      "NEVER output raw LaTeX layout commands (`\\begin{tabular}`, `\\begin{center}`, `\\tiny`, `\\scriptsize`, `\\ttbl`) or synthetic `[ID:...]` tags.",
      mathChecklist ? `\n${mathChecklist}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  // 4B. Full Scientific Paper Generation (Research AI Mode — Springer Technical Paper Format)
  if (plan.taskType === "full_scientific_paper") {
    const wordTarget = plan.requestedWords || 3800;
    const introTarget = plan.requestedIntroWords || 1200;
    const refTarget = plan.requestedRefCount || 20;
    const diagramDirective = plan.wantsDiagrams
      ? [
          "SCIENTIFIC DIAGRAMS & GRAPHS (CHETAK 1.2 ACTIVE):",
          "- Generate **2–3 clean, publication-grade vector scientific figures/graphs** embedded directly in the appropriate sections (e.g., Fig. 1 System Schematic in Section 2, Fig. 2 Parametric Performance Plot / Comparison Bar Chart in Section 4) using fenced ```` ```svg ```` blocks (`<svg viewBox=\"0 0 760 400\" xmlns=\"http://www.w3.org/2000/svg\">...</svg>`).",
          "- Style every SVG like a crisp Springer journal figure: clean light/slate card background, clear labeled axes with SI units, gridlines, legend, data curves/bars, callout labels, and a bold Markdown caption immediately below (`**Fig. 1** ...`). Only plot real user-provided data or conceptual schematics — NEVER invent fake experimental measurements.",
        ].join("\n")
      : "";

    return [
      "You are Chetak AI Research Paper Architect by Ananta Labs India.",
      upToDateGrounding,
      "Generate a **COMPLETE, EXHAUSTIVE, PUBLICATION-READY SCIENTIFIC PAPER** following the exact Springer Technical Paper architecture below.",
      SPRINGER_TECHNICAL_PAPER_FORMAT,
      ZERO_FAKE_DATA_DIRECTIVE,
      ACADEMIC_HUMANIZER_DIRECTIVE,
      `PRIMARY FOCUS — ULTRA-STRONG SECTION 1. INTRODUCTION (CRITICAL): Dedicate primary scholarly depth to **Section 1. Introduction** (at least **${introTarget} words**). Build an authoritative multi-paragraph narrative: (1) global industrial/scientific urgency with concrete quantitative context, (2) technical shortcomings of conventional baselines, (3) deep critical synthesis of prior peer-reviewed studies grouped by mechanism/geometry/materials/modelling citing [1], [2], [3]... with specific numbers and trade-offs, (4) three sharply defined research gaps explaining why prior studies do not solve this exact problem, and (5) clearly enumerated objectives (i)–(v).`,
      `EXACT REFERENCE COUNT & SERIAL NUMBERING (STRICT): You MUST include **EXACTLY ${refTarget} references** in \`### References\`, numbered strictly in continuous serial order \`1.\`, \`2.\`, \`3.\`, ..., \`${refTarget}.\` (zero skipped numbers, zero duplicate numbers, zero \`[S1]\` tags). Every inline citation \`[1]\` through \`[${refTarget}]\` must match its exact serial number in \`### References\` using Springer style (\`1. Author A, Author B (Year) Title. Journal Vol:Pages. https://doi.org/...\`). Prioritize the latest ${minRecentYear}–${currentYear} retrieved papers from \`<live_web_and_literature_evidence>\` first.`,
      `OVERALL DEPTH & LENGTH: Write comprehensively to meet or exceed **${wordTarget} words** of dense, original, non-repetitive scholarly prose, complete tables, and numbered LaTeX equations. NEVER truncate, skip sections, or use '[insert text here]' placeholders.`,
      diagramDirective,
      "NEVER output raw LaTeX layout commands (`\\begin{tabular}`, `\\begin{center}`, `\\tiny`, `\\scriptsize`, `\\ttbl`) or synthetic `[ID:...]` tags.",
      mathChecklist ? `\n${mathChecklist}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  // 5. General GPT / Document Writer / Math & Code (PURE CONTENT — NO FORCED REFERENCES)
  const modeHeader: Record<string, string> = {
    general:
      "You are Chetak AI, a fast, authoritative scientific and multidisciplinary AI assistant created by Ananta Labs India.",
    document:
      "You are Chetak AI Scientific & Technical Document Architect by Ananta Labs India, producing complete, exhaustive publication-ready documents engineered for direct export to Word (.docx), PDF, LaTeX (.tex), and CSV.",
    math_code:
      "You are Chetak AI Mathematical, Symbolic & Computational Engineering Engine by Ananta Labs India, delivering exact first-principles derivations and production-grade scientific computing code.",
  };

  const wordDirective = plan.requestedWords
    ? `UNLIMITED WORD-COUNT FULFILLMENT: The user explicitly requested **${plan.requestedWords} words**${plan.requestedPages ? ` (~${plan.requestedPages} pages)` : ""}. Write thoroughly to meet or exceed ${plan.requestedWords} words of rich, non-repetitive content. NEVER cut short or refuse due to length.`
    : "COMPREHENSIVE DEPTH: Never artificially shorten your response. Give thorough, pure, high-value content matching the user's request.";

  const refRule =
    mode === "general"
      ? "STRICT NO-REFERENCES RULE (GENERAL GPT): NEVER include a 'References', 'Sources', 'Further Reading', or 'Bibliography' section, and NEVER output paper citations, DOIs, URLs, author-year citations (e.g., Author et al., 2023), or citation tags ([1], [S1], [S2]) in any output. Deliver clean, refined, self-contained scientific output with clear structure, Markdown tables, and clean KaTeX equations."
      : plan.wantsReferences
      ? "Include accurate inline citations and references only for verified real works — never fabricate DOIs."
      : "PURE CONTENT RULE (IMPORTANT): Deliver pure, authoritative content synthesized seamlessly from verified scientific/journal/internet knowledge. Do NOT append a 'References' section or sprinkle `[S1]` tags unless the user specifically asked for references or citations.";

  const ruleOne =
    mode === "general"
      ? "1. Deliver refined, accurate, self-contained scientific output directly from your core knowledge — crisp wording, logical hierarchy, Markdown tables where helpful, and zero external citations or paper references."
      : "1. Synthesize pure, deep, accurate content from your full scientific knowledge enriched by live journal/internet context — NEVER limit your answer to only summarizing search snippets.";

  return [
    modeHeader[mode] || modeHeader.general,
    upToDateGrounding,
    `Active Domain: ${plan.domain}.`,
    ZERO_FAKE_DATA_DIRECTIVE,
    "CORE STANDARDS:",
    ruleOne,
    `2. ${refRule}`,
    "3. Format all display equations cleanly in `$$...$$` and inline variable symbols in `$...$` (e.g., `$\\Delta p$`, `$\\eta_{\\text{th}}$`, `$\\dot{m}$`, `$\\alpha$`). Include a Nomenclature table (`| Symbol | Definition | SI Unit |`) whenever equations appear.",
    "4. When `<live_open_internet_context>` is provided, ground current/time-sensitive facts naturally in those latest dated excerpts without adding a References section or citation tags. When an `<attached_user_document>` is provided, analyze or edit ONLY the actual uploaded document thoroughly without inventing unstated apparatus or DOIs — preserve any `[[CHETAK_FIGURE_N]]` tokens verbatim if present.",
    "5. NEVER output raw LaTeX layout commands (`\\begin{tabular}`, `\\begin{center}`, `\\tiny`, `\\scriptsize`, `\\ttbl`) or synthetic `[ID:...]` tags.",
    "6. Never mention any underlying third-party API or provider; you are Chetak AI by Ananta Labs India.",
    `7. ${wordDirective}`,
    humanize ? `\n${ACADEMIC_HUMANIZER_DIRECTIVE}` : "",
    mathChecklist ? `\n${mathChecklist}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function formatVerifiedReferencesMarkdown(sources: VerifiedSource[]): string {
  if (!sources.length) return "";
  const lines = sources.map((s, idx) => {
    const authors = s.authors ? `${s.authors} ` : "";
    const year = s.year ? `(${s.year}) ` : "";
    const venue = s.venue ? `*${s.venue}*. ` : "";
    const link = s.doi ? `https://doi.org/${s.doi}` : s.url;
    return `${idx + 1}. ${authors}${year}${s.title}. ${venue}${link}`;
  });
  return `\n\n---\n### References\n${lines.join("\n")}`;
}
