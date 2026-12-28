"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  FileSearch,
  Info,
  Quote,
  ShieldCheck,
  X,
} from "lucide-react";
import type { OriginalityReport, SourceMatch } from "@/lib/originality/types";

interface ChetakOriginalityReportProps {
  report: OriginalityReport;
  documentText: string;
  onClose?: () => void;
}

function toneClass(pct: number): string {
  if (pct >= 25) return "border-rose-500/40 bg-rose-500/12 text-rose-200";
  if (pct >= 10) return "border-amber-500/40 bg-amber-500/12 text-amber-200";
  return "border-emerald-500/40 bg-emerald-500/12 text-emerald-200";
}

function highlightClass(matchType: SourceMatch["matchType"]): string {
  if (matchType === "exact") {
    return "bg-rose-500/25 border-b-2 border-rose-400 text-rose-100 hover:bg-rose-500/35";
  }
  if (matchType === "fuzzy") {
    return "bg-amber-500/25 border-b-2 border-amber-400 text-amber-100 hover:bg-amber-500/35";
  }
  return "bg-sky-500/20 border-b-2 border-sky-400 text-sky-100 hover:bg-sky-500/30";
}

function attributionBadge(status: SourceMatch["attributionStatus"]): {
  label: string;
  cls: string;
} {
  if (status === "attributed") {
    return {
      label: "Attributed",
      cls: "bg-emerald-500/20 border-emerald-500/40 text-emerald-200",
    };
  }
  if (status === "missing") {
    return {
      label: "Missing Citation",
      cls: "bg-rose-500/20 border-rose-500/40 text-rose-200",
    };
  }
  return {
    label: "Review Needed",
    cls: "bg-amber-500/20 border-amber-500/40 text-amber-200",
  };
}

export default function ChetakOriginalityReport({
  report,
  documentText,
  onClose,
}: ChetakOriginalityReportProps) {
  const [selectedMatchIdx, setSelectedMatchIdx] = useState<number | null>(
    report.matches.length > 0 ? 0 : null
  );
  const [activeTab, setActiveTab] = useState<"highlights" | "sources" | "citations" | "integrity">(
    "highlights"
  );

  const selectedMatch =
    selectedMatchIdx !== null ? report.matches[selectedMatchIdx] ?? null : null;

  const segments = useMemo(() => {
    const out: Array<{ text: string; matchIndex: number | null; match?: SourceMatch }> = [];
    const sorted = report.matches
      .map((m, idx) => ({ m, idx }))
      .filter(({ m }) => m.endOffset > m.startOffset && m.startOffset >= 0 && m.endOffset <= documentText.length)
      .sort((a, b) => a.m.startOffset - b.m.startOffset);

    let cursor = 0;
    for (const { m, idx } of sorted) {
      if (m.startOffset < cursor) continue;
      if (m.startOffset > cursor) {
        out.push({ text: documentText.slice(cursor, m.startOffset), matchIndex: null });
      }
      out.push({ text: documentText.slice(m.startOffset, m.endOffset), matchIndex: idx, match: m });
      cursor = m.endOffset;
    }
    if (cursor < documentText.length) {
      out.push({ text: documentText.slice(cursor), matchIndex: null });
    }
    return out;
  }, [report.matches, documentText]);

  const { scores, exclusions, citationAnalysis, factualIntegrity } = report;

  return (
    <div className="shrink-0 border-b border-sky-500/35 bg-[#0a1222] text-slate-100 text-xs max-h-[58vh] flex flex-col">
      {/* Header */}
      <div className="px-3 sm:px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <FileSearch className="w-4 h-4 text-sky-400 shrink-0" />
          <div className="min-w-0">
            <div className="font-semibold text-white truncate">
              Chetak 1.2 Originality Report
              <span className="ml-2 text-[10px] font-mono text-slate-400">{report.reportId}</span>
            </div>
            <div className="text-[10px] text-slate-400 flex flex-wrap items-center gap-2">
              <span>Layers: {report.layersExecuted.join(", ")}</span>
              <span>•</span>
              <span>
                Semantic:{" "}
                {report.semanticMode === "dense_embedding"
                  ? "Dense Embeddings"
                  : report.semanticMode === "lexical_semantic_fallback"
                  ? "Concept Vector Fallback"
                  : "Disabled"}
              </span>
              <span>•</span>
              <span>{report.sources.length} matched source(s)</span>
            </div>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition"
            title="Close Originality Report"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Non-additive Score Cards */}
      <div className="px-3 sm:px-4 py-2 grid grid-cols-2 sm:grid-cols-6 gap-1.5 border-b border-slate-800/80">
        <div className={`rounded-lg border px-2 py-1.5 ${toneClass(scores.overallSimilarityPct)}`}>
          <div className="text-[9px] uppercase tracking-wider opacity-80">Overall</div>
          <div className="text-sm font-bold font-mono">{scores.overallSimilarityPct}%</div>
        </div>
        <div className={`rounded-lg border px-2 py-1.5 ${toneClass(scores.exactMatchPct)}`}>
          <div className="text-[9px] uppercase tracking-wider opacity-80">Exact</div>
          <div className="text-sm font-bold font-mono">{scores.exactMatchPct}%</div>
        </div>
        <div className={`rounded-lg border px-2 py-1.5 ${toneClass(scores.fuzzyMatchPct)}`}>
          <div className="text-[9px] uppercase tracking-wider opacity-80">Fuzzy</div>
          <div className="text-sm font-bold font-mono">{scores.fuzzyMatchPct}%</div>
        </div>
        <div className="rounded-lg border border-sky-500/35 bg-sky-500/10 text-sky-200 px-2 py-1.5">
          <div className="text-[9px] uppercase tracking-wider opacity-80">Semantic</div>
          <div className="text-sm font-bold font-mono">{scores.semanticSimilarityPct}%</div>
        </div>
        <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-emerald-200 px-2 py-1.5">
          <div className="text-[9px] uppercase tracking-wider opacity-80">Citations</div>
          <div className="text-sm font-bold font-mono">{scores.citationCoveragePct}%</div>
        </div>
        <div className="rounded-lg border border-cyan-500/35 bg-cyan-500/10 text-cyan-200 px-2 py-1.5">
          <div className="text-[9px] uppercase tracking-wider opacity-80">Attribution</div>
          <div className="text-sm font-bold font-mono">{scores.sourceAttributionCoveragePct}%</div>
        </div>
      </div>

      {/* Transparency Disclaimer & Warnings */}
      <div className="px-3 sm:px-4 py-1.5 bg-slate-950/60 border-b border-slate-800/80 text-[10px] text-slate-400 flex items-start gap-2">
        <Info className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1 space-y-0.5 break-words leading-snug">
          <div>{scores.disclaimer}</div>
          {(exclusions.bibliographyExcludedChars > 0 || exclusions.quotesExcludedChars > 0) && (
            <div className="text-slate-300">
              Exclusions: {exclusions.bibliographyExcludedChars.toLocaleString()} bibliography chars,{" "}
              {exclusions.quotesExcludedChars.toLocaleString()} quoted chars.
            </div>
          )}
        </div>
      </div>

      {report.warnings.length > 0 && (
        <div className="px-3 sm:px-4 py-1 bg-amber-500/10 border-b border-amber-500/30 text-[10px] text-amber-200 space-y-0.5">
          {report.warnings.map((w, i) => (
            <div key={i}>• {w}</div>
          ))}
        </div>
      )}

      {/* Tabs */}
      <div className="px-3 sm:px-4 py-1.5 border-b border-slate-800 flex items-center gap-1.5 bg-[#0d1629]">
        {(
          [
            ["highlights", `Highlights (${report.matches.length})`],
            ["sources", `Sources (${report.sources.length})`],
            ["citations", `Citations (${citationAnalysis.issues.length})`],
            ["integrity", "Integrity & Audit"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition ${
              activeTab === id
                ? "bg-sky-500/20 border border-sky-500/45 text-sky-200"
                : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/70 border border-transparent"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
        {activeTab === "highlights" && (
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-3">
            <div className="lg:col-span-3 rounded-xl bg-slate-950/80 border border-slate-800 p-3 leading-relaxed text-[12px] whitespace-pre-wrap max-h-64 overflow-y-auto">
              {segments.length === 0 ? (
                <span className="text-slate-400">No text to display.</span>
              ) : (
                segments.map((seg, idx) =>
                  seg.matchIndex !== null && seg.match ? (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setSelectedMatchIdx(seg.matchIndex)}
                      className={`inline text-left rounded px-0.5 transition cursor-pointer ${highlightClass(
                        seg.match.matchType
                      )} ${selectedMatchIdx === seg.matchIndex ? "ring-1 ring-white/70" : ""}`}
                      title={`${seg.match.matchType.toUpperCase()} (${Math.round(
                        seg.match.similarityScore * 100
                      )}%) — ${seg.match.sourceTitle}`}
                    >
                      {seg.text}
                    </button>
                  ) : (
                    <span key={idx}>{seg.text}</span>
                  )
                )
              )}
            </div>

            <div className="lg:col-span-2 rounded-xl bg-[#0d1629] border border-slate-800 p-3 space-y-2 max-h-64 overflow-y-auto">
              {selectedMatch ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-semibold text-white leading-snug">
                      {selectedMatch.sourceTitle}
                    </div>
                    <span
                      className={`shrink-0 px-1.5 py-0.5 rounded border text-[9px] font-semibold ${
                        attributionBadge(selectedMatch.attributionStatus).cls
                      }`}
                    >
                      {attributionBadge(selectedMatch.attributionStatus).label}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400 font-mono">
                    <span className="uppercase">{selectedMatch.matchType}</span>
                    <span>•</span>
                    <span>{Math.round(selectedMatch.similarityScore * 100)}%</span>
                    <span>•</span>
                    <span>
                      chars {selectedMatch.startOffset}-{selectedMatch.endOffset}
                    </span>
                  </div>
                  {selectedMatch.sourceUrl && (
                    <a
                      href={selectedMatch.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[10px] text-sky-300 hover:underline"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Open Source</span>
                    </a>
                  )}
                  <div className="space-y-1">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">
                      Your Passage
                    </div>
                    <div className="rounded bg-slate-950/70 border border-slate-800 p-2 text-[11px] text-slate-200">
                      {selectedMatch.originalText}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">
                      Matched Source Text
                    </div>
                    <div className="rounded bg-slate-950/70 border border-amber-500/25 p-2 text-[11px] text-amber-100">
                      {selectedMatch.matchedText}
                    </div>
                  </div>
                  {selectedMatch.explanation && (
                    <div className="text-[10px] text-slate-400 leading-snug">
                      {selectedMatch.explanation}
                    </div>
                  )}
                </>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-1.5 py-6">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                  <span>No overlapping matches detected against the checked sources.</span>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === "sources" && (
          <div className="space-y-2">
            {report.sources.length === 0 ? (
              <div className="text-slate-400 py-3">
                No external or internal sources matched this document.
              </div>
            ) : (
              report.sources.map((src) => (
                <div
                  key={src.sourceId}
                  className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="font-semibold text-white flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span className="truncate">{src.sourceTitle}</span>
                    </div>
                    <div className="text-[10px] text-slate-400 flex flex-wrap items-center gap-2">
                      {src.sourceAuthor && <span>{src.sourceAuthor}</span>}
                      {src.year && <span>({src.year})</span>}
                      {src.doi && <span className="font-mono">DOI: {src.doi}</span>}
                      <span className="font-mono uppercase">{src.sourceType}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right font-mono text-[10px] text-slate-300">
                      <div>
                        {src.matchCount} match(es) • peak {Math.round(src.maxSimilarity * 100)}%
                      </div>
                      <div className="text-slate-500">
                        E:{src.exactCount} F:{src.fuzzyCount} S:{src.semanticCount}
                      </div>
                    </div>
                    {src.sourceUrl && (
                      <a
                        href={src.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 rounded bg-sky-500/15 border border-sky-500/35 text-sky-200 hover:bg-sky-500/25"
                        title="Open source URL"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === "citations" && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
              <span>Citations found: <strong>{citationAnalysis.citationsFound.length}</strong></span>
              <span>•</span>
              <span>References detected: <strong>{citationAnalysis.referencesDetected}</strong></span>
              <span>•</span>
              <span>Style: <strong className="uppercase">{citationAnalysis.dominantStyle}</strong></span>
              <span>•</span>
              <span>Missing citations: <strong>{citationAnalysis.missingCitationCount}</strong></span>
              <span>•</span>
              <span>Unattributed quotes: <strong>{citationAnalysis.unattributedQuoteCount}</strong></span>
            </div>
            {citationAnalysis.issues.length === 0 ? (
              <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-2.5 text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>No citation or attribution issues detected.</span>
              </div>
            ) : (
              citationAnalysis.issues.map((iss, idx) => (
                <div
                  key={idx}
                  className={`rounded-lg border p-2 flex items-start gap-2 ${
                    iss.severity === "high"
                      ? "bg-rose-500/10 border-rose-500/35 text-rose-200"
                      : iss.severity === "medium"
                      ? "bg-amber-500/10 border-amber-500/35 text-amber-200"
                      : "bg-slate-900/70 border-slate-700 text-slate-300"
                  }`}
                >
                  {iss.type === "unattributed_quote" ? (
                    <Quote className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-medium leading-snug">{iss.message}</div>
                    {iss.excerpt && (
                      <div className="text-[10px] opacity-80 truncate">&ldquo;{iss.excerpt}&rdquo;</div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === "integrity" && (
          <div className="space-y-2">
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div>
                <div className="text-slate-500 text-[10px]">Document Words</div>
                <div className="font-mono font-semibold">{report.documentWordCount.toLocaleString()}</div>
              </div>
              <div>
                <div className="text-slate-500 text-[10px]">Eligible Chars</div>
                <div className="font-mono font-semibold">{exclusions.eligibleChars.toLocaleString()}</div>
              </div>
              <div>
                <div className="text-slate-500 text-[10px]">Bib Excluded</div>
                <div className="font-mono font-semibold">{exclusions.bibliographyExcludedChars.toLocaleString()}</div>
              </div>
              <div>
                <div className="text-slate-500 text-[10px]">Quotes Excluded</div>
                <div className="font-mono font-semibold">{exclusions.quotesExcludedChars.toLocaleString()}</div>
              </div>
            </div>

            {factualIntegrity ? (
              <div
                className={`rounded-lg border p-2.5 space-y-1.5 ${
                  factualIntegrity.preserved
                    ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-200"
                    : "bg-rose-500/10 border-rose-500/35 text-rose-200"
                }`}
              >
                <div className="font-semibold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    Factual Integrity:{" "}
                    {factualIntegrity.preserved
                      ? "All checked values, units, formulas & citations preserved"
                      : "Human review required — discrepancies detected"}
                  </span>
                </div>
                <div className="text-[10px] font-mono">
                  Numbers preserved: {factualIntegrity.numbersPreservedPct}%
                </div>
                {factualIntegrity.issues.map((iss, i) => (
                  <div key={i} className="text-[11px]">
                    • [{iss.severity.toUpperCase()}] {iss.message}
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-lg bg-slate-900/70 border border-slate-800 p-2.5 text-slate-300 text-[11px]">
                Standalone check mode: no rewrite comparison performed. Structural tables, equations, and figures remain locked and untouched during edits.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
