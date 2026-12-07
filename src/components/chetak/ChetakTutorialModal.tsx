"use client";

import React, { useEffect, useRef } from "react";
import { X, PlayCircle, Sparkles, Clock } from "lucide-react";

interface ChetakTutorialModalProps {
  open: boolean;
  isWelcome?: boolean;
  userName?: string;
  onClose: () => void;
}

const TUTORIAL_CHAPTERS: Array<{ label: string; timeSec: number; badge: string }> = [
  { label: "Intro", timeSec: 3, badge: "0:03" },
  { label: "Models & Plans", timeSec: 27, badge: "0:27" },
  { label: "3 Modes", timeSec: 60, badge: "1:00" },
  { label: "SymPy & Canvas", timeSec: 87, badge: "1:27" },
  { label: "Zero Fake Data", timeSec: 113, badge: "1:53" },
  { label: "4-Agent Sources", timeSec: 150, badge: "2:30" },
  { label: "100p Canvas", timeSec: 175, badge: "2:55" },
  { label: "Upload & Humanize", timeSec: 200, badge: "3:20" },
  { label: "Exports", timeSec: 230, badge: "3:50" },
  { label: "Find Journal", timeSec: 251, badge: "4:11" },
];

export default function ChetakTutorialModal({
  open,
  isWelcome = false,
  userName,
  onClose,
}: ChetakTutorialModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);

    const vid = videoRef.current;
    if (vid) {
      vid.currentTime = 0;
      const playPromise = vid.play();
      if (playPromise !== undefined) {
        playPromise.catch(() => {
          // Browser blocked unmuted autoplay (e.g. automatic welcome popup) — controls stay visible
        });
      }
    }

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      if (vid) {
        vid.pause();
      }
    };
  }, [open, onClose]);

  if (!open) return null;

  const jumpToChapter = (sec: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.currentTime = sec;
    vid.play().catch(() => {});
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl rounded-2xl bg-[#0D1528] border border-sky-500/35 shadow-2xl overflow-hidden flex flex-col max-h-[94dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-800 flex items-center justify-between gap-3 bg-[#090E1B]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 shrink-0">
              {isWelcome ? <Sparkles className="w-4 h-4" /> : <PlayCircle className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                {isWelcome
                  ? `Welcome to Chetak AI${userName ? `, ${userName}` : ""} — Quick Walkthrough`
                  : "Chetak AI — Complete Video Tutorial"}
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-400 truncate">
                {isWelcome
                  ? "Watch this guided walkthrough to draft real research up to 100 pages, humanize papers & match journals."
                  : "Full guided tour across General GPT, Research AI, Zero Fake Data upload, 100p Canvas & Exports."}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition shrink-0"
            aria-label="Close tutorial"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Video Player + Chapters */}
        <div className="p-3 sm:p-5 space-y-3 overflow-y-auto">
          <div className="relative w-full aspect-video rounded-xl overflow-hidden border border-slate-800 bg-black shadow-xl">
            <video
              ref={videoRef}
              src="/videos/chetak-tutorial.mp4"
              controls
              playsInline
              preload="metadata"
              className="w-full h-full object-contain bg-black"
            />
          </div>

          {/* Interactive Chapter Jump Chips */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400 uppercase tracking-wider">
              <Clock className="w-3.5 h-3.5 text-sky-400" />
              <span>Jump to Feature</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {TUTORIAL_CHAPTERS.map((ch) => (
                <button
                  key={ch.label}
                  type="button"
                  onClick={() => jumpToChapter(ch.timeSec)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/90 hover:bg-sky-500/15 border border-slate-800 hover:border-sky-500/40 text-xs text-slate-200 hover:text-sky-200 transition"
                >
                  <span className="font-mono text-[10px] text-sky-400">{ch.badge}</span>
                  <span>{ch.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-slate-800 bg-[#090E1B] flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400">
            Tip: You can replay this anytime from <strong className="text-slate-200">Chetak Tutorial</strong> in the top bar.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs sm:text-sm transition shadow-sm"
          >
            Start Using Chetak →
          </button>
        </div>
      </div>
    </div>
  );
}
