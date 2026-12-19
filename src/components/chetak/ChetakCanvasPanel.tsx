"use client";

import React, { useRef, useState } from "react";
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
} from "lucide-react";
import ChetakMarkdown from "./ChetakMarkdown";
import { countReadableWords, WORDS_PER_PAGE } from "@/lib/chetakChunker";

type ExportFmt = "docx" | "pdf" | "tex" | "md";

interface ChetakCanvasPanelProps {
  open: boolean;
  title: string;
  content: string;
  isStreaming: boolean;
  isHumanizing: boolean;
  isUploadingToCanvas?: boolean;
  progressLabel?: string | null;
  onStopProgress?: () => void;
  onChangeContent: (next: string) => void;
  onClose: () => void;
  onExport: (title: string, content: string, fmt: ExportFmt) => void;
  onHumanizeCanvas: () => void;
  onUploadToCanvas?: (file: File) => void;
}

export default function ChetakCanvasPanel({
  open,
  title,
  content,
  isStreaming,
  isHumanizing,
  isUploadingToCanvas = false,
  progressLabel = null,
  onStopProgress,
  onChangeContent,
  onClose,
  onExport,
  onHumanizeCanvas,
  onUploadToCanvas,
}: ChetakCanvasPanelProps) {
  const [viewMode, setViewMode] = useState<"preview" | "edit">("preview");
  const [copied, setCopied] = useState(false);
  const canvasFileRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const wordCount = countReadableWords(content);
  const estPages = wordCount > 0 ? Math.max(1, Math.round(wordCount / WORDS_PER_PAGE)) : 0;
  const figureCount = (content.match(/!\[[^\]]*\]\(data:image\/|<svg\b/g) || []).length;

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

  return (
    <section className="fixed inset-0 z-40 lg:static lg:z-auto lg:w-[50%] xl:w-[52%] h-[100dvh] lg:h-full flex flex-col bg-[#080D1A] border-l border-slate-800/90 shadow-2xl">
      <input
        ref={canvasFileRef}
        type="file"
        accept=".pdf,.docx,.txt,.md,.tex,.csv,.json,.png,.jpg,.jpeg,.webp,.gif,image/*"
        onChange={handleFilePick}
        className="hidden"
      />

      {/* Canvas Header */}
      <div className="h-14 shrink-0 px-3 sm:px-4 border-b border-slate-800/90 bg-[#0A1020] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-300 shrink-0">
            <BookOpen className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-semibold text-white truncate">
              {title || "Chetak Scientific Paper Canvas"}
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
                  <span className="text-emerald-300">{figureCount} {figureCount === 1 ? "figure" : "figures"}</span>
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

        {/* Upload Doc + Humanize + Export Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          {onUploadToCanvas && (
            <button
              type="button"
              onClick={() => canvasFileRef.current?.click()}
              disabled={isUploadingToCanvas || isStreaming || isHumanizing}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-200 text-xs font-medium transition disabled:opacity-50"
              title="Upload your document (.docx / .pdf up to 100 pages) with figures into Canvas to view, humanize, and export"
            >
              {isUploadingToCanvas ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>{isUploadingToCanvas ? "Loading…" : "Upload Doc"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onHumanizeCanvas}
            disabled={isStreaming || isHumanizing || !content.trim()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/40 text-violet-200 text-xs font-medium transition disabled:opacity-50"
            title="Humanize entire document in Canvas chunk-by-chunk (preserves all figures, images, equations & tables)"
          >
            {isHumanizing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
            <span>{isHumanizing ? "Humanizing…" : "Humanize Document"}</span>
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
            title="Download Word (.docx) with all figures & equations"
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
            <BookOpen className="w-9 h-9 text-sky-500/60" />
            <div className="space-y-1">
              <div className="text-sm font-semibold text-slate-200">Manuscript Canvas Ready (Up to 100 Pages)</div>
              <p className="text-xs max-w-md text-slate-400 leading-relaxed">
                Draft a complete paper/thesis in Research AI, or upload your own document (up to 100 pages with figures &amp; images) below to preview, humanize, edit, and download watermark-free.
              </p>
            </div>
            {onUploadToCanvas && (
              <button
                type="button"
                onClick={() => canvasFileRef.current?.click()}
                disabled={isUploadingToCanvas}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs sm:text-sm transition shadow-md disabled:opacity-50"
              >
                {isUploadingToCanvas ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                <span>
                  {isUploadingToCanvas
                    ? "Extracting Document & Figures…"
                    : "Upload Document (.docx / .pdf) to Humanize"}
                </span>
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
