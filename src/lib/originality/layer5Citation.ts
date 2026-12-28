// Chetak 1.2 — Layer 5: Citation & Attribution Analysis Engine
// Unicode-aware parser for numeric, parenthetical author-year (single, et al., multi-source),
// and narrative citations. Detects missing citations, unattributed quotes, incomplete/unused
// references, and style inconsistencies. Never invents citations or sources.

import type {
  AttributionStatus,
  CitationAnalysisReport,
  CitationIssue,
  CitationItem,
  SourceMatch,
  TextSpan,
} from "./types";

function expandNumericList(inner: string): number[] {
  const nums: number[] = [];
  for (const part of inner.split(",")) {
    const t = part.trim();
    const range = t.match(/^(\d+)\s*[-–]\s*(\d+)$/);
    if (range) {
      const a = parseInt(range[1], 10);
      const b = parseInt(range[2], 10);
      if (a <= b && b - a <= 50) {
        for (let n = a; n <= b; n++) nums.push(n);
      }
    } else if (/^\d+$/.test(t)) {
      nums.push(parseInt(t, 10));
    }
  }
  return Array.from(new Set(nums));
}

// Handles Unicode surnames (e.g., Müller, García, Van der Waals, O'Brien), et al., &/and, multi-source `;`
const SINGLE_AUTHOR_YEAR =
  "(?:(?:van|von|de|del|la|le|da)\\s+)?\\p{Lu}[\\p{L}\\-'’]+(?:\\s+(?:et\\s+al\\.?|(?:&|and)\\s+(?:(?:van|von|de|del|la|le|da)\\s+)?\\p{Lu}[\\p{L}\\-'’]+))?\\s*,?\\s*\\d{4}[a-z]?";

const PAREN_CITATION_RE = new RegExp(
  `\\((?:e\\.g\\.,?\\s*|cf\\.,?\\s*|see\\s+)?(${SINGLE_AUTHOR_YEAR}(?:\\s*;\\s*${SINGLE_AUTHOR_YEAR})*)\\)`,
  "gu"
);

const NARRATIVE_CITATION_RE = new RegExp(
  `\\b((?:(?:van|von|de|del|la|le|da)\\s+)?\\p{Lu}[\\p{L}\\-'’]+(?:\\s+(?:et\\s+al\\.?|(?:&|and)\\s+\\p{Lu}[\\p{L}\\-'’]+))?)\\s*\\((\\d{4}[a-z]?)\\)`,
  "gu"
);

const NUMERIC_CITATION_RE = /\[(\d+(?:\s*[-–,]\s*\d+)*)\]/g;

const BIB_HEADING_RE =
  /^\s*(?:#{1,6}\s+|\*{1,2})?(?:(?:\d+(?:\.\d+)*|[IVX]+)\.?\s+)?(?:references|bibliography|works\s+cited|literature\s+cited)\s*(?:\*{1,2})?\s*$/i;

/**
 * Extracts all numeric, parenthetical author-year (including multi-source and `et al.`),
 * and narrative citations with exact character offsets.
 */
export function extractAllCitations(text: string): CitationItem[] {
  if (!text) return [];
  const items: CitationItem[] = [];
  const covered: Array<{ start: number; end: number }> = [];

  const isCovered = (s: number, e: number) =>
    covered.some((c) => s < c.end && e > c.start);

  // Strip protected inline tokens in-place (preserving exact string length/offsets!)
  const masked = text.replace(/⟦[TX]\d+⟧/g, (m) => " ".repeat(m.length));

  // 1. Numeric bracketed citations [1], [2-5], [1, 3, 7]
  NUMERIC_CITATION_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NUMERIC_CITATION_RE.exec(masked)) !== null) {
    const raw = m[0];
    const start = m.index;
    const end = start + raw.length;
    // Skip markdown image/link brackets like [Figure 1] or [label](url)
    if (masked[end] === "(") continue;
    const nums = expandNumericList(m[1]);
    if (nums.length === 0) continue;
    covered.push({ start, end });
    items.push({
      raw,
      kind: "numeric",
      startOffset: start,
      endOffset: end,
      normalizedKey: `num:${nums.join(",")}`,
      numbers: nums,
    });
  }

  // 2. Parenthetical author-year citations (Smith et al., 2024; Jones, 2021)
  PAREN_CITATION_RE.lastIndex = 0;
  while ((m = PAREN_CITATION_RE.exec(masked)) !== null) {
    const raw = m[0];
    const start = m.index;
    const end = start + raw.length;
    if (isCovered(start, end)) continue;
    const inner = m[1];
    const parts = inner.split(";").map((p) => p.trim()).filter(Boolean);
    for (const p of parts) {
      const ym = p.match(/(\d{4}[a-z]?)\s*$/);
      const year = ym ? ym[1] : "";
      const author = p.replace(/,?\s*\d{4}[a-z]?\s*$/, "").trim();
      if (!author || !year) continue;
      // Avoid matching non-citations like "(Figure 1, 2024)" or "(May 2024)"
      if (/^(?:figure|fig|table|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|section|chapter|appendix)\b/i.test(author)) {
        continue;
      }
      covered.push({ start, end });
      items.push({
        raw: parts.length === 1 ? raw : `(${p})`,
        kind: "author_year",
        startOffset: start,
        endOffset: end,
        normalizedKey: `ay:${author.toLowerCase().replace(/\s+/g, " ")}:${year}`,
        author,
        year,
      });
    }
  }

  // 3. Narrative citations: Müller (2022), Smith et al. (2024), Smith and Jones (2023)
  NARRATIVE_CITATION_RE.lastIndex = 0;
  while ((m = NARRATIVE_CITATION_RE.exec(masked)) !== null) {
    const raw = m[0];
    const start = m.index;
    const end = start + raw.length;
    if (isCovered(start, end)) continue;
    const author = m[1].trim();
    const year = m[2].trim();
    if (/^(?:figure|fig|table|section|chapter|appendix|in|on|at|by|for|from|with|as|the|this|that|may|june|july|august|january|february|march|april|september|october|november|december)\b/i.test(author)) {
      continue;
    }
    covered.push({ start, end });
    items.push({
      raw,
      kind: "narrative",
      startOffset: start,
      endOffset: end,
      normalizedKey: `ay:${author.toLowerCase().replace(/\s+/g, " ")}:${year}`,
      author,
      year,
    });
  }

  return items.sort((a, b) => a.startOffset - b.startOffset);
}

/**
 * Extracts raw citation strings (backwards-compatible helper for auditRewrittenBlock).
 */
export function extractCitationStrings(text: string): string[] {
  return Array.from(new Set(extractAllCitations(text).map((c) => c.raw.trim())));
}

function extractReferencesSection(text: string): {
  entries: string[];
  numericIds: Set<number>;
  rawText: string;
} {
  const lines = text.split("\n");
  let inBib = false;
  const rawLines: string[] = [];
  for (const line of lines) {
    if (!inBib && BIB_HEADING_RE.test(line)) {
      inBib = true;
      continue;
    }
    if (inBib) {
      if (/^\s*#{1,6}\s+(?:appendix|acknowledg|supplementary|funding)/i.test(line)) break;
      if (line.trim()) rawLines.push(line.trim());
    }
  }
  const numericIds = new Set<number>();
  for (const line of rawLines) {
    const nm = line.match(/^(?:\[(\d+)\]|(\d+)\.)\s+/);
    if (nm) numericIds.add(parseInt(nm[1] || nm[2], 10));
  }
  return { entries: rawLines, numericIds, rawText: rawLines.join("\n") };
}

/**
 * Checks whether a document span has a citation nearby (within the same sentence or +/- 90 chars)
 * and classifies attribution status conservatively without fabricating anything.
 */
export function classifyAttributionStatus(
  match: SourceMatch,
  citations: CitationItem[],
  documentText: string
): AttributionStatus {
  if (match.sourceId === "internal:self") {
    return "uncertain";
  }

  const windowStart = Math.max(0, match.startOffset - 40);
  const windowEnd = Math.min(documentText.length, match.endOffset + 120);
  const nearby = citations.filter(
    (c) => c.endOffset >= windowStart && c.startOffset <= windowEnd
  );

  if (nearby.length === 0) {
    return match.matchType === "semantic" ? "uncertain" : "missing";
  }

  // If source metadata has author/year, verify alignment where possible
  if (match.sourceAuthor) {
    const lastToken = match.sourceAuthor
      .toLowerCase()
      .split(/[\s,;]+/)
      .find((t) => t.length >= 3);
    if (lastToken) {
      const aligned = nearby.some(
        (c) => c.author && c.author.toLowerCase().includes(lastToken)
      );
      if (aligned) return "attributed";
    }
  }

  // Any explicit citation in the same sentence/trailing clause marks as attributed
  const sentenceAligned = nearby.some(
    (c) => c.startOffset >= match.startOffset - 10 && c.endOffset <= match.endOffset + 60
  );
  if (sentenceAligned) return "attributed";
  return "uncertain";
}

export function analyzeCitations(
  documentText: string,
  matches: SourceMatch[],
  excludedSpans: TextSpan[] = []
): CitationAnalysisReport {
  const bibSpan = excludedSpans.find((s) => s.reason === "bibliography");
  const bodyEnd = bibSpan ? bibSpan.start : documentText.length;
  const bodyText = documentText.slice(0, bodyEnd);

  const citations = extractAllCitations(bodyText);
  const refs = extractReferencesSection(documentText);
  const issues: CitationIssue[] = [];

  const numericCount = citations.filter((c) => c.kind === "numeric").length;
  const authorYearCount = citations.filter((c) => c.kind !== "numeric").length;
  const dominantStyle: CitationAnalysisReport["dominantStyle"] =
    numericCount === 0 && authorYearCount === 0
      ? "none"
      : numericCount > 0 && authorYearCount > 0
      ? "mixed"
      : numericCount > 0
      ? "numeric"
      : "author_year";

  let styleInconsistencyCount = 0;
  if (dominantStyle === "mixed") {
    styleInconsistencyCount += 1;
    issues.push({
      type: "style_inconsistency",
      severity: "low",
      message: `Mixed citation styles detected (${numericCount} numeric, ${authorYearCount} author-year). Standardize to one journal style.`,
    });
  }

  // Detect incomplete references (numeric citations missing from bibliography)
  let incompleteReferenceCount = 0;
  if (refs.entries.length > 0 && numericCount > 0) {
    const citedNums = new Set<number>();
    for (const c of citations) {
      for (const n of c.numbers || []) citedNums.add(n);
    }
    for (const n of citedNums) {
      if (!refs.numericIds.has(n)) {
        incompleteReferenceCount += 1;
        issues.push({
          type: "incomplete_reference",
          severity: "medium",
          message: `In-text citation [${n}] has no matching entry in the References section.`,
        });
      }
    }
    for (const refId of refs.numericIds) {
      if (!citedNums.has(refId)) {
        issues.push({
          type: "unused_reference",
          severity: "low",
          message: `Reference [${refId}] appears in the References section but is not cited in the text.`,
        });
      }
    }
  } else if (refs.entries.length > 0 && authorYearCount > 0) {
    const bibLower = refs.rawText.toLowerCase();
    for (const c of citations) {
      if (!c.author || !c.year) continue;
      const surname = c.author.split(/\s+/)[0].toLowerCase().replace(/[^a-z\p{L}]/gu, "");
      if (surname.length >= 3 && (!bibLower.includes(surname) || !bibLower.includes(c.year.slice(0, 4)))) {
        incompleteReferenceCount += 1;
        issues.push({
          type: "incomplete_reference",
          severity: "medium",
          message: `Citation ${c.raw} could not be matched cleanly in the References section.`,
          startOffset: c.startOffset,
          endOffset: c.endOffset,
          excerpt: c.raw,
        });
      }
    }
  } else if (citations.length > 0 && refs.entries.length === 0) {
    incompleteReferenceCount += 1;
    issues.push({
      type: "incomplete_reference",
      severity: "low",
      message: `${citations.length} in-text citation(s) found, but no References/Bibliography section was detected.`,
    });
  }

  // Detect unattributed direct quotations (>= 6 words)
  let unattributedQuoteCount = 0;
  const quoteRe = /(?:"([^"\n]{20,1200})"|\u201C([^\u201D\n]{20,1200})\u201D)/g;
  let qm: RegExpExecArray | null;
  while ((qm = quoteRe.exec(bodyText)) !== null) {
    const inner = qm[1] || qm[2] || "";
    if (inner.trim().split(/\s+/).length < 6) continue;
    const qStart = qm.index;
    const qEnd = qm.index + qm[0].length;
    const hasCite = citations.some(
      (c) => c.endOffset >= Math.max(0, qStart - 60) && c.startOffset <= qEnd + 60
    );
    if (!hasCite) {
      unattributedQuoteCount += 1;
      issues.push({
        type: "unattributed_quote",
        severity: "high",
        message: "Direct quotation has no nearby citation or attribution.",
        startOffset: qStart,
        endOffset: qEnd,
        excerpt: qm[0].slice(0, 140),
      });
    }
  }

  // Classify every source match and count missing/repeated unattributed spans
  const sourceUnattributedHits = new Map<string, number>();
  let missingCitationCount = 0;
  let attributedMatchCount = 0;

  for (const m of matches) {
    const status = classifyAttributionStatus(m, citations, bodyText);
    m.attributionStatus = status;
    if (status === "attributed") {
      attributedMatchCount += 1;
    } else if (status === "missing") {
      missingCitationCount += 1;
      sourceUnattributedHits.set(m.sourceId, (sourceUnattributedHits.get(m.sourceId) ?? 0) + 1);
      issues.push({
        type: "missing_citation",
        severity: m.matchType === "exact" ? "high" : "medium",
        message: `Unattributed ${m.matchType} match (${Math.round(m.similarityScore * 100)}%) from "${m.sourceTitle}".`,
        startOffset: m.startOffset,
        endOffset: m.endOffset,
        excerpt: m.originalText.slice(0, 140),
      });
    }
  }

  for (const [srcId, count] of sourceUnattributedHits.entries()) {
    if (count >= 2 && srcId !== "internal:self") {
      issues.push({
        type: "repeated_unattributed",
        severity: "high",
        message: `Source "${srcId}" has ${count} separate unattributed matching passages.`,
      });
    }
  }

  const externalMatches = matches.filter((m) => m.sourceId !== "internal:self");
  const sourceAttributionCoveragePct =
    externalMatches.length === 0
      ? 100
      : Math.round((attributedMatchCount / externalMatches.length) * 1000) / 10;

  const citationCoveragePct =
    citations.length === 0
      ? externalMatches.length === 0
        ? 100
        : 0
      : refs.entries.length === 0
      ? Math.round((sourceAttributionCoveragePct / 100) * 1000) / 10
      : Math.max(
          0,
          Math.round(
            ((citations.length - Math.min(citations.length, incompleteReferenceCount)) /
              citations.length) *
              1000
          ) / 10
        );

  return {
    citationsFound: citations,
    referencesDetected: refs.entries.length,
    dominantStyle,
    missingCitationCount,
    unattributedQuoteCount,
    incompleteReferenceCount,
    styleInconsistencyCount,
    issues,
    citationCoveragePct,
    sourceAttributionCoveragePct,
  };
}
