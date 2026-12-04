"use client";

import React, { useState } from "react";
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
} from "lucide-react";
import ChetakMarkdown from "./ChetakMarkdown";

type ExportFmt = "docx" | "pdf" | "tex" | "md";

interface ChetakCanvasPanelProps {
  open: boolean;
  title: string;
  content: string;
  isStreaming: boolean;
  isHumanizing: boolean;
  onChangeContent: (next: string) => void;
  onClose: () => void;
  onExport: (title: string, content: string, fmt: ExportFmt) => void;
  onHumanizeCanvas: () => void;
}

export default function ChetakCanvasPanel({
  open,
  title,
  content,
  isStreaming,
  isHumanizing,
  onChangeContent,
  onClose,
  onExport,
  onHumanizeCanvas,
}: ChetakCanvasPanelProps) {
  const [viewMode, setViewMode] = useState<"preview" | "edit">("preview");
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <section className="fixed inset-0 z-40 lg:static lg:z-auto lg:w-[50%] xl:w-[52%] h-[100dvh] lg:h-full flex flex-col bg-[#080D1A] border-l border-slate-800/90 shadow-2xl">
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
            <div className="text-[10px] font-mono text-slate-400 flex items-center gap-2">
              <span>{wordCount.toLocaleString()} words</span>
              <span>•</span>
              <span>Springer Technical Paper Format</span>
              {isStreaming && <span className="text-sky-400 animate-pulse">● Writing…</span>}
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

        {/* Humanize + Export Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onHumanizeCanvas}
            disabled={isStreaming || isHumanizing || !content.trim()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/40 text-violet-200 text-xs font-medium transition disabled:opacity-50"
            title="Rewrite canvas prose with Chetak Academic Humanizer (preserves all equations & data)"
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
            title="Download Word (.docx)"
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
            placeholder="Your full Springer-format scientific manuscript appears here..."
          />
        ) : content.trim() ? (
          <article
            data-allow-copy="true"
            className="max-w-3xl mx-auto rounded-2xl bg-[#0C1324] border border-slate-800/90 p-5 sm:p-8 shadow-xl select-text"
          >
            <ChetakMarkdown content={content} />
          </article>
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 space-y-2 py-12">
            <BookOpen className="w-8 h-8 text-sky-500/50" />
            <div className="text-sm font-medium text-slate-300">Manuscript Canvas Ready</div>
            <p className="text-xs max-w-sm">
              Generate a full scientific paper in Research AI mode or click &ldquo;Open in Canvas&rdquo; on any response to preview, edit, humanize, and export.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
