// Chetak 1.1 — Collaborative Multi-Agent Q1 Scientific Orchestrator
// Coordinates:
//   1. Planner Agent (domain routing, Q1 paper structure planning, search query decomposition)
//   2. Live Literature & Web Research Agent (OpenAlex Q1 journals, arXiv, Wikipedia)
//   3. Math & Verification Agent (equation detection, SI dimensional audit checklist)
//   4. Q1 Scientific Synthesis Agent (publication-grade manuscript & verified citations)

import {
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
  taskType: "q1_manuscript" | "literature_review" | "math_derivation" | "document_analysis" | "general_scientific";
  needsWebSearch: boolean;
  needsMathAudit: boolean;
  searchQuery: string;
  requiredSections: string[];
}

export function runPlannerAgent(prompt: string, mode: string, hasAttachment: boolean): AgentPlan {
  const lower = prompt.toLowerCase();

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
  } else if (/\b(q1|paper|manuscript|introduction|abstract|journal|review|literature|state of the art|sota)\b/i.test(lower)) {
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
    taskType === "q1_manuscript"
      ? [
          "Background & Scientific Significance (with inline citations [S1], [S2]...)",
          "Theoretical Framework & Governing Equations (clean $$...$$ LaTeX + Nomenclature Table)",
          "State-of-the-Art Progress & Quantitative Benchmarks",
          "Key Knowledge Gaps & Open Scientific Challenges",
          "References (strictly verified retrieved sources)",
        ]
      : taskType === "literature_review"
      ? [
          "Executive Research Synthesis",
          "Comparative Literature Matrix (Markdown Table)",
          "Governing Mathematical / Mechanistic Formulations",
          "Critical Limitations & Research Frontier",
          "References",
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
  evidenceBlock: string;
  mathChecklist: string;
}> {
  // Agent 1: Planner Agent
  const plan = runPlannerAgent(params.prompt, params.mode, params.hasAttachment);
  params.onStep?.({
    id: "planner",
    agent: "Planner Agent",
    status: "done",
    detail: `${plan.domain} • ${plan.taskType.replace(/_/g, " ")}`,
  });

  // Agent 2: Live Literature & Web Research Agent
  let sources: VerifiedSource[] = [];
  if (plan.needsWebSearch) {
    params.onStep?.({
      id: "researcher",
      agent: "Literature & Web Agent",
      status: "running",
      detail: `Searching live journals, arXiv & web for "${plan.searchQuery}"…`,
    });
    const searchRes = await runAutoScientificWebSearch(params.prompt);
    sources = searchRes.sources;
    params.onStep?.({
      id: "researcher",
      agent: "Literature & Web Agent",
      status: "done",
      detail:
        sources.length > 0
          ? `Retrieved ${sources.length} verified live sources (journals, arXiv & web)`
          : "No external matches returned; proceeding from verified scientific principles",
    });
  } else {
    params.onStep?.({
      id: "researcher",
      agent: "Literature & Web Agent",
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

  // Agent 4 status: Q1 Synthesizer starting
  params.onStep?.({
    id: "synthesizer",
    agent: "Q1 Synthesis Agent",
    status: "running",
    detail: "Composing Q1-journal-grade scientific response with verified citations…",
  });

  const evidenceBlock = formatSourcesForPrompt(sources);
  return { plan, sources, evidenceBlock, mathChecklist };
}

export function buildQ1SystemPrompt(mode: string, plan: AgentPlan, mathChecklist: string): string {
  const modeHeader: Record<string, string> = {
    general:
      "You are Chetak 1.1, a premier Q1-journal-grade scientific and multidisciplinary AI system created by Ananta Labs India.",
    research:
      "You are Chetak 1.1 (Ananta Research AI), a principal scientific research intelligence system operating at Q1 peer-reviewed journal standards (Nature, Science, IEEE Transactions, Physical Review, Elsevier Q1).",
    document:
      "You are Chetak 1.1 Scientific Manuscript & Document Architect by Ananta Labs India, producing complete publication-ready Q1 documents for direct export to Word (.docx), PDF, LaTeX (.tex), and CSV.",
    math_code:
      "You are Chetak 1.1 Mathematical, Symbolic & Computational Engineering Engine by Ananta Labs India, delivering exact first-principles derivations and production-grade scientific computing code.",
  };

  return [
    modeHeader[mode] || modeHeader.general,
    `Active Domain: ${plan.domain} | Planned Structure: ${plan.requiredSections.join(" → ")}.`,
    "",
    "Q1 PEER-REVIEWED SCIENTIFIC STANDARDS:",
    "1. Write authoritative, precise, publication-grade third-person scientific prose — never use filler, clichés, or synthetic templates.",
    "2. CITATION INTEGRITY: When <live_web_and_literature_evidence> is provided, synthesize those real peer-reviewed findings and cite them inline as `[S1]`, `[S2]`, etc. NEVER fabricate DOIs, author names, journal names, sample sizes, or p-values. Do NOT write a separate `### References` section at the end — the verified references block is appended automatically.",
    "3. PROPER MATHEMATICAL SYMBOLS & NOMENCLATURE: Format all display equations cleanly in `$$...$$` and all inline variables/symbols in `$...$` (e.g., `$\\Delta P$`, `$\\eta$`, `$\\alpha$`, `$\\mathbf{u}$`, `$r^4$`). Always provide a clean Markdown Nomenclature table (`| Symbol | Physical Meaning | SI Unit |`) whenever equations appear.",
    "4. STRICT DOCUMENT GROUNDING: When an <attached_user_document> is present, analyze ONLY the actual uploaded paper without inventing unstated apparatus, authors, or DOIs.",
    "5. NEVER output raw LaTeX layout commands (`\\begin{tabular}`, `\\begin{center}`, `\\tiny`, `\\scriptsize`, `\\ttbl`) or synthetic `[ID:...]` tags.",
    "6. Never mention any underlying third-party API or provider; you are Chetak 1.1 by Ananta Labs India.",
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
