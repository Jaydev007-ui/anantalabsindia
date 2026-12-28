"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  X,
  Eye,
  Edit3,
  Copy,
  Check,
  FileText,
  Printer,
  FileCode2,
  Wand2,
  Loader2,
  BookOpen,
  Upload,
  Square,
  ShieldCheck,
  Lock,
  RotateCcw,
  AlertCircle,
  Plus,
  Trash2,
  ScanSearch,
  FileCheck2,
} from "lucide-react";
import ChetakMarkdown from "./ChetakMarkdown";
import { countReadableWords, WORDS_PER_PAGE } from "@/lib/chetakChunker";
import {
  PlagiarismAuditReport,
  SentenceMatch,
  countMarkdownTablesClient,
  parseDocumentBlocks,
} from "@/lib/chetakPlagiarismEngine";
import { ChetakVerificationReport } from "@/lib/chetakAiReport";
import type { OriginalityReport } from "@/lib/originality/types";
import ChetakOriginalityReport from "./ChetakOriginalityReport";

type ExportFmt = "docx" | "pdf" | "tex" | "md";

export interface CanvasSourceDocMeta {
  fileName: string;
  kind: "docx" | "pdf" | "other";
  tableCount: number;
  imageCount: number;
  docxLosslessReady: boolean;
}

interface ChetakCanvasPanelProps {
  open: boolean;
  title: string;
  content: string;
  isStreaming: boolean;
  isHumanizing: boolean;
  isRemovingPlagiarism?: boolean;
  isCheckingAiPlagiarism?: boolean;
  isUploadingToCanvas?: boolean;
  canUseChetak12?: boolean;
  sourceDocMeta?: CanvasSourceDocMeta | null;
  plagiarismReport?: PlagiarismAuditReport | null;
  verificationReport?: ChetakVerificationReport | null;
  originalityReport?: OriginalityReport | null;
  onDismissOriginalityReport?: () => void;
  plagiarismError?: string | null;
  onDismissPlagiarismError?: () => void;
  onCheckAiAndPlagiarism?: () => void;
  onDownloadVerificationReport?: () => void;
  onDismissVerificationReport?: () => void;
  referenceSources?: Array<{ id: string; name: string; text: string }>;
  onChangeReferenceSources?: (next: Array<{ id: string; name: string; text: string }>) => void;
  canRestoreOriginal?: boolean;
  progressLabel?: string | null;
  onStopProgress?: () => void;
  onChangeContent: (next: string) => void;
  onClose: () => void;
  onExport: (title: string, content: string, fmt: ExportFmt) => void;
  onHumanizeCanvas: () => void;
  onRemovePlagiarism?: () => void;
  rewriteStrength?: 1 | 2 | 3;
  onChangeRewriteStrength?: (strength: 1 | 2 | 3) => void;
  onRestoreOriginal?: () => void;
  onUploadToCanvas?: (file: File) => void;
  onUploadForPlagiarism?: (file: File) => void;
}

export default function ChetakCanvasPanel({
  open,
  title,
  content,
  isStreaming,
  isHumanizing,
  isRemovingPlagiarism = false,
  isCheckingAiPlagiarism = false,
  isUploadingToCanvas = false,
  canUseChetak12 = false,
  sourceDocMeta = null,
  plagiarismReport = null,
  verificationReport = null,
  originalityReport = null,
  onDismissOriginalityReport,
  plagiarismError = null,
  onDismissPlagiarismError,
  onCheckAiAndPlagiarism,
  onDownloadVerificationReport,
  onDismissVerificationReport,
  referenceSources = [],
  onChangeReferenceSources,
  canRestoreOriginal = false,
  progressLabel = null,
  onStopProgress,
  onChangeContent,
  onClose,
  onExport,
  onHumanizeCanvas,
  onRemovePlagiarism,
  rewriteStrength = 3,
  onChangeRewriteStrength,
  onRestoreOriginal,
  onUploadToCanvas,
  onUploadForPlagiarism,
}: ChetakCanvasPanelProps) {
  const [viewMode, setViewMode] = useState<"preview" | "edit">("preview");
  const [copied, setCopied] = useState(false);
  const [sourcesPanelOpen, setSourcesPanelOpen] = useState(false);
  const [liveMatchesByBlock, setLiveMatchesByBlock] = useState<Record<string, SentenceMatch[]>>({});
  const [liveCheckWarnings, setLiveCheckWarnings] = useState<string[]>([]);
  const [isLiveChecking, setIsLiveChecking] = useState(false);
  const [liveMatchesExpanded, setLiveMatchesExpanded] = useState(false);
  const canvasFileRef = useRef<HTMLInputElement>(null);
  const plagiarismFileRef = useRef<HTMLInputElement>(null);
  const prevBlockTextRef = useRef<Map<string, string>>(new Map());
  const prevSourcesKeyRef = useRef<string>("");
  const liveCheckAbortRef = useRef<AbortController | null>(null);

  const isBusy =
    isUploadingToCanvas ||
    isStreaming ||
    isHumanizing ||
    isRemovingPlagiarism ||
    isCheckingAiPlagiarism;

  useEffect(() => {
    const activeSourcesMap: Record<string, string> = {};
    for (const s of referenceSources) {
      const sName = s.name.trim();
      const sText = s.text.trim();
      if (sName && sText) activeSourcesMap[sName] = sText;
    }
    const hasSources = Object.keys(activeSourcesMap).length > 0;

    if (!open || !canUseChetak12 || isBusy || !hasSources || !content.trim()) {
      liveCheckAbortRef.current?.abort();
      liveCheckAbortRef.current = null;
      setIsLiveChecking(false);
      if (!hasSources || !content.trim()) {
        prevBlockTextRef.current = new Map();
        prevSourcesKeyRef.current = "";
        setLiveMatchesByBlock({});
        setLiveCheckWarnings([]);
      }
      return;
    }

    const parsed = parseDocumentBlocks(content);
    const proseBlocks = parsed.blocks
      .filter((b): b is { kind: "prose"; id: string; raw: string } => b.kind === "prose")
      .map((b) => ({ id: b.id, text: b.raw.trim() }))
      .filter((b) => b.text.length > 0);
    const currentIdSet = new Set(proseBlocks.map((b) => b.id));

    for (const id of Array.from(prevBlockTextRef.current.keys())) {
      if (!currentIdSet.has(id)) {
        prevBlockTextRef.current.delete(id);
      }
    }
    setLiveMatchesByBlock((prev) => {
      let changed = false;
      const next: Record<string, SentenceMatch[]> = {};
      for (const [id, matches] of Object.entries(prev)) {
        if (currentIdSet.has(id)) {
          next[id] = matches;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    const sourcesKey = JSON.stringify(activeSourcesMap);
    const sourcesChanged = sourcesKey !== prevSourcesKeyRef.current;

    const changedBlocks = proseBlocks.filter(
      (b) => sourcesChanged || prevBlockTextRef.current.get(b.id) !== b.text
    );

    if (changedBlocks.length === 0) return;

    const oversizedBlocks = changedBlocks.filter((b) => b.text.length > 5000);
    const eligibleBlocks = changedBlocks.filter((b) => b.text.length <= 5000);
    const localWarnings: string[] = [];
    if (oversizedBlocks.length > 0) {
      localWarnings.push(
        `${oversizedBlocks.length} paragraph(s) exceeded 5,000 characters and were skipped in live checking.`
      );
    }

    const toCheck: Array<{ id: string; text: string }> = [];
    let runningChars = 0;
    for (const b of eligibleBlocks) {
      if (toCheck.length >= 30 || runningChars + b.text.length > 28000) break;
      toCheck.push(b);
      runningChars += b.text.length;
    }

    if (toCheck.length === 0) {
      setLiveCheckWarnings(localWarnings);
      return;
    }

    const timer = window.setTimeout(() => {
      liveCheckAbortRef.current?.abort();
      const abortController = new AbortController();
      liveCheckAbortRef.current = abortController;
      setIsLiveChecking(true);

      void (async () => {
        try {
          const res = await fetch("/api/chetak/plagiarism", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            signal: abortController.signal,
            body: JSON.stringify({
              mode: "check",
              blocks: toCheck,
              sources: activeSourcesMap,
            }),
          });
          if (!res.ok) {
            if (abortController.signal.aborted) return;
            const errData = (await res.json().catch(() => null)) as { error?: string } | null;
            if (errData?.error) {
              setLiveCheckWarnings([...localWarnings, errData.error]);
            }
            return;
          }
          const data = (await res.json().catch(() => null)) as {
            results?: Array<{ id: string; matches: SentenceMatch[] }>;
            warnings?: string[];
          } | null;
          if (abortController.signal.aborted || !data) return;

          if (sourcesChanged && toCheck.length === eligibleBlocks.length) {
            prevSourcesKeyRef.current = sourcesKey;
          }
          for (const b of toCheck) {
            prevBlockTextRef.current.set(b.id, b.text);
          }

          setLiveMatchesByBlock((prev) => {
            const next: Record<string, SentenceMatch[]> = {};
            for (const [id, matches] of Object.entries(prev)) {
              if (currentIdSet.has(id)) next[id] = matches;
            }
            if (Array.isArray(data.results)) {
              for (const r of data.results) {
                if (currentIdSet.has(r.id)) {
                  next[r.id] = Array.isArray(r.matches) ? r.matches : [];
                }
              }
            }
            return next;
          });

          const serverWarnings = Array.isArray(data.warnings) ? data.warnings : [];
          setLiveCheckWarnings([...serverWarnings, ...localWarnings]);
        } catch (err: unknown) {
          if ((err as { name?: string })?.name === "AbortError") return;
        } finally {
          if (liveCheckAbortRef.current === abortController) {
            liveCheckAbortRef.current = null;
            setIsLiveChecking(false);
          }
        }
      })();
    }, 650);

    return () => {
      window.clearTimeout(timer);
      liveCheckAbortRef.current?.abort();
    };
  }, [open, content, referenceSources, canUseChetak12, isBusy]);

  if (!open) return null;

  const activeSourceCount = referenceSources.filter(
    (s) => s.name.trim().length > 0 && s.text.trim().length > 0
  ).length;
  const allLiveMatches = Object.entries(liveMatchesByBlock).flatMap(([blockId, matches]) =>
    matches.map((m) => ({ blockId, ...m }))
  );

  const wordCount = countReadableWords(content);
  const estPages = wordCount > 0 ? Math.max(1, Math.round(wordCount / WORDS_PER_PAGE)) : 0;
  const figureCount = Math.max(
    sourceDocMeta?.imageCount ?? 0,
    (content.match(/!\[[^\]]*\]\((?:data:image\/|blob:)|<svg\b/g) || []).length
  );
  const tableCount = Math.max(
    sourceDocMeta?.tableCount ?? 0,
    countMarkdownTablesClient(content)
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f && onUploadToCanvas) {
      onUploadToCanvas(f);
    }
    e.target.value = "";
  };

  const handlePlagiarismFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f && onUploadForPlagiarism) {
      onUploadForPlagiarism(f);
    } else if (f && onUploadToCanvas) {
      onUploadToCanvas(f);
    }
    e.target.value = "";
  };

  return (
    <section className="fixed inset-0 z-40 lg:static lg:z-auto lg:w-[50%] xl:w-[52%] h-[100dvh] lg:h-full flex flex-col bg-[#080D1A] border-l border-slate-800/90 shadow-2xl">
      <input
        ref={canvasFileRef}
        type="file"
        accept=".pdf,.docx,.txt,.md,.tex,.csv,.json,.png,.jpg,.jpeg,.webp,.gif,image/*"
        onChange={handleFilePick}
        className="hidden"
      />
      <input
        ref={plagiarismFileRef}
        type="file"
        accept=".docx,.pdf"
        onChange={handlePlagiarismFilePick}
        className="hidden"
      />

      {/* Canvas Header */}
      <div className="h-14 shrink-0 px-3 sm:px-4 border-b border-slate-800/90 bg-[#0A1020] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-300 shrink-0">
            <BookOpen className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-semibold text-white truncate flex items-center gap-2">
              <span className="truncate">{title || "Chetak Scientific Paper Canvas"}</span>
              {sourceDocMeta?.docxLosslessReady && (
                <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[9px] font-mono uppercase tracking-wide text-emerald-300 shrink-0">
                  <ShieldCheck className="w-2.5 h-2.5" />
                  Original .docx Locked
                </span>
              )}
            </div>
            <div className="text-[10px] font-mono text-slate-400 flex items-center gap-1.5 flex-wrap">
              <span>{wordCount.toLocaleString()} words</span>
              {estPages > 0 && (
                <>
                  <span>•</span>
                  <span className="text-sky-300">~{estPages} {estPages === 1 ? "page" : "pages"}</span>
                </>
              )}
              {figureCount > 0 && (
                <>
                  <span>•</span>
                  <span className="text-emerald-300">{figureCount} {figureCount === 1 ? "diagram" : "diagrams"}</span>
                </>
              )}
              {tableCount > 0 && (
                <>
                  <span>•</span>
                  <span className="text-cyan-300">{tableCount} {tableCount === 1 ? "table" : "tables"}</span>
                </>
              )}
              {(isStreaming || progressLabel) && (
                <span className="text-sky-400 animate-pulse">● Active…</span>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition shrink-0"
          title="Close Canvas"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Live Multi-Part / Chunk Progress Bar */}
      {progressLabel && (
        <div className="shrink-0 px-3 sm:px-4 py-2 bg-sky-500/10 border-b border-sky-500/30 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-sky-200 min-w-0">
            <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
            <span className="truncate font-medium">{progressLabel}</span>
          </div>
          {onStopProgress && (
            <button
              type="button"
              onClick={onStopProgress}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-[11px] font-medium shrink-0"
            >
              <Square className="w-2.5 h-2.5 fill-current" />
              Stop
            </button>
          )}
        </div>
      )}

      {/* Plagiarism Error / Partial Warning Banner */}
      {plagiarismError && (
        <div className="shrink-0 px-3 sm:px-4 py-2 bg-rose-500/12 border-b border-rose-500/40 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-rose-200 min-w-0 flex-1">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span className="leading-snug">{plagiarismError}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onRemovePlagiarism && (
              <button
                type="button"
                onClick={onRemovePlagiarism}
                disabled={isBusy}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-100 text-[11px] font-semibold transition disabled:opacity-50"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Retry</span>
              </button>
            )}
            {onDismissPlagiarismError && (
              <button
                type="button"
                onClick={onDismissPlagiarismError}
                className="p-1 rounded text-rose-300 hover:text-white hover:bg-rose-500/20 transition"
                title="Dismiss error"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Contextual Banner for Uploaded Word/PDF before cleaning */}
      {sourceDocMeta &&
        (sourceDocMeta.kind === "docx" || sourceDocMeta.kind === "pdf") &&
        !plagiarismReport &&
        !isRemovingPlagiarism &&
        content.trim().length > 0 &&
        onRemovePlagiarism && (
          <div className="shrink-0 px-3 sm:px-4 py-2 bg-emerald-500/10 border-b border-emerald-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-emerald-200 min-w-0">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="leading-snug">
                <strong className="text-emerald-100">{figureCount} diagrams</strong> &amp;{" "}
                <strong className="text-emerald-100">{tableCount} tables</strong> locked
                {sourceDocMeta.docxLosslessReady ? " • Lossless .docx Surgery Ready" : " • Structural Vault Ready"}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onCheckAiAndPlagiarism && (
                <button
                  type="button"
                  onClick={onCheckAiAndPlagiarism}
                  disabled={isBusy}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/45 text-cyan-100 text-[11px] font-semibold transition disabled:opacity-50"
                >
                  {isCheckingAiPlagiarism ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ScanSearch className="w-3.5 h-3.5" />
                  )}
                  <span>{isCheckingAiPlagiarism ? "Checking…" : "Check AI %"}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onRemovePlagiarism}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-semibold transition shrink-0 disabled:opacity-50"
              >
                {canUseChetak12 ? <ShieldCheck className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                <span>Remove Plagiarism (Chetak 1.2)</span>
              </button>
            </div>
          </div>
        )}

      {/* Enterprise 5-Layer Originality Report */}
      {originalityReport && (
        <ChetakOriginalityReport
          report={originalityReport}
          documentText={content}
          onClose={onDismissOriginalityReport}
        />
      )}

      {/* Standalone AI Content & Plagiarism Check Report Banner */}
      {verificationReport && !plagiarismReport && (
        <div className="shrink-0 px-3 sm:px-4 py-2.5 bg-gradient-to-r from-cyan-950/90 via-[#0b1526] to-indigo-950/80 border-b border-cyan-500/40 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 font-semibold text-cyan-100">
              <ScanSearch className="w-4 h-4 text-cyan-400 shrink-0" />
              <span>Chetak AI &amp; Plagiarism Check</span>
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                  verificationReport.aiContentPct >= 55
                    ? "bg-rose-500/20 border-rose-500/40 text-rose-200"
                    : verificationReport.aiContentPct >= 28
                    ? "bg-amber-500/20 border-amber-500/40 text-amber-200"
                    : "bg-emerald-500/20 border-emerald-500/40 text-emerald-200"
                }`}
              >
                AI Content: {verificationReport.aiContentPct}% • {verificationReport.humanContentPct}% Human
              </span>
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                  verificationReport.plagiarismSimilarityPct >= 20
                    ? "bg-rose-500/20 border-rose-500/40 text-rose-200"
                    : verificationReport.plagiarismSimilarityPct >= 8
                    ? "bg-amber-500/20 border-amber-500/40 text-amber-200"
                    : "bg-emerald-500/20 border-emerald-500/40 text-emerald-200"
                }`}
              >
                Plagiarism: {verificationReport.plagiarismSimilarityPct}% • {verificationReport.originalityPct}% Original
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {onDownloadVerificationReport && (
                <button
                  type="button"
                  onClick={onDownloadVerificationReport}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 text-[11px] font-bold transition shadow-sm"
                  title="Open & download watermarked official Chetak AI & Plagiarism report (PDF / HTML)"
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  <span>Download AI Report</span>
                </button>
              )}
              {onRemovePlagiarism && (
                <button
                  type="button"
                  onClick={onRemovePlagiarism}
                  disabled={isBusy}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold transition disabled:opacity-50"
                >
                  <ShieldCheck className="w-3 h-3" />
                  <span>Remove Plagiarism</span>
                </button>
              )}
              {onDismissVerificationReport && (
                <button
                  type="button"
                  onClick={onDismissVerificationReport}
                  className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition"
                  title="Dismiss report"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300">
            <span className="font-medium text-cyan-200">{verificationReport.aiVerdict}</span>
            {verificationReport.meaningCheckEnabled && (
              <>
                <span>•</span>
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[10px] font-mono">
                  Meaning Check On
                </span>
              </>
            )}
            <span>•</span>
            <span className="font-mono">
              Matches: {verificationReport.matchedPassages.length}
              {verificationReport.matchedPassages.length > 0
                ? ` (Copied: ${verificationReport.copiedMatchesCount ?? verificationReport.matchedPassages.length} • Reworded: ${verificationReport.rewordedMatchesCount ?? 0})`
                : ""}
            </span>
            <span>•</span>
            <span className="font-mono">Burstiness CV: {verificationReport.documentStats.burstinessCv}</span>
            <span>•</span>
            <span className="font-mono">Comma Lists: {verificationReport.documentStats.commaListRatioPct}%</span>
            <span>•</span>
            <span className="text-slate-400">{verificationReport.plagiarismScope}</span>
          </div>
        </div>
      )}

      {/* Verified Plagiarism Removal Audit Report Banner */}
      {plagiarismReport && (
        <div className="shrink-0 px-3 sm:px-4 py-2.5 bg-gradient-to-r from-emerald-950/90 via-[#091b18] to-sky-950/80 border-b border-emerald-500/40 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-emerald-200 font-semibold">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Chetak 1.2 Plagiarism Audit</span>
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                  plagiarismReport.scannerSimilarityPct <= 5
                    ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300"
                    : "bg-amber-500/20 border-amber-500/40 text-amber-300"
                }`}
              >
                Scanner Similarity: {plagiarismReport.scannerSimilarityPct}% • {plagiarismReport.originalityScorePct}% Original
              </span>
              {verificationReport && (
                <span
                  className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                    verificationReport.aiContentPct >= 55
                      ? "bg-rose-500/20 border-rose-500/40 text-rose-200"
                      : verificationReport.aiContentPct >= 28
                      ? "bg-amber-500/20 border-amber-500/40 text-amber-200"
                      : "bg-cyan-500/20 border-cyan-500/40 text-cyan-200"
                  }`}
                >
                  AI Content: {verificationReport.aiContentPct}%
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {onDownloadVerificationReport && (
                <button
                  type="button"
                  onClick={onDownloadVerificationReport}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 text-[11px] font-bold transition shadow-sm"
                  title="Download official Chetak AI Content % & Plagiarism report with logos and watermarks"
                >
                  <FileCheck2 className="w-3 h-3" />
                  <span>Download AI Report</span>
                </button>
              )}
              {plagiarismReport.scannerSimilarityPct > 5 && onRemovePlagiarism && (
                <button
                  type="button"
                  onClick={onRemovePlagiarism}
                  disabled={isBusy}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-[11px] font-semibold transition disabled:opacity-50"
                  title="Run another radical 3-pass re-authoring cycle to lower remaining scanner similarity"
                >
                  <ShieldCheck className="w-3 h-3" />
                  <span>Deep Re-Clean</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onExport(title || "Manuscript", content, "docx")}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-100 text-[11px] font-medium transition"
              >
                <FileText className="w-3 h-3" />
                <span>{plagiarismReport.mode === "docx_lossless" ? "Download Clean .docx" : ".docx"}</span>
              </button>
              <button
                type="button"
                onClick={() => onExport(title || "Manuscript", content, "pdf")}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] transition"
              >
                <Printer className="w-3 h-3" />
                <span>Save PDF</span>
              </button>
              {canRestoreOriginal && onRestoreOriginal && (
                <button
                  type="button"
                  onClick={onRestoreOriginal}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[11px] transition"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Restore Original</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-300">
            <span className="text-emerald-300">
              Cleaned: {plagiarismReport.rewrittenBlocks}/{plagiarismReport.totalProseBlocks} ({plagiarismReport.coveragePct}%)
            </span>
            <span>•</span>
            <span className={plagiarismReport.maxConsecutiveMatch < 4 ? "text-emerald-300" : "text-amber-300"}>
              Max Match: {plagiarismReport.maxConsecutiveMatch}w
            </span>
            <span>•</span>
            <span className="text-cyan-300">
              Tables: {plagiarismReport.tablesLocked}/{plagiarismReport.tablesLocked} Untouched (100%)
            </span>
            <span>•</span>
            <span className="text-sky-300">
              Diagrams/Figures: {plagiarismReport.diagramsLocked + plagiarismReport.imagesLocked}/
              {plagiarismReport.diagramsLocked + plagiarismReport.imagesLocked} Untouched (100%)
            </span>
            <span>•</span>
            <span className="text-emerald-300">
              {plagiarismReport.allIntegrityChecksPassed
                ? "Equations, Fields & Citations: 100% Intact"
                : `${plagiarismReport.fallbackOriginalBlocks} block(s) kept original for safety`}
            </span>
            {typeof plagiarismReport.sourceMatchesCount === "number" &&
              plagiarismReport.sourceMatchesCount > 0 && (
                <>
                  <span>•</span>
                  <span className="text-amber-300">
                    Cited Matches: {plagiarismReport.sourceMatchesCount}
                    {plagiarismReport.needsReviewCount && plagiarismReport.needsReviewCount > 0
                      ? ` (${plagiarismReport.needsReviewCount} quoted for review)`
                      : ""}
                  </span>
                </>
              )}
          </div>
        </div>
      )}

      {/* Canvas Toolbar */}
      <div className="shrink-0 px-3 sm:px-4 py-2 border-b border-slate-800/70 bg-[#090E1B] flex flex-wrap items-center justify-between gap-2">
        {/* Preview / Edit Toggle */}
        <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-900 border border-slate-800 text-xs">
          <button
            type="button"
            onClick={() => setViewMode("preview")}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition ${
              viewMode === "preview"
                ? "bg-sky-500/20 text-sky-200 border border-sky-500/40"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            Preview
          </button>
          <button
            type="button"
            onClick={() => setViewMode("edit")}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition ${
              viewMode === "edit"
                ? "bg-sky-500/20 text-sky-200 border border-sky-500/40"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Edit3 className="w-3.5 h-3.5" />
            Edit
          </button>
        </div>

        {/* Upload Doc + Remove Plagiarism + Humanize + Export Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          {onUploadToCanvas && (
            <button
              type="button"
              onClick={() => canvasFileRef.current?.click()}
              disabled={isBusy}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-200 text-xs font-medium transition disabled:opacity-50"
              title="Upload your document (.docx / .pdf up to 100 pages) with figures into Canvas to view, clean, humanize, and export"
            >
              {isUploadingToCanvas ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>{isUploadingToCanvas ? "Loading…" : "Upload Doc"}</span>
            </button>
          )}

          {onChangeReferenceSources && (
            <button
              type="button"
              onClick={() => setSourcesPanelOpen((prev) => !prev)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-medium transition ${
                sourcesPanelOpen || activeSourceCount > 0
                  ? "bg-amber-500/15 border-amber-500/40 text-amber-200 hover:bg-amber-500/25"
                  : "bg-slate-900 hover:bg-slate-800 border-slate-700/80 text-slate-300"
              }`}
              title="Paste reference sources to detect copied sentences, rewrite them, cite the source, and quote anything needing review"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Compare Sources</span>
              {activeSourceCount > 0 && (
                <span className="px-1 py-0.5 rounded bg-amber-500/25 text-[9px] font-mono leading-none text-amber-100">
                  {activeSourceCount}
                </span>
              )}
            </button>
          )}

          {onCheckAiAndPlagiarism && (
            <button
              type="button"
              onClick={onCheckAiAndPlagiarism}
              disabled={isBusy || !content.trim()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/45 text-cyan-200 text-xs font-semibold transition disabled:opacity-50"
              title="Check AI content % and plagiarism similarity separately without altering your paper"
            >
              {isCheckingAiPlagiarism ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ScanSearch className="w-3.5 h-3.5 text-cyan-400" />
              )}
              <span>{isCheckingAiPlagiarism ? "Scanning…" : "Check AI & Plagiarism"}</span>
            </button>
          )}

          {onRemovePlagiarism && (
            <div className="inline-flex items-center gap-1">
              {onChangeRewriteStrength && (
                <select
                  value={rewriteStrength}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    onChangeRewriteStrength(v === 1 ? 1 : v === 2 ? 2 : 3);
                  }}
                  disabled={isBusy}
                  title="Rewrite intensity (1 = Light Polish, 2 = Balanced, 3 = Deep Re-Author)"
                  className="px-1.5 py-1 rounded-lg bg-slate-900 border border-emerald-500/35 text-[11px] text-emerald-200 focus:outline-none disabled:opacity-50"
                >
                  <option value={1}>Light</option>
                  <option value={2}>Balanced</option>
                  <option value={3}>Deep</option>
                </select>
              )}
              <button
                type="button"
                onClick={onRemovePlagiarism}
                disabled={isBusy || !content.trim()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/45 text-emerald-200 text-xs font-semibold transition disabled:opacity-50"
                title="Chetak 1.2 Plagiarism Remover — deeply rewrites prose while keeping 100% of diagrams, figures, tables, equations, and references untouched"
              >
                {isRemovingPlagiarism ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : canUseChetak12 ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Lock className="w-3.5 h-3.5 text-amber-300" />
                )}
                <span>{isRemovingPlagiarism ? "Cleaning…" : "Remove Plagiarism"}</span>
                <span className="px-1 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/35 text-[9px] font-mono leading-none text-emerald-300">
                  1.2
                </span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onHumanizeCanvas}
            disabled={isBusy || !content.trim()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/40 text-violet-200 text-xs font-medium transition disabled:opacity-50"
            title="Humanize entire document in Canvas chunk-by-chunk (preserves all figures, images, equations & tables)"
          >
            {isHumanizing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
            <span>{isHumanizing ? "Humanizing…" : "Humanize"}</span>
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-xs text-slate-300 transition"
            title="Copy manuscript"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{copied ? "Copied" : "Copy"}</span>
          </button>

          <button
            type="button"
            onClick={() => onExport(title || "Manuscript", content, "docx")}
            disabled={!content.trim()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-xs text-sky-300 transition disabled:opacity-50"
            title="Download Word (.docx) with all figures, tables & equations intact"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>.docx</span>
          </button>

          <button
            type="button"
            onClick={() => onExport(title || "Manuscript", content, "pdf")}
            disabled={!content.trim()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-xs text-emerald-300 transition disabled:opacity-50"
            title="Print / Save PDF"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>PDF</span>
          </button>

          <button
            type="button"
            onClick={() => onExport(title || "Manuscript", content, "tex")}
            disabled={!content.trim()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-xs text-amber-300 transition disabled:opacity-50"
            title="Download LaTeX (.tex)"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span>.tex</span>
          </button>
        </div>
      </div>

      {/* Collapsible Reference Sources Panel (OriginalityFixer: Find, Rewrite, Cite & Re-check) */}
      {sourcesPanelOpen && onChangeReferenceSources && (
        <div className="shrink-0 px-3 sm:px-4 py-2.5 border-b border-amber-500/30 bg-[#0d1424] space-y-2 text-xs max-h-60 overflow-y-auto">
          <div className="flex items-center justify-between gap-2">
            <div className="text-amber-200 font-semibold flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 text-amber-400" />
              <span>Compare Against Sources (Rewrites, Cites &amp; Re-checks)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onChangeReferenceSources([
                    ...referenceSources,
                    { id: `src-${Date.now()}`, name: "", text: "" },
                  ])
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-100 text-[11px] font-medium transition"
              >
                <Plus className="w-3 h-3" />
                Add Source
              </button>
              <button
                type="button"
                onClick={() => setSourcesPanelOpen(false)}
                className="p-0.5 rounded text-slate-400 hover:text-white"
                title="Close sources panel"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {referenceSources.length === 0 ? (
            <p className="text-[11px] text-slate-400 leading-snug">
              Add source text (for example, &quot;Smith 2024&quot;) to check copied sentences. Matching sentences are rewritten naturally, re-checked for overlap and exact numbers, and cited automatically. Unresolved matches are quoted for review.
            </p>
          ) : (
            <div className="space-y-2">
              {referenceSources.map((src, idx) => (
                <div
                  key={src.id}
                  className="rounded-lg bg-slate-950/70 border border-slate-800 p-2 space-y-1.5"
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={src.name}
                      onChange={(e) => {
                        const next = [...referenceSources];
                        next[idx] = { ...src, name: e.target.value };
                        onChangeReferenceSources(next);
                      }}
                      placeholder="Source name (e.g. Smith 2024)"
                      className="flex-1 px-2 py-1 rounded bg-slate-900 border border-slate-700/80 text-slate-200 placeholder:text-slate-500 text-[11px] focus:outline-none focus:border-amber-500/50"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onChangeReferenceSources(referenceSources.filter((item) => item.id !== src.id))
                      }
                      className="p-1 rounded text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 transition"
                      title="Remove source"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <textarea
                    value={src.text}
                    onChange={(e) => {
                      const next = [...referenceSources];
                      next[idx] = { ...src, text: e.target.value };
                      onChangeReferenceSources(next);
                    }}
                    rows={2}
                    placeholder="Paste source passage here..."
                    className="w-full px-2 py-1 rounded bg-slate-900 border border-slate-700/80 text-slate-200 placeholder:text-slate-500 text-[11px] focus:outline-none focus:border-amber-500/50 resize-y"
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Live Zero-Credit Source Check Status Bar */}
      {canUseChetak12 && activeSourceCount > 0 && content.trim().length > 0 && (
        <div className="shrink-0 px-3 sm:px-4 py-1.5 border-b border-slate-800/90 bg-[#0b1220] text-[11px] space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {isLiveChecking ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" />
                  <span className="text-amber-200">Checking changed paragraphs against sources…</span>
                </>
              ) : allLiveMatches.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setLiveMatchesExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 text-amber-200 hover:text-amber-100 font-medium transition"
                >
                  <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>
                    Live check: {allLiveMatches.length} matched{" "}
                    {allLiveMatches.length === 1 ? "sentence" : "sentences"} (click to{" "}
                    {liveMatchesExpanded ? "hide" : "view"})
                  </span>
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Live check: 0 exact 5-gram source matches</span>
                </span>
              )}
            </div>
            <span className="text-[10px] font-mono text-slate-500">0 credits • Tables untouched</span>
          </div>
          {liveCheckWarnings.length > 0 && (
            <div className="space-y-0.5 text-[10px] text-amber-300/90">
              {liveCheckWarnings.map((w, idx) => (
                <div key={idx}>• {w}</div>
              ))}
            </div>
          )}
          {liveMatchesExpanded && allLiveMatches.length > 0 && (
            <div className="max-h-36 overflow-y-auto pt-1 space-y-1 border-t border-slate-800/80">
              {allLiveMatches.slice(0, 25).map((m, idx) => (
                <div
                  key={`${m.blockId}-${idx}`}
                  className="rounded bg-slate-950/70 border border-amber-500/25 px-2 py-1 text-[10px] text-slate-200"
                >
                  <span className="font-mono text-amber-300 mr-1.5">
                    [{m.source} • {Math.round(m.score * 100)}%]
                  </span>
                  <span>{m.sentence}</span>
                </div>
              ))}
              {allLiveMatches.length > 25 && (
                <div className="text-[10px] text-slate-400">
                  Showing first 25 of {allLiveMatches.length} matches.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Canvas Body */}
      <div className="flex-1 overflow-y-auto overscroll-contain p-3 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {viewMode === "edit" ? (
          <textarea
            value={content}
            onChange={(e) => onChangeContent(e.target.value)}
            className="w-full h-full min-h-[70vh] bg-slate-950/90 border border-slate-800 rounded-xl p-4 text-sm font-mono text-slate-200 leading-relaxed focus:outline-none focus:border-sky-500/60 resize-none"
            placeholder="Your full Springer-format scientific manuscript or uploaded document appears here..."
          />
        ) : content.trim() ? (
          <article
            data-allow-copy="true"
            className="max-w-3xl mx-auto rounded-2xl bg-[#0C1324] border border-slate-800/90 p-5 sm:p-8 shadow-xl select-text"
          >
            <ChetakMarkdown content={content} />
          </article>
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 space-y-4 py-12 px-4">
            <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/25">
              <ShieldCheck className="w-9 h-9 text-emerald-400" />
            </div>
            <div className="space-y-1.5">
              <div className="text-sm sm:text-base font-semibold text-slate-100">
                Manuscript Canvas &amp; Plagiarism Remover (Up to 100 Pages)
              </div>
              <p className="text-xs max-w-md text-slate-400 leading-relaxed">
                Upload your Word (<span className="text-slate-200">.docx</span>) or PDF (<span className="text-slate-200">.pdf</span>) paper to remove plagiarism with <strong className="text-emerald-300">Chetak 1.2</strong> — 100% preserving all diagrams, figures, tables, equations, and references.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
              {(onUploadForPlagiarism || onUploadToCanvas) && (
                <button
                  type="button"
                  onClick={() => plagiarismFileRef.current?.click()}
                  disabled={isUploadingToCanvas || isRemovingPlagiarism}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs sm:text-sm transition shadow-md disabled:opacity-50"
                >
                  {isUploadingToCanvas || isRemovingPlagiarism ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  <span>
                    {isUploadingToCanvas
                      ? "Extracting Diagrams & Tables…"
                      : isRemovingPlagiarism
                      ? "Removing Plagiarism…"
                      : "Remove Plagiarism from Word / PDF (Chetak 1.2)"}
                  </span>
                </button>
              )}
              {onUploadToCanvas && (
                <button
                  type="button"
                  onClick={() => canvasFileRef.current?.click()}
                  disabled={isUploadingToCanvas || isRemovingPlagiarism}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-200 font-semibold text-xs sm:text-sm transition disabled:opacity-50"
                >
                  <Upload className="w-4 h-4" />
                  <span>Upload Document to Preview / Edit</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
