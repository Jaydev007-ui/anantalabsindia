// Chetak 1.1 — Collaborative Multi-Agent Q1 Scientific Orchestrator
// Coordinates:
//   1. Planner Agent (domain routing, Q1 paper structure planning, search query decomposition)
//   2. Live Literature & Web Research Agent (OpenAlex Q1 journals, arXiv, Wikipedia)
//   3. Math & Verification Agent (equation detection, SI dimensional audit checklist)
//   4. Q1 Scientific Synthesis Agent (publication-grade manuscript & verified citations)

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
    | "journal_finder"
    | "q1_manuscript"
    | "literature_review"
    | "math_derivation"
    | "document_analysis"
    | "general_scientific";
  needsWebSearch: boolean;
  needsMathAudit: boolean;
  requestedWords: number | null;
  searchQuery: string;
  requiredSections: string[];
}

export function detectRequestedWordCount(prompt: string): number | null {
  const m = prompt.match(/\b(\d{3,5})\s*(?:\+\s*)?(?:words?|word\s+count)\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 100 ? n : null;
}

export function runPlannerAgent(prompt: string, mode: string, hasAttachment: boolean): AgentPlan {
  const lower = prompt.toLowerCase();
  const requestedWords = detectRequestedWordCount(prompt);

  let domain = "Multidisciplinary Science & Engineering";
  if (/\b(lattice|crystal|quantum|relativity|photon|thermodynamic|fluid|navier|mechanics|electromagnet|plasma|optics|condensed matter)\b/i.test(lower)) {
    domain = "Physics & Materials Science";
  } else if (/\b(neural|transformer|llm|deep learning|machine learning|computer vision|algorithm|optimization|reinforcement)\b/i.test(lower)) {
    domain = "Artificial Intelligence & Computer Science";
  } else if (/\b(perfusion|clinical|biomedical|cell|genome|protein|drug|medical|pathology|neuro|cardiac|embalming)\b/i.test(lower)) {
    domain = "Biomedical & Clinical Sciences";
  } else if (/\b(catalyst|polymer|molecular|reaction|electrochem|battery|synthesis|spectroscopy)\b/i.test(lower)) {
    domain = "Chemistry & Chemical Engineering";
  } else if (/\b(integral|differential|eigenvalue|matrix|theorem|proof|probability|stochastic|topology)\b/i.test(lower)) {
    domain = "Pure & Applied Mathematics";
  }

  let taskType: AgentPlan["taskType"] = "general_scientific";
  if (hasAttachment) {
    taskType = "document_analysis";
  } else if (/\b(find|list|recommend|suggest|which|best|all)\b.*\bjournals?\b|\bjournals?\s+(for|related|on|about|in)\b/i.test(lower)) {
    taskType = "journal_finder";
  } else if (/\b(q1|q2|q3|q4|paper|manuscript|introduction|abstract|journal|review|literature|state of the art|sota)\b/i.test(lower)) {
    taskType = /\b(review|literature|survey|compare|sota)\b/i.test(lower) ? "literature_review" : "q1_manuscript";
  } else if (mode === "math_code" || /\b(derive|derivation|prove|equation|formula|calculate|solve|integral|pde|ode)\b/i.test(lower)) {
    taskType = "math_derivation";
  } else if (mode === "research") {
    taskType = "q1_manuscript";
  }

  const needsWebSearch = shouldAutoSearchWeb(prompt, hasAttachment);
  const needsMathAudit =
    taskType === "math_derivation" ||
    taskType === "q1_manuscript" ||
    /\b(equation|formula|derive|math|unit|si|calculate|law|model|theorem)\b/i.test(lower);

  const requiredSections =
    taskType === "journal_finder"
      ? [
          "Comprehensive Directory of Matching Peer-Reviewed Journals (ALL Tiers: Q1, Q2, Q3, Q4, Open-Access & Specialized — Markdown Table with Journal Name, Publisher, ISSN, Access Model, Scope & Link)",
          "Journal Selection Guidance (Scope Fit, Impact vs. Acceptance Speed, Open-Access Options)",
          "Representative Published Articles in These Journals (with inline [S1], [S2]... citations)",
        ]
      : taskType === "q1_manuscript"
      ? [
          "Background & Scientific Significance (with inline citations [S1], [S2]...)",
          "Theoretical Framework & Governing Equations (clean $$...$$ LaTeX + Nomenclature Table)",
          "State-of-the-Art Progress & Quantitative Benchmarks",
          "Key Knowledge Gaps & Open Scientific Challenges",
        ]
      : taskType === "literature_review"
      ? [
          "Executive Research Synthesis",
          "Comparative Literature & Relevant Journals Matrix (Markdown Table covering Q1–Q4 & specialized venues)",
          "Governing Mathematical / Mechanistic Formulations",
          "Critical Limitations & Research Frontier",
        ]
      : taskType === "math_derivation"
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
      : [
          "Core Scientific Explanation",
          "Mathematical / Technical Formulation (when applicable)",
          "Verified Evidence & Practical Implications",
        ];

  return {
    domain,
    taskType,
    needsWebSearch,
    needsMathAudit,
    requestedWords,
    searchQuery: extractSearchQuery(prompt),
    requiredSections,
  };
}

export async function runMultiAgentContextGathering(params: {
  prompt: string;
  mode: string;
  hasAttachment: boolean;
  onStep?: (step: AgentStepEvent) => void;
}): Promise<{
  plan: AgentPlan;
  sources: VerifiedSource[];
  journals: DiscoveredJournal[];
  evidenceBlock: string;
  mathChecklist: string;
}> {
  // Agent 1: Planner Agent
  const plan = runPlannerAgent(params.prompt, params.mode, params.hasAttachment);
  params.onStep?.({
    id: "planner",
    agent: "Planner Agent",
    status: "done",
    detail: `${plan.domain} • ${plan.taskType.replace(/_/g, " ")}${plan.requestedWords ? ` • Target ${plan.requestedWords} words` : ""}`,
  });

  // Agent 2: Live Literature & All-Journal Research Agent
  let sources: VerifiedSource[] = [];
  let journals: DiscoveredJournal[] = [];
  if (plan.needsWebSearch) {
    params.onStep?.({
      id: "researcher",
      agent: "Journal & Literature Agent",
      status: "running",
      detail: `Searching all journals (Q1–Q4), CrossRef, OpenAlex & arXiv for "${plan.searchQuery}"…`,
    });
    const searchRes = await runAutoScientificWebSearch(params.prompt);
    sources = searchRes.sources;
    journals = searchRes.journals;
    params.onStep?.({
      id: "researcher",
      agent: "Journal & Literature Agent",
      status: "done",
      detail:
        sources.length > 0 || journals.length > 0
          ? `Found ${journals.length} journals (all tiers) & ${sources.length} verified articles`
          : "No external matches returned; proceeding from verified scientific principles",
    });
  } else {
    params.onStep?.({
      id: "researcher",
      agent: "Journal & Literature Agent",
      status: "skipped",
      detail: params.hasAttachment ? "Focused strictly on attached document" : "Direct query (no web lookup needed)",
    });
  }

  // Agent 3: Math & Verification Agent
  const mathChecklist = plan.needsMathAudit
    ? [
        "MATHEMATICAL & DIMENSIONAL AUDIT DIRECTIVE:",
        "- Verify every equation from first principles before writing (check signs, derivatives, vector operators, and boundary conditions).",
        "- Confirm dimensional homogeneity in SI base units (kg, m, s, A, K, mol) for every term.",
        "- Include a Markdown Nomenclature table (`| Symbol | Physical Meaning | SI Unit |`) using proper inline LaTeX (`$\\Delta P$`, `$\\eta$`, `$\\alpha$`, `$\\sigma$`, `$r^4$`).",
      ].join("\n")
    : "";

  params.onStep?.({
    id: "verifier",
    agent: "Math & Verification Agent",
    status: "done",
    detail: plan.needsMathAudit
      ? "SI dimensional consistency & symbolic equation rules armed"
      : "Factual grounding & anti-hallucination guardrails armed",
  });

  // Agent 4 status: Scientific Synthesizer starting
  params.onStep?.({
    id: "synthesizer",
    agent: "Scientific Synthesis Agent",
    status: "running",
    detail: plan.requestedWords
      ? `Writing full ${plan.requestedWords}-word publication-grade synthesis…`
      : "Composing comprehensive scientific synthesis with verified journals & citations…",
  });

  const evidenceBlock = formatSourcesForPrompt(sources, journals);
  return { plan, sources, journals, evidenceBlock, mathChecklist };
}

export function buildQ1SystemPrompt(mode: string, plan: AgentPlan, mathChecklist: string): string {
  const modeHeader: Record<string, string> = {
    general:
      "You are Chetak 1.1, a premier scientific and multidisciplinary AI system created by Ananta Labs India.",
    research:
      "You are Chetak 1.1 (Ananta Research AI), a principal scientific research intelligence system operating at peer-reviewed journal standards across all scientific disciplines.",
    document:
      "You are Chetak 1.1 Scientific Manuscript & Document Architect by Ananta Labs India, producing complete, exhaustive publication-ready documents for direct export to Word (.docx), PDF, LaTeX (.tex), and CSV.",
    math_code:
      "You are Chetak 1.1 Mathematical, Symbolic & Computational Engineering Engine by Ananta Labs India, delivering exact first-principles derivations and production-grade scientific computing code.",
  };

  const wordDirective = plan.requestedWords
    ? `7. UNLIMITED WORD-COUNT FULFILLMENT (CRITICAL): The user explicitly requested **${plan.requestedWords} words**. You MUST write thoroughly and extensively to meet or exceed ${plan.requestedWords} words of rich, non-repetitive scientific content, detailed derivations, literature synthesis, and structured tables. NEVER cut short, summarize prematurely, or refuse due to length.`
    : "7. COMPREHENSIVE DEPTH (NO ARTIFICIAL WORD LIMITS): Never artificially shorten or truncate your response. Provide thorough, deeply detailed, complete scientific coverage matching the full depth and length the user asks for.";

  return [
    modeHeader[mode] || modeHeader.general,
    `Active Domain: ${plan.domain} | Planned Structure: ${plan.requiredSections.join(" → ")}.`,
    "",
    "SCIENTIFIC RIGOR, ALL-TIER JOURNAL DISCOVERY & FORMATTING STANDARDS:",
    "1. Write authoritative, thorough, publication-grade third-person scientific prose — never use filler, clichés, or synthetic templates.",
    "2. ALL-TIER JOURNAL COVERAGE & CITATION INTEGRITY: Include relevant peer-reviewed journals across ALL tiers (Q1, Q2, Q3, Q4, open-access, regional, and specialized journals — NEVER restrict only to Q1). Cite retrieved articles inline as `[S1]`, `[S2]`, etc., and present discovered journals clearly in a Markdown table (`| Journal Name | Publisher | ISSN | Access | Scope & Relevance |`) when relevant. NEVER fabricate DOIs or ISSNs. Do NOT write a separate `### References` section at the end — the verified references block is appended automatically.",
    "3. PROPER MATHEMATICAL SYMBOLS & NOMENCLATURE: Format all display equations cleanly in `$$...$$` and all inline variables/symbols in `$...$` (e.g., `$\\Delta P$`, `$\\eta$`, `$\\alpha$`, `$\\mathbf{u}$`, `$r^4$`). Always provide a clean Markdown Nomenclature table (`| Symbol | Physical Meaning | SI Unit |`) whenever equations appear.",
    "4. STRICT DOCUMENT GROUNDING: When an <attached_user_document> is present, analyze ONLY the actual uploaded paper without inventing unstated apparatus, authors, or DOIs.",
    "5. NEVER output raw LaTeX layout commands (`\\begin{tabular}`, `\\begin{center}`, `\\tiny`, `\\scriptsize`, `\\ttbl`) or synthetic `[ID:...]` tags.",
    "6. Never mention any underlying third-party API or provider; you are Chetak 1.1 by Ananta Labs India.",
    wordDirective,
    mathChecklist ? `\n${mathChecklist}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function formatVerifiedReferencesMarkdown(sources: VerifiedSource[]): string {
  if (!sources.length) return "";
  const lines = sources.map((s) => {
    const authors = s.authors ? `${s.authors}. ` : "";
    const year = s.year ? `(${s.year}). ` : "";
    const venue = s.venue ? `*${s.venue}*. ` : "";
    const cites = typeof s.citations === "number" && s.citations > 0 ? ` [Cited by ${s.citations}]` : "";
    const link = s.doi ? `DOI: https://doi.org/${s.doi}` : s.url;
    return `- **[${s.id}]** ${authors}${year}**${s.title}**. ${venue}${link}${cites}`;
  });
  return `\n\n---\n### Verified References\n${lines.join("\n")}`;
}
