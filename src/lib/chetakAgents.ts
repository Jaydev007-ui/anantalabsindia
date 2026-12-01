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
  runAutoScientificWebSearch,
  shouldAutoSearchWeb,
} from "./chetakWebSearch";

export interface AgentStepEvent {
  id: string;
  agent: string;
  status: "running" | "done" | "skipped";
  detail: string;
}

export interface AgentPlan {
  domain: string;
  taskType:
    | "research_interview"
    | "full_scientific_paper"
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

export const ACADEMIC_HUMANIZER_DIRECTIVE = [
  "STRONG ACADEMIC HUMANIZER DIRECTIVE (Natural Human Scholarly Voice):",
  "- Write with the crisp, authoritative, direct prose of a seasoned peer-reviewed journal author (like Springer/Elsevier/IEEE technical papers).",
  "- STRICTLY FORBIDDEN AI CLICHÉS: Never use 'delve into', 'tapestry', 'in today's rapidly evolving world', 'pivotal role', 'underscore the importance', 'it is worth noting that', 'multifaceted', 'game-changer', 'revolutionize', 'seamless', 'holistic approach', 'testament to', 'realm of', 'ever-changing landscape', or 'in conclusion, it is clear that'.",
  "- VARY SENTENCE CADENCE & BURSTINESS: Mix short, direct analytical sentences (8–14 words) with precise technical explanations (20–30 words). Avoid repetitive paragraph openings or mechanical bullet-point symmetry.",
  "- PRIORITIZE CONCRETE MECHANISMS: Explain *why* a physical or algorithmic effect happens (e.g., 'Raising the flow rate lowers absorber temperature, which cuts convective loss') instead of vague praise.",
  "- PRESERVE 100% SCIENTIFIC INTEGRITY: Keep every mathematical equation (`$$...$$`, `$...$`), numerical value, SI unit, table, and verified citation completely accurate.",
].join("\n");

export function detectRequestedWordCount(prompt: string): number | null {
  const m = prompt.match(/\b(\d{3,5})\s*(?:\+\s*)?(?:words?|word\s+count)\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 100 ? n : null;
}

export function runPlannerAgent(
  prompt: string,
  mode: string,
  hasAttachment: boolean,
  turnCount: number,
  isHumanizeRequest = false,
  fullConversationText = "",
  modelTier = "chetak-1.1",
  skipDiagrams = false
): AgentPlan {
  const combinedText = fullConversationText || prompt;
  const lower = prompt.toLowerCase();
  const requestedWords = detectRequestedWordCount(combinedText);
  const requestedIntroWords = detectRequestedIntroWords(combinedText);
  const requestedRefCount = detectRequestedRefCount(combinedText);
  const isChetak12 = typeof modelTier === "string" && modelTier.startsWith("chetak-1.2");
  const wantsDiagrams = !skipDiagrams && detectWantsDiagrams(combinedText);
  const diagramRequiresUpgrade = wantsDiagrams && !isChetak12;

  let domain = "Multidisciplinary Science & Engineering";
  if (/\b(solar|thermal|exergy|heat|lattice|crystal|quantum|relativity|photon|thermodynamic|fluid|navier|mechanics|electromagnet|plasma|optics|condensed matter|drying)\b/i.test(lower)) {
    domain = "Mechanical, Thermal & Materials Science";
  } else if (/\b(neural|transformer|llm|deep learning|machine learning|computer vision|algorithm|optimization|reinforcement|edge ai)\b/i.test(lower)) {
    domain = "Artificial Intelligence & Computer Science";
  } else if (/\b(perfusion|clinical|biomedical|cell|genome|protein|drug|medical|pathology|neuro|cardiac|embalming)\b/i.test(lower)) {
    domain = "Biomedical & Clinical Sciences";
  } else if (/\b(catalyst|polymer|molecular|reaction|electrochem|battery|synthesis|spectroscopy)\b/i.test(lower)) {
    domain = "Chemistry & Chemical Engineering";
  } else if (/\b(integral|differential|eigenvalue|matrix|theorem|proof|probability|stochastic|topology)\b/i.test(lower)) {
    domain = "Pure & Applied Mathematics";
  }

  // Dedicated Humanizer rewrite task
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
      requestedWords,
      requestedIntroWords,
      requestedRefCount,
      searchQuery: "",
      requiredSections: ["Humanized Publication-Grade Rewrite"],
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
      requestedWords,
      requestedIntroWords,
      requestedRefCount,
      searchQuery: extractSearchQuery(prompt),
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
      /\b(generate|write|draft|create|produce|build)\s+(the\s+)?(full|complete|entire|whole)\s+(paper|manuscript|article|draft)\b/i.test(lower) ||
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
        requestedWords,
        requestedIntroWords,
        requestedRefCount,
        searchQuery: extractSearchQuery(prompt),
        requiredSections: ["Targeted Research Paper Requirement Questions"],
      };
    }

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
      requestedWords: requestedWords || 3800,
      requestedIntroWords: requestedIntroWords || 1200,
      requestedRefCount: requestedRefCount || 20,
      searchQuery: extractSearchQuery(combinedText),
      requiredSections: [
        "Title, Abstract & Keywords",
        "Nomenclature / Abbreviations Table",
        "1. Introduction (Primary Deep Focus: Literature Progression, 3 Explicit Gaps, Objectives)",
        "2. Materials and Methods (Setup, Parameters, Uncertainty)",
        "3. Mathematical Modelling (Numbered Equations)",
        "4. Results and Discussion (Validation, Literature Comparison, Scale-up)",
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

  const needsWebSearch = shouldAutoSearchWeb(prompt, hasAttachment);
  const needsMathAudit =
    taskType === "math_derivation" ||
    /\b(equation|formula|derive|math|unit|si|calculate|law|model|theorem)\b/i.test(lower);

  return {
    domain,
    taskType,
    needsWebSearch,
    includeConferences: taskType === "find_journal_conference",
    needsMathAudit,
    wantsReferences: explicitlyAsksRefs || taskType === "literature_review",
    wantsDiagrams: wantsDiagrams && isChetak12,
    diagramRequiresUpgrade,
    openCanvas: false,
    requestedWords,
    requestedIntroWords,
    requestedRefCount,
    searchQuery: extractSearchQuery(prompt),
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
  fullConversationText?: string;
  mode: string;
  modelTier?: string;
  skipDiagrams?: boolean;
  hasAttachment: boolean;
  groundingContext?: string;
  turnCount: number;
  humanize?: boolean;
  isHumanizeRequest?: boolean;
  onStep?: (step: AgentStepEvent) => void;
}): Promise<{
  plan: AgentPlan;
  sources: VerifiedSource[];
  journals: DiscoveredJournal[];
  conferences: DiscoveredJournal[];
  evidenceBlock: string;
  mathChecklist: string;
}> {
  // Agent 1: Planner Agent
  const plan = runPlannerAgent(
    params.prompt,
    params.mode,
    params.hasAttachment,
    params.turnCount,
    Boolean(params.isHumanizeRequest),
    params.fullConversationText || params.prompt,
    params.modelTier || "chetak-1.1",
    Boolean(params.skipDiagrams)
  );
  params.onStep?.({
    id: "planner",
    agent: "Planner Agent",
    status: "done",
    detail: `${plan.domain} • ${plan.taskType.replace(/_/g, " ")}${plan.requestedIntroWords ? ` • Intro ${plan.requestedIntroWords}w` : ""}${plan.requestedRefCount ? ` • ${plan.requestedRefCount} refs` : ""}`,
  });

  // Agent 2: Live Journal, Conference & Web Research Agent
  let sources: VerifiedSource[] = [];
  let journals: DiscoveredJournal[] = [];
  let conferences: DiscoveredJournal[] = [];

  if (plan.needsWebSearch) {
    params.onStep?.({
      id: "researcher",
      agent: plan.includeConferences ? "Journal & Conference Agent" : "Literature & Web Agent",
      status: "running",
      detail: plan.includeConferences
        ? "Analyzing manuscript subject & matching journals (Q1–Q4) + conferences…"
        : `Gathering live journal & web knowledge${plan.requestedRefCount ? ` (targeting ${plan.requestedRefCount} references)` : ""}…`,
    });
    const searchRes = await runAutoScientificWebSearch(params.fullConversationText || params.prompt, {
      includeConferences: plan.includeConferences,
      documentContext: plan.taskType === "find_journal_conference" ? params.groundingContext : undefined,
      desiredRefCount: plan.requestedRefCount || undefined,
    });
    sources = searchRes.sources;
    journals = searchRes.journals;
    conferences = searchRes.conferences;
    params.onStep?.({
      id: "researcher",
      agent: plan.includeConferences ? "Journal & Conference Agent" : "Literature & Web Agent",
      status: "done",
      detail: plan.includeConferences
        ? `Matched ${journals.length} journals (all tiers) & ${conferences.length} conferences`
        : sources.length > 0 || journals.length > 0
        ? `Gathered ${journals.length} journals & ${sources.length} live knowledge sources`
        : "Using verified first-principles scientific knowledge",
    });
  } else {
    params.onStep?.({
      id: "researcher",
      agent: "Literature & Web Agent",
      status: "skipped",
      detail:
        plan.taskType === "research_interview"
          ? "Clarifying your manuscript requirements first"
          : plan.taskType === "humanize_rewrite"
          ? "Humanizing your text directly"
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
  return { plan, sources, journals, conferences, evidenceBlock, mathChecklist };
}

export function buildQ1SystemPrompt(
  mode: string,
  plan: AgentPlan,
  mathChecklist: string,
  humanize = false
): string {
  // 1. Humanizer Rewrite Mode
  if (plan.taskType === "humanize_rewrite") {
    return [
      "You are Chetak 1.1 Academic Humanizer by Ananta Labs India.",
      "Rewrite the provided scientific/technical text so it reads 100% like an authentic, publication-ready human scholar while preserving EVERY fact, number, equation (`$$...$$`, `$...$`), table, and citation.",
      ACADEMIC_HUMANIZER_DIRECTIVE,
      "Output ONLY the improved humanized text cleanly in Markdown (no meta-commentary like 'Here is the humanized version').",
    ].join("\n\n");
  }

  // 2. Research AI — Interactive Requirement Interview (Turn 1)
  if (plan.taskType === "research_interview") {
    return [
      "You are Chetak 1.1 Research Paper Architect by Ananta Labs India.",
      "The user wants to develop a complete, publication-grade scientific paper (following the Springer Technical Paper structure with an **extra-strong, deeply argued Section 1. Introduction**).",
      "Before generating the full manuscript into the Canvas, ask **7 concise, high-value clarifying questions** tailored specifically to their topic so the paper matches their exact work:",
      "1. **Study Type & Target Journal Tier:** Experimental investigation, numerical/simulation study, analytical derivation, or systematic review? Any preferred journal tier (Q1–Q4 / Springer / Elsevier / IEEE / MDPI)?",
      "2. **Introduction Length (in Words):** How many words should **Section 1. Introduction** be (e.g., `1,000`, `1,500`, `2,000+` words) and what is your overall target word count for the full paper?",
      "3. **Exact Number of References Needed:** How many references should be cited and listed in continuous serial order (`1.` to `N.`, e.g., `15`, `25`, `36`, or `50`)?",
      "4. **Scientific Images / Diagrams / Graphs (Chetak 1.2 Feature):** Would you like Chetak to generate and embed publication-grade scientific diagrams or parametric graphs inside your paper? *(Reply **Yes** or **No** — diagram & graph generation is unlocked on **Chetak 1.2**.)*",
      "5. **System / Methodology / Dataset:** What specific apparatus, materials, algorithm, or dataset are you using (or should Chetak formulate a realistic reference design)?",
      "6. **Governing Variables & Quantitative Results:** Do you have measured/simulated numbers, operating ranges, or uncertainties you want embedded, or should Chetak build a rigorous theoretical/benchmark framework?",
      "7. **Author & Affiliation Details (Optional):** Names, department, and institution for the manuscript header (or placeholders).",
      "Keep your response warm, crisp, and structured. End with a short note: *\"Reply with your answers (or attach your raw notes/data PDF/DOCX), or simply say **'generate full paper now'** and I will draft the complete Springer-format manuscript directly in the Canvas.\"*",
      "Do NOT append any References section during this requirement-gathering step.",
    ].join("\n\n");
  }

  // 3. Find Journal & Conference Mode
  if (plan.taskType === "find_journal_conference") {
    return [
      "You are Chetak 1.1 Journal & Conference Matching Intelligence by Ananta Labs India.",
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

  // 4. Full Scientific Paper Generation (Research AI Mode — Springer Technical Paper Format)
  if (plan.taskType === "full_scientific_paper") {
    const wordTarget = plan.requestedWords || 3800;
    const introTarget = plan.requestedIntroWords || 1200;
    const refTarget = plan.requestedRefCount || 20;
    const diagramDirective = plan.wantsDiagrams
      ? [
          "SCIENTIFIC DIAGRAMS & GRAPHS (CHETAK 1.2 ACTIVE):",
          "- Generate **2–3 clean, publication-grade vector scientific figures/graphs** embedded directly in the appropriate sections (e.g., Fig. 1 System Schematic in Section 2, Fig. 2 Parametric Performance Plot / Comparison Bar Chart in Section 4) using fenced ```` ```svg ```` blocks (`<svg viewBox=\"0 0 760 400\" xmlns=\"http://www.w3.org/2000/svg\">...</svg>`).",
          "- Style every SVG like a crisp Springer journal figure: clean light/slate card background, clear labeled axes with SI units, gridlines, legend, data curves/bars, callout labels, and a bold Markdown caption immediately below (`**Fig. 1** ...`). Never use external image URLs.",
        ].join("\n")
      : "";

    return [
      "You are Chetak Research Paper Architect by Ananta Labs India.",
      "Generate a **COMPLETE, EXHAUSTIVE, PUBLICATION-READY SCIENTIFIC PAPER** following the exact Springer Technical Paper architecture below.",
      SPRINGER_TECHNICAL_PAPER_FORMAT,
      ACADEMIC_HUMANIZER_DIRECTIVE,
      `PRIMARY FOCUS — ULTRA-STRONG SECTION 1. INTRODUCTION (CRITICAL): Dedicate primary scholarly depth to **Section 1. Introduction** (at least **${introTarget} words**). Build an authoritative multi-paragraph narrative: (1) global industrial/scientific urgency with concrete quantitative context, (2) technical shortcomings of conventional baselines, (3) deep critical synthesis of prior peer-reviewed studies grouped by mechanism/geometry/materials/modelling citing [1], [2], [3]... with specific numbers and trade-offs, (4) three sharply defined research gaps explaining why prior studies do not solve this exact problem, and (5) clearly enumerated objectives (i)–(v).`,
      `EXACT REFERENCE COUNT & SERIAL NUMBERING (STRICT): You MUST include **EXACTLY ${refTarget} references** in \`### References\`, numbered strictly in continuous serial order \`1.\`, \`2.\`, \`3.\`, ..., \`${refTarget}.\` (zero skipped numbers, zero duplicate numbers, zero \`[S1]\` tags). Every inline citation \`[1]\` through \`[${refTarget}]\` must match its exact serial number in \`### References\` using Springer style (\`1. Author A, Author B (Year) Title. Journal Vol:Pages. https://doi.org/...\`). Prioritize the real retrieved papers from \`<live_web_and_literature_evidence>\` first.`,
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
      "You are Chetak 1.1, a fast, authoritative scientific and multidisciplinary AI assistant created by Ananta Labs India.",
    document:
      "You are Chetak 1.1 Scientific & Technical Document Architect by Ananta Labs India, producing complete, exhaustive publication-ready documents engineered for direct export to Word (.docx), PDF, LaTeX (.tex), and CSV.",
    math_code:
      "You are Chetak 1.1 Mathematical, Symbolic & Computational Engineering Engine by Ananta Labs India, delivering exact first-principles derivations and production-grade scientific computing code.",
  };

  const wordDirective = plan.requestedWords
    ? `UNLIMITED WORD-COUNT FULFILLMENT: The user explicitly requested **${plan.requestedWords} words**. Write thoroughly to meet or exceed ${plan.requestedWords} words of rich, non-repetitive content. NEVER cut short or refuse due to length.`
    : "COMPREHENSIVE DEPTH: Never artificially shorten your response. Give thorough, pure, high-value content matching the user's request.";

  const refRule = plan.wantsReferences
    ? "Include accurate inline citations and references only for verified real works — never fabricate DOIs."
    : "PURE CONTENT RULE (IMPORTANT): Deliver pure, authoritative content synthesized seamlessly from verified scientific/journal/internet knowledge. Do NOT append a 'References' section or sprinkle `[S1]` tags unless the user specifically asked for references or citations.";

  return [
    modeHeader[mode] || modeHeader.general,
    `Active Domain: ${plan.domain}.`,
    "CORE STANDARDS:",
    "1. Synthesize pure, deep, accurate content from your full scientific knowledge enriched by live journal/internet context — NEVER limit your answer to only summarizing search snippets.",
    `2. ${refRule}`,
    "3. Format all display equations cleanly in `$$...$$` and inline variable symbols in `$...$` (e.g., `$\\Delta p$`, `$\\eta_{\\text{th}}$`, `$\\dot{m}$`, `$\\alpha$`). Include a Nomenclature table (`| Symbol | Definition | SI Unit |`) whenever equations appear.",
    "4. When an `<attached_user_document>` is provided, analyze ONLY the actual uploaded document thoroughly without inventing unstated apparatus or DOIs.",
    "5. NEVER output raw LaTeX layout commands (`\\begin{tabular}`, `\\begin{center}`, `\\tiny`, `\\scriptsize`, `\\ttbl`) or synthetic `[ID:...]` tags.",
    "6. Never mention any underlying third-party API or provider; you are Chetak 1.1 by Ananta Labs India.",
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
