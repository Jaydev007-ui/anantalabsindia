// Chetak AI — Full-Length Document Chunker (Up to 100 Pages), Image Preservation & Multi-Part Manuscript Planner

export const MAX_DOCUMENT_PAGES = 100;
export const WORDS_PER_PAGE = 420;

export interface ManuscriptPartSpec {
  partIndex: number;
  totalParts: number;
  title: string;
  targetWords: number;
  instructions: string;
  includeReferences: boolean;
  includeDiagrams: boolean;
}

/**
 * Replaces embedded Markdown base64 figures `![caption](data:image/...)` with lightweight
 * tokens `[[CHETAK_FIGURE_N]]` so LLM prompts stay tiny and images never get corrupted or dropped.
 */
export function stripImagesForLlm(markdown: string): {
  text: string;
  imageMap: Record<string, string>;
} {
  const imageMap: Record<string, string> = {};
  let counter = 0;

  const text = markdown.replace(
    /!\[([^\]]*)\]\((data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]+)\)/g,
    (fullMatch) => {
      counter += 1;
      const token = `[[CHETAK_FIGURE_${counter}]]`;
      imageMap[token] = fullMatch;
      return token;
    }
  );

  return { text, imageMap };
}

/**
 * Restores every `[[CHETAK_FIGURE_N]]` token back to its original `![caption](data:image/...)`.
 * If an LLM accidentally omitted any token present in the source chunk, appends it cleanly at the end.
 */
export function restoreImagesFromLlm(
  llmMarkdown: string,
  imageMap: Record<string, string>,
  expectedTokensInChunk?: string[]
): string {
  let out = llmMarkdown;
  for (const [token, originalImg] of Object.entries(imageMap)) {
    if (out.includes(token)) {
      out = out.split(token).join(originalImg);
    }
  }

  if (expectedTokensInChunk && expectedTokensInChunk.length > 0) {
    const missing: string[] = [];
    for (const token of expectedTokensInChunk) {
      const originalImg = imageMap[token];
      if (!originalImg) continue;
      if (!out.includes(originalImg)) {
        missing.push(originalImg);
      }
    }
    if (missing.length > 0) {
      out = `${out.trimEnd()}\n\n${missing.join("\n\n")}`;
    }
  }

  return out;
}

/**
 * Extracts `[[CHETAK_FIGURE_N]]` tokens appearing in a specific chunk.
 */
export function getTokensInChunk(chunkText: string): string[] {
  const matches = chunkText.match(/\[\[CHETAK_FIGURE_\d+\]\]/g);
  return matches ? Array.from(new Set(matches)) : [];
}

/**
 * Splits a long manuscript/document (without base64 payloads) cleanly on heading & paragraph
 * boundaries so each chunk is ~1,200–2,000 words — never splitting inside a Markdown table or $$...$$ block.
 */
export function splitDocumentIntoChunks(
  textWithoutDataUris: string,
  targetWordsPerChunk = 1600
): string[] {
  const normalized = (textWithoutDataUris || "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const totalWords = normalized.split(/\s+/).filter(Boolean).length;
  if (totalWords <= targetWordsPerChunk + 350) {
    return [normalized];
  }

  // Group lines into atomic blocks (paragraphs, tables, display equations, code fences, headings)
  const lines = normalized.split("\n");
  const blocks: string[] = [];
  let buf: string[] = [];
  let inMath = false;
  let inCode = false;
  let inTable = false;

  const flush = () => {
    const joined = buf.join("\n").trim();
    if (joined) blocks.push(joined);
    buf = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      if (!inCode) {
        flush();
        inCode = true;
        buf.push(line);
      } else {
        buf.push(line);
        flush();
        inCode = false;
      }
      continue;
    }
    if (inCode) {
      buf.push(line);
      continue;
    }

    if (trimmed.startsWith("$$") || trimmed.startsWith("\\[")) {
      const closeDelim = trimmed.startsWith("\\[") ? "\\]" : "$$";
      if (!inMath && trimmed.endsWith(closeDelim) && trimmed.length > 4) {
        flush();
        blocks.push(line);
        continue;
      }
      if (!inMath) {
        flush();
        inMath = true;
        buf.push(line);
      } else {
        buf.push(line);
        if (trimmed.includes(closeDelim)) {
          flush();
          inMath = false;
        }
      }
      continue;
    }
    if (inMath) {
      buf.push(line);
      continue;
    }

    if (trimmed.startsWith("|")) {
      if (!inTable) {
        flush();
        inTable = true;
      }
      buf.push(line);
      continue;
    } else if (inTable) {
      flush();
      inTable = false;
    }

    if (/^#{1,4}\s+/.test(trimmed)) {
      flush();
      blocks.push(line);
      continue;
    }

    if (!trimmed) {
      flush();
      continue;
    }

    buf.push(line);
  }
  flush();

  const chunks: string[] = [];
  let currentBlocks: string[] = [];
  let currentWords = 0;

  for (const block of blocks) {
    const w = block.split(/\s+/).filter(Boolean).length;
    const isHeading = /^#{1,3}\s+/.test(block.trim());

    // Break cleanly before major headings once we've built a solid chunk, or at max budget
    if (
      currentBlocks.length > 0 &&
      ((isHeading && currentWords >= Math.round(targetWordsPerChunk * 0.72)) ||
        currentWords + w > Math.round(targetWordsPerChunk * 1.25))
    ) {
      chunks.push(currentBlocks.join("\n\n"));
      currentBlocks = [];
      currentWords = 0;
    }

    currentBlocks.push(block);
    currentWords += w;
  }

  if (currentBlocks.length > 0) {
    chunks.push(currentBlocks.join("\n\n"));
  }

  return chunks;
}

/**
 * Detects requested page count (e.g. "30 pages", "100 page thesis", "15-page paper"),
 * clamped strictly to 1..100 pages.
 */
export function detectRequestedPages(text: string): number | null {
  const patterns = [
    /\b(\d{1,3})\s*[-]?\s*(?:pages?|pgs?)\b/i,
    /\b(?:up\s*to|around|about|length|target)\s*(\d{1,3})\s*pages?\b/i,
  ];
  for (const pat of patterns) {
    const m = text.match(pat);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n >= 1) {
        return Math.min(MAX_DOCUMENT_PAGES, n);
      }
    }
  }
  return null;
}

/**
 * Counts human-readable prose words while ignoring embedded base64 data URIs.
 */
export function countReadableWords(markdown: string): number {
  const cleaned = (markdown || "")
    .replace(/!\[[^\]]*\]\(data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]+\)/g, " ")
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

/**
 * Builds a sequential multi-part drafting outline (each part ~1,600–2,200 words)
 * so papers & theses up to 100 pages stream cleanly part-by-part with zero Vercel/LLM timeout.
 */
export function buildManuscriptPartPlan(params: {
  targetPages: number;
  introWords: number;
  refCount: number;
  wantsDiagrams: boolean;
  hasUserData: boolean;
}): ManuscriptPartSpec[] {
  const pages = Math.min(MAX_DOCUMENT_PAGES, Math.max(4, Math.round(params.targetPages || 10)));
  const totalWords = pages * WORDS_PER_PAGE;
  const introWords = Math.max(900, Math.min(params.introWords || 1200, Math.round(totalWords * 0.32)));
  const refCount = Math.min(100, Math.max(5, params.refCount || 20));
  const dataGuidance = params.hasUserData
    ? "Use ONLY the exact experimental readings, tables, measurements, and observations provided in the user's attached research findings."
    : "Do NOT invent or fabricate fake experimental readings or lab measurements. Frame parametric/comparative evaluation strictly around verified published literature and insert explicit `[INSERT YOUR MEASURED VALUE]` placeholders inside tables where primary lab measurements belong.";

  // Standard Full Scientific Paper (4–12 pages -> 4 clean parts)
  if (pages <= 12) {
    const remainingWords = Math.max(2400, totalWords - introWords);
    const perBodyPart = Math.round(remainingWords / 3);
    return [
      {
        partIndex: 1,
        totalParts: 4,
        title: "Front Matter & 1. Introduction",
        targetWords: introWords + 350,
        instructions: [
          "Write ONLY Part 1 of 4:",
          "- `# Full Technical Paper Title`, Author / Affiliation / `**Keywords:**` line",
          "- `## Abstract` (1 cohesive high-density scientific paragraph)",
          "- `## Nomenclature` (`| Symbol | Definition | SI Unit |` table)",
          `- \`## 1. Introduction\` (ULTRA-STRONG primary depth focus, at least ${introWords} words): global/industrial motivation with quantitative context, conventional baseline shortcomings, critical chronological literature synthesis citing [1], [2], [3]... sequentially, three sharply argued explicit research gaps, and clearly enumerated research objectives (i)–(v).`,
          "STOP cleanly at the end of Section 1. Introduction (do NOT start Section 2 and do NOT output References yet).",
        ].join("\n"),
        includeReferences: false,
        includeDiagrams: false,
      },
      {
        partIndex: 2,
        totalParts: 4,
        title: "2. Materials & Methods and 3. Mathematical Modelling",
        targetWords: Math.max(1200, Math.min(2400, perBodyPart)),
        instructions: [
          "Write ONLY Part 2 of 4 (continue seamlessly without repeating Title or Abstract):",
          "- `## 2. Materials and Methods`: `2.1 System / Experimental Setup` (Table 1 & Table 2), `2.2 Operating Principle & Architecture`, `2.3 Baseline / Thermophysical Properties` (Table 3), `2.4 Instrumentation & Data Acquisition` (Table 4), `2.5 Experimental Procedure`, `2.6 Uncertainty / Error Analysis` with Kline–McClintock equation `(1)` and Table 5.",
          "- `## 3. Mathematical Modelling`: explicit assumptions + numbered subsections (`3.1`–`3.4`) with cleanly numbered display equations `$$...$$ (2)`, `(3)`, ... and exact SI units.",
          dataGuidance,
          "STOP cleanly at the end of Section 3 (do NOT output Section 4 or References yet).",
        ].join("\n"),
        includeReferences: false,
        includeDiagrams: params.wantsDiagrams,
      },
      {
        partIndex: 3,
        totalParts: 4,
        title: "4. Results and Discussion",
        targetWords: Math.max(1200, Math.min(2400, perBodyPart)),
        instructions: [
          "Write ONLY Part 3 of 4 (continue seamlessly without repeating earlier sections):",
          "- `## 4. Results and Discussion`: parametric subsections (`4.1`–`4.4`), quantitative tables, validation against published correlations, comparative benchmark table (`Present framework` vs. prior studies), and practical scale-up implications.",
          dataGuidance,
          "STOP cleanly at the end of Section 4 (do NOT output Conclusions or References yet).",
        ].join("\n"),
        includeReferences: false,
        includeDiagrams: params.wantsDiagrams,
      },
      {
        partIndex: 4,
        totalParts: 4,
        title: "5. Conclusions, Declarations & References",
        targetWords: Math.max(900, Math.min(1800, perBodyPart)),
        instructions: [
          "Write ONLY Part 4 of 4 (final part — continue seamlessly):",
          "- `## 5. Conclusions`: 3 major non-obvious conclusions + Principal Findings Summary Table, `### 5.1 Limitations` `(i)–(vi)`, and `### 5.2 Future Work` `(a)–(e)`.",
          "- `## Declarations`: Author contributions, Funding, Data availability, Conflict of interest, Ethical approval.",
          `- \`### References\`: Output **EXACTLY ${refCount} references** numbered continuously \`1.\` through \`${refCount}.\` in Springer format matching inline citations \`[1]\`–\`[${refCount}]\`.`,
        ].join("\n"),
        includeReferences: true,
        includeDiagrams: false,
      },
    ];
  }

  // Extended Paper / Thesis (13 to 100 pages): scaled up to 25 modular parts (~1,700–2,000 words/part)
  const totalParts = Math.min(25, Math.max(5, Math.ceil(pages / 4)));
  const wordsPerPart = Math.min(2100, Math.max(1400, Math.round(totalWords / totalParts)));
  const parts: ManuscriptPartSpec[] = [];

  for (let idx = 1; idx <= totalParts; idx++) {
    const progress = idx / totalParts;
    let title = "";
    let instructions = "";
    let includeReferences = false;
    let includeDiagrams = false;

    if (idx === 1) {
      title = "Front Matter & Chapter 1: Introduction";
      instructions = [
        `Write ONLY Part 1 of ${totalParts} of this ${pages}-page manuscript/thesis:`,
        "- `# Full Title`, Author / Affiliation / `**Keywords:**`",
        "- `## Abstract` & `## Nomenclature` (`| Symbol | Definition | SI Unit |` table)",
        `- \`## 1. Introduction\` (deep authoritative opening ~${Math.min(2000, introWords)} words): industrial/scientific background, baseline limitations, core literature gap, research objectives (i)–(v), and thesis/paper roadmap.`,
        "Stop cleanly at the end of Part 1.",
      ].join("\n");
    } else if (progress <= 0.35) {
      title = `Chapter 2: Extended Literature Review (Section ${idx - 1})`;
      instructions = [
        `Write ONLY Part ${idx} of ${totalParts} (continue seamlessly from the previous part — do NOT repeat Title or Abstract):`,
        `- Expand **Chapter 2: Comprehensive State-of-the-Art Literature Review** (part ${idx - 1}), analyzing thematic sub-domains, comparative synthesis tables across published studies citing \`[1]\`–\`[${refCount}]\`, quantitative trade-offs, and unresolved scientific gaps.`,
        "Stop cleanly at the end of this literature subsection.",
      ].join("\n");
    } else if (progress <= 0.55) {
      title = `Chapter 3: Materials, Methodology & Mathematical Modelling (Part ${idx})`;
      includeDiagrams = params.wantsDiagrams && idx === Math.ceil(totalParts * 0.45);
      instructions = [
        `Write ONLY Part ${idx} of ${totalParts} (continue seamlessly):`,
        "- Develop detailed **Materials, System Architecture, Experimental/Computational Methodology, Uncertainty Analysis, and Mathematical Formulation** (`$$...$$` numbered equations with SI units and specification tables).",
        dataGuidance,
        "Stop cleanly at the end of this methodology/modelling section.",
      ].join("\n");
    } else if (progress < 0.88) {
      title = `Chapter 4: Results, Comparative Analysis & Discussion (Part ${idx})`;
      includeDiagrams = params.wantsDiagrams && idx === Math.ceil(totalParts * 0.7);
      instructions = [
        `Write ONLY Part ${idx} of ${totalParts} (continue seamlessly):`,
        "- Present in-depth **Results, Parametric Sensitivity Analysis, Validation, Comparative Literature Tables, and Mechanistic Discussion**.",
        dataGuidance,
        "Stop cleanly at the end of this discussion subsection.",
      ].join("\n");
    } else if (idx < totalParts) {
      title = `Chapter 5: Extended Implications, Scale-Up & Robustness`;
      instructions = [
        `Write ONLY Part ${idx} of ${totalParts} (continue seamlessly):`,
        "- Present **Scale-Up Engineering, Techno-Economic / Practical Deployment Analysis, and Robustness / Boundary Evaluation**.",
        dataGuidance,
      ].join("\n");
    } else {
      title = `Chapter 6: Conclusions, Declarations & References`;
      includeReferences = true;
      instructions = [
        `Write ONLY Part ${totalParts} of ${totalParts} (final concluding part — continue seamlessly):`,
        "- `## Conclusions` (major non-obvious findings + Summary Table), `### Limitations` `(i)–(vi)`, `### Future Work` `(a)–(e)`.",
        "- `## Declarations`: Author contributions, Funding, Data availability, Conflict of interest, Ethical approval.",
        `- \`### References\`: Output **EXACTLY ${refCount} verified references** in strict serial order \`1.\` to \`${refCount}.\` in Springer style.`,
      ].join("\n");
    }

    parts.push({
      partIndex: idx,
      totalParts,
      title,
      targetWords: wordsPerPart,
      instructions,
      includeReferences,
      includeDiagrams,
    });
  }

  return parts;
}

function normalizeSectionKey(headingLine: string): string {
  const cleaned = headingLine
    .trim()
    .replace(/^#{1,4}\s*/, "")
    .replace(/^\*{1,2}|\*{1,2}$/g, "")
    .trim();

  // Map Roman numerals at start (I., II., III., IV., V., VI.) to canonical numbers
  const romanMap: Record<string, string> = {
    I: "1",
    II: "2",
    III: "3",
    IV: "4",
    V: "5",
    VI: "6",
  };
  const romanMatch = cleaned.match(/^(I|II|III|IV|V|VI)\.?\s+(.+)$/i);
  const normalized = romanMatch
    ? `${romanMap[romanMatch[1].toUpperCase()] || romanMatch[1]}. ${romanMatch[2]}`
    : cleaned;

  const lower = normalized.toLowerCase();
  if (/\babstract\b/.test(lower)) return "sec:abstract";
  if (/\bnomenclature\b|\babbreviations\b/.test(lower)) return "sec:nomenclature";
  if (/^(?:1\.?\s*)?introduction\b|\bchapter\s*1\b/.test(lower)) return "sec:1:introduction";
  if (/^(?:2\.?\s*)?(?:materials|methods|methodology)\b|\bmaterials\s+and\s+methods\b/.test(lower)) return "sec:2:methods";
  if (/^(?:3\.?\s*)?(?:mathematical|theoretical|modelling|modeling)\b/.test(lower)) return "sec:3:modelling";
  if (/^(?:4\.?\s*)?(?:results|discussion)\b/.test(lower)) return "sec:4:results";
  if (/^(?:5\.?\s*)?conclusions?\b/.test(lower)) return "sec:5:conclusions";
  if (/\bdeclarations?\b/.test(lower)) return "sec:declarations";
  if (/\breferences?\b|\bbibliography\b/.test(lower)) return "sec:references";

  const numMatch = lower.match(/^(\d+)\.\s+([a-z]+)/);
  if (numMatch) return `sec:${numMatch[1]}:${numMatch[2]}`;
  return `sec:${lower.replace(/[^a-z0-9]+/g, "_").slice(0, 40)}`;
}

const MAJOR_HEADING_LINE_RE =
  /^(?:#{1,3}\s+\S|\*\*\s*(?:Abstract|Nomenclature|(?:\d+|I|II|III|IV|V|VI)\.?\s+[A-Z]).*\*\*|(?:I|II|III|IV|V|VI)\.\s+[A-Z][A-Z\s]{2,}|[1-6]\.\s+[A-Z][A-Z\s]{2,})/;

/**
 * Removes duplicate reference lines (e.g. when an LLM loops the same citation repeatedly).
 */
export function deduplicateReferenceLines(markdown: string): string {
  const lines = markdown.split("\n");
  const seenRefs = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    const m = line.trim().match(/^(?:\[\d+\]|\d+\.)\s+(.{20,})$/);
    if (m) {
      const fingerprint = m[1].toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if (seenRefs.has(fingerprint)) continue;
      seenRefs.add(fingerprint);
    }
    out.push(line);
  }
  return out.join("\n");
}

/**
 * Strips any repeated Paper Title, Author Names, Affiliations, Keywords, Abstract,
 * Nomenclature, Section 1 / I. Introduction, or ANY section already drafted in earlier parts.
 */
export function stripDuplicateContinuationPreamble(
  partMarkdown: string,
  isStreamingChunk = false,
  existingMarkdown = "",
  expectedPartIndex = 2
): string {
  const trimmed = partMarkdown.replace(/^\s+/, "");
  if (!trimmed) return "";

  // Collect canonical keys of all major sections already present in previous parts
  const existingKeys = new Set<string>();
  if (expectedPartIndex > 1) {
    existingKeys.add("sec:abstract");
    existingKeys.add("sec:nomenclature");
    existingKeys.add("sec:1:introduction");
  }
  if (existingMarkdown) {
    for (const ln of existingMarkdown.split("\n")) {
      if (MAJOR_HEADING_LINE_RE.test(ln.trim())) {
        existingKeys.add(normalizeSectionKey(ln));
      }
    }
  }

  // Split incoming part into sections by major headings
  const lines = trimmed.split("\n");
  const sections: { heading: string; key: string | null; lines: string[] }[] = [];
  let current: { heading: string; key: string | null; lines: string[] } = {
    heading: "",
    key: null,
    lines: [],
  };

  for (const line of lines) {
    const t = line.trim();
    if (MAJOR_HEADING_LINE_RE.test(t)) {
      if (current.lines.length > 0 || current.heading) {
        sections.push(current);
      }
      current = { heading: t, key: normalizeSectionKey(t), lines: [line] };
    } else {
      current.lines.push(line);
    }
  }
  if (current.lines.length > 0 || current.heading) {
    sections.push(current);
  }

  // Filter out repeated preamble (before first valid new section) and any section whose key already exists
  const kept: string[] = [];
  let foundValidNewSection = false;
  const seenInThisPart = new Set<string>();

  for (const sec of sections) {
    const bodyText = sec.lines.join("\n").trim();
    if (!bodyText) continue;

    if (!sec.key) {
      // Unheaded leading text before any heading
      const looksLikeFrontMatter =
        /^#{1,3}\s+/m.test(bodyText) ||
        /\b(University|Institute|Keywords|Abstract|Nomenclature|Introduction)\b/i.test(bodyText) ||
        /^---+$/m.test(bodyText);
      if (looksLikeFrontMatter) continue;
      if (isStreamingChunk && !foundValidNewSection && bodyText.length < 420 && (/^(?:#|\*\*|---)/.test(bodyText) || !bodyText.includes("\n"))) {
        continue;
      }
      kept.push(bodyText);
      continue;
    }

    if (existingKeys.has(sec.key) || seenInThisPart.has(sec.key)) {
      // Drop duplicate section (e.g., repeated Abstract, Nomenclature, 1. Introduction, I. INTRODUCTION, or prior section)
      continue;
    }

    // Also drop bare H1 paper title repeated at start of continuation part
    if (!foundValidNewSection && /^#\s+/.test(sec.heading) && !/^#\s+[2-9]\./.test(sec.heading)) {
      continue;
    }

    foundValidNewSection = true;
    seenInThisPart.add(sec.key);
    kept.push(bodyText);
  }

  const joined = kept.join("\n\n").replace(/^\s+/, "");
  return isStreamingChunk ? joined : deduplicateReferenceLines(joined);
}
