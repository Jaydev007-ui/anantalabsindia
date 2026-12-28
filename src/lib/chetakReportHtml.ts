// Chetak 1.2 — Official Branded & Watermarked AI Content + Plagiarism Report HTML Generator
// Pure TypeScript, browser-safe, XSS-escaped, print-to-PDF ready.

import { ChetakVerificationReport } from "./chetakAiReport";
import type { OriginalityReport } from "./originality/types";

function escHtml(raw: string): string {
  return String(raw || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeSlug(title: string): string {
  return (
    (title || "Manuscript")
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 60) || "Manuscript"
  );
}

function toneForAi(pct: number): { color: string; bg: string; border: string } {
  if (pct >= 55) return { color: "#b91c1c", bg: "#fef2f2", border: "#fecaca" };
  if (pct >= 28) return { color: "#b45309", bg: "#fffbeb", border: "#fde68a" };
  return { color: "#047857", bg: "#ecfdf5", border: "#a7f3d0" };
}

function toneForPlag(pct: number): { color: string; bg: string; border: string } {
  if (pct >= 20) return { color: "#b91c1c", bg: "#fef2f2", border: "#fecaca" };
  if (pct >= 8) return { color: "#b45309", bg: "#fffbeb", border: "#fde68a" };
  return { color: "#047857", bg: "#ecfdf5", border: "#a7f3d0" };
}

export function buildChetakVerificationReportHtml(
  report: ChetakVerificationReport,
  assets?: {
    chetakLogoDataUri?: string | null;
    anantaLogoDataUri?: string | null;
  },
  originalityReport?: OriginalityReport | null
): string {
  const chetakLogoSrc = assets?.chetakLogoDataUri || "/chetak-logo.png";
  const anantaLogoSrc = assets?.anantaLogoDataUri || "/ananta-logo.jpg";
  const aiTone = toneForAi(report.aiContentPct);
  const plagTone = toneForPlag(report.plagiarismSimilarityPct);
  const generatedFormatted = new Date(report.generatedAt).toLocaleString("en-IN", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const downloadFileName = `${safeSlug(report.title)}_Chetak_AI_Plagiarism_Report.html`;

  // Repeating diagonal watermark SVG encoded as CSS background data URI
  const watermarkSvg = encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="260" viewBox="0 0 460 260">` +
      `<g transform="rotate(-26 230 130)" font-family="Arial,Helvetica,sans-serif" text-anchor="middle">` +
      `<text x="230" y="122" font-size="18" font-weight="700" fill="#0f172a" fill-opacity="0.065" letter-spacing="3">CHETAK AI ORIGINAL REPORT</text>` +
      `<text x="230" y="146" font-size="12" font-weight="600" fill="#0369a1" fill-opacity="0.065" letter-spacing="2">ANANTA LABS INDIA  •  ${report.reportId}</text>` +
      `</g></svg>`
  );

  const signalPills =
    report.detectedAiSignals.length > 0
      ? report.detectedAiSignals
          .map((s) => `<span class="pill pill-warn">${escHtml(s)}</span>`)
          .join("")
      : `<span class="pill pill-ok">No strong AI pattern signals detected</span>`;

  const matchedRows =
    report.matchedPassages.length > 0
      ? report.matchedPassages
          .map((m, idx) => {
            const isReworded = m.type === "reworded";
            const typeBadge = isReworded
              ? `<span class="score-chip chip-mixed">REWORDED</span>`
              : `<span class="score-chip chip-ai">COPIED</span>`;
            return `
          <tr>
            <td style="width:36px;color:#64748b;font-weight:600;">${idx + 1}</td>
            <td>${escHtml(m.sentence)}</td>
            <td style="width:94px;text-align:center;">${typeBadge}</td>
            <td style="width:140px;font-weight:600;color:#0f172a;">${escHtml(m.source)}</td>
            <td style="width:72px;text-align:right;font-weight:700;color:${isReworded ? "#b45309" : "#b91c1c"};">${Math.round(m.score * 100)}%</td>
          </tr>`;
          })
          .join("")
      : "";

  const highlightedProse = report.sentenceBreakdown
    .map((s) => {
      const cls =
        s.label === "likely_ai" ? "hl-ai" : s.label === "mixed" ? "hl-mixed" : "hl-human";
      const tip =
        s.signals.length > 0
          ? `AI ${s.aiScore}% — ${s.signals.join(", ")}`
          : `AI ${s.aiScore}% — natural phrasing`;
      return `<span class="${cls}" title="${escHtml(tip)}">${escHtml(s.text)}</span>`;
    })
    .join(" ");

  const flaggedSentences = report.sentenceBreakdown
    .filter((s) => s.label !== "human")
    .sort((a, b) => b.aiScore - a.aiScore)
    .slice(0, 25);

  const flaggedRows = flaggedSentences
    .map(
      (s) => `
      <tr>
        <td style="width:44px;color:#64748b;font-weight:600;">#${s.index}</td>
        <td>${escHtml(s.text)}</td>
        <td style="width:165px;font-size:11px;color:#475569;">${escHtml(s.signals.join(", ") || "Uniform rhythm")}</td>
        <td style="width:74px;text-align:right;">
          <span class="score-chip ${s.label === "likely_ai" ? "chip-ai" : "chip-mixed"}">${s.aiScore}%</span>
        </td>
      </tr>`
    )
    .join("");

  const postCleanBanner = report.postCleanSummary
    ? `
    <div class="integrity-bar">
      <strong>Post-Cleaning Verification:</strong>
      <span>Rewritten Blocks: <b>${report.postCleanSummary.rewrittenBlocks}/${report.postCleanSummary.totalProseBlocks}</b> (${report.postCleanSummary.coveragePct}%)</span>
      <span>•</span>
      <span>Tables, Diagrams &amp; Equations: <b>100% Locked</b></span>
      <span>•</span>
      <span>${
        report.postCleanSummary.allIntegrityChecksPassed
          ? "<b>All Citations &amp; Tokens Intact</b>"
          : `${report.postCleanSummary.fallbackOriginalBlocks} block(s) kept original for safety`
      }</span>
    </div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escHtml(report.title)} — Chetak AI &amp; Plagiarism Report</title>
<style>
  * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  body {
    margin: 0;
    padding: 0;
    font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif;
    background: #eef2f7;
    color: #0f172a;
    line-height: 1.5;
  }
  .toolbar {
    position: sticky;
    top: 0;
    z-index: 50;
    background: #0b1222;
    color: #f8fafc;
    padding: 12px 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    border-bottom: 1px solid #1e293b;
  }
  .toolbar-meta { font-size: 13px; color: #cbd5e1; }
  .toolbar-meta strong { color: #38bdf8; }
  .toolbar-actions { display: flex; gap: 10px; }
  .btn {
    border: none;
    border-radius: 8px;
    padding: 8px 14px;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    transition: opacity 0.15s;
  }
  .btn:hover { opacity: 0.9; }
  .btn-pdf { background: #0ea5e9; color: #062133; }
  .btn-html { background: #10b981; color: #052e1e; }

  .page {
    position: relative;
    max-width: 900px;
    margin: 24px auto;
    background: #ffffff;
    border: 1px solid #cbd5e1;
    border-radius: 12px;
    padding: 36px 42px;
    box-shadow: 0 18px 40px rgba(15, 23, 42, 0.12);
    overflow: hidden;
  }
  .watermark-repeat {
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 1;
    background-image: url("data:image/svg+xml,${watermarkSvg}");
    background-repeat: repeat;
  }
  .watermark-center-logo {
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%) rotate(-18deg);
    width: 360px;
    opacity: 0.055;
    pointer-events: none;
    z-index: 1;
  }
  .content { position: relative; z-index: 2; }

  .letterhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding-bottom: 18px;
    border-bottom: 3px solid #0369a1;
    margin-bottom: 22px;
  }
  .brand-left { display: flex; flex-direction: column; gap: 4px; }
  .brand-left img { height: 42px; width: auto; max-width: 190px; object-fit: contain; background: #0b1222; padding: 6px 10px; border-radius: 8px; }
  .brand-tag { font-size: 11px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: #0369a1; margin-top: 4px; }
  .brand-right { display: flex; align-items: center; gap: 12px; text-align: right; }
  .brand-right img { height: 44px; width: 44px; object-fit: cover; border-radius: 8px; border: 1px solid #cbd5e1; }
  .report-id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; font-weight: 700; color: #0f172a; background: #e0f2fe; border: 1px solid #7dd3fc; padding: 3px 8px; border-radius: 6px; display: inline-block; }
  .report-date { font-size: 11px; color: #475569; margin-top: 3px; }

  .doc-meta {
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 10px;
    padding: 14px 16px;
    margin-bottom: 20px;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 12px;
  }
  .doc-title { font-size: 17px; font-weight: 700; color: #0f172a; margin: 0 0 2px; }
  .doc-sub { font-size: 12px; color: #475569; }
  .mode-badge {
    align-self: flex-start;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    padding: 4px 10px;
    border-radius: 999px;
    background: #0f172a;
    color: #38bdf8;
  }

  .score-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
    margin-bottom: 18px;
  }
  .score-card {
    border: 1.5px solid #cbd5e1;
    border-radius: 12px;
    padding: 18px 20px;
    background: rgba(255, 255, 255, 0.94);
  }
  .score-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #475569; }
  .score-big { font-size: 42px; font-weight: 800; line-height: 1.05; margin: 6px 0 4px; }
  .score-sub { font-size: 12.5px; color: #334155; font-weight: 600; margin-bottom: 10px; }
  .verdict-pill {
    display: inline-block;
    font-size: 11px;
    font-weight: 700;
    padding: 3px 10px;
    border-radius: 999px;
    margin-bottom: 10px;
  }
  .bar-track { height: 10px; border-radius: 999px; background: #e2e8f0; overflow: hidden; margin-bottom: 10px; }
  .bar-fill { height: 100%; border-radius: 999px; }
  .metric-row { display: flex; flex-wrap: wrap; gap: 10px; font-size: 11.5px; color: #475569; }
  .metric-row b { color: #0f172a; }

  .integrity-bar {
    background: #ecfdf5;
    border: 1px solid #6ee7b7;
    color: #065f46;
    border-radius: 8px;
    padding: 10px 14px;
    font-size: 12px;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 18px;
  }

  .summary-box {
    background: #f0f9ff;
    border-left: 4px solid #0284c7;
    border-radius: 6px;
    padding: 12px 16px;
    font-size: 13px;
    color: #0c4a6e;
    margin-bottom: 20px;
  }

  h2.section-title {
    font-size: 14px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #0f172a;
    border-bottom: 1.5px solid #e2e8f0;
    padding-bottom: 6px;
    margin: 22px 0 12px;
  }
  .pills { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; }
  .pill { font-size: 11px; font-weight: 600; padding: 3px 9px; border-radius: 999px; }
  .pill-warn { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
  .pill-ok { background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; }

  .stats-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 10px;
    margin-bottom: 18px;
  }
  .stat-tile {
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
    padding: 10px 12px;
    text-align: center;
  }
  .stat-num { font-size: 18px; font-weight: 800; color: #0f172a; }
  .stat-lbl { font-size: 10.5px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; }

  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 14px; }
  th { background: #0f172a; color: #f8fafc; text-align: left; padding: 8px 10px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; }
  td { border-bottom: 1px solid #e2e8f0; padding: 8px 10px; vertical-align: top; }
  tr:nth-child(even) td { background: rgba(248, 250, 252, 0.75); }

  .score-chip { font-size: 11px; font-weight: 700; padding: 2px 7px; border-radius: 999px; }
  .chip-ai { background: #fee2e2; color: #b91c1c; }
  .chip-mixed { background: #fef3c7; color: #b45309; }

  .legend { display: flex; gap: 14px; font-size: 11.5px; margin-bottom: 10px; color: #334155; }
  .dot { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 4px; vertical-align: middle; }
  .prose-highlight {
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
    padding: 14px 16px;
    font-size: 12.5px;
    line-height: 1.75;
    margin-bottom: 14px;
  }
  .hl-human { background: #dcfce7; padding: 1px 2px; border-radius: 3px; }
  .hl-mixed { background: #fef9c3; padding: 1px 2px; border-radius: 3px; }
  .hl-ai { background: #fee2e2; padding: 1px 2px; border-radius: 3px; }

  .empty-pass {
    background: #ecfdf5;
    border: 1px solid #a7f3d0;
    color: #065f46;
    border-radius: 8px;
    padding: 10px 14px;
    font-size: 12.5px;
    font-weight: 600;
  }

  .stamp-footer {
    margin-top: 28px;
    padding-top: 14px;
    border-top: 2px solid #cbd5e1;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    font-size: 11px;
    color: #475569;
  }
  .seal {
    border: 2px solid #0369a1;
    color: #0369a1;
    padding: 6px 12px;
    border-radius: 8px;
    font-weight: 800;
    font-size: 10.5px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    white-space: nowrap;
  }

  @media print {
    body { background: #ffffff; }
    .toolbar { display: none !important; }
    .page {
      margin: 0;
      border: none;
      border-radius: 0;
      box-shadow: none;
      max-width: 100%;
      padding: 18px 22px;
    }
    .score-card, table tr, .integrity-bar, .summary-box { break-inside: avoid; }
    @page { size: A4; margin: 10mm; }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-meta">
      <strong>Chetak AI Official Report</strong> &nbsp;|&nbsp; ${escHtml(report.reportId)} &nbsp;|&nbsp;
      AI Content: <strong>${report.aiContentPct}%</strong> &nbsp;|&nbsp;
      Plagiarism Similarity: <strong>${report.plagiarismSimilarityPct}%</strong>
    </div>
    <div class="toolbar-actions">
      <button class="btn btn-pdf" onclick="window.print()">Save / Print Official PDF</button>
      <button class="btn btn-html" onclick="downloadSelf()">Download HTML Report</button>
    </div>
  </div>

  <div class="watermark-repeat"></div>
  <img src="${escHtml(chetakLogoSrc)}" alt="" class="watermark-center-logo" />

  <div class="page">
    <div class="content">
      <header class="letterhead">
        <div class="brand-left">
          <img src="${escHtml(chetakLogoSrc)}" alt="Chetak AI" />
          <span class="brand-tag">Chetak 1.2 Originality &amp; AI Verification Report</span>
        </div>
        <div class="brand-right">
          <div>
            <div class="report-id">${escHtml(report.reportId)}</div>
            <div class="report-date">Generated: ${escHtml(generatedFormatted)}</div>
            <div class="report-date">Ananta Labs India</div>
          </div>
          <img src="${escHtml(anantaLogoSrc)}" alt="Ananta Labs India" />
        </div>
      </header>

      <div class="doc-meta">
        <div>
          <h1 class="doc-title">${escHtml(report.title)}</h1>
          <div class="doc-sub">
            Words: <b>${report.documentStats.totalWords.toLocaleString()}</b> &nbsp;•&nbsp;
            Sentences: <b>${report.documentStats.totalSentences}</b> &nbsp;•&nbsp;
            Prose Blocks: <b>${report.documentStats.proseBlocks}</b>
          </div>
        </div>
        <div class="mode-badge">
          ${report.mode === "post_cleaning_audit" ? "Post-Cleaning Verification" : "Standalone AI &amp; Plagiarism Check"}
        </div>
      </div>

      <div class="score-grid">
        <div class="score-card" style="border-color:${aiTone.border};">
          <div class="score-label">AI Content Estimate</div>
          <div class="score-big" style="color:${aiTone.color};">${report.aiContentPct}%</div>
          <div class="score-sub">${report.humanContentPct}% Estimated Human-Written</div>
          <span class="verdict-pill" style="background:${aiTone.bg};border:1px solid ${aiTone.border};color:${aiTone.color};">
            ${escHtml(report.aiVerdict)}
          </span>
          <div class="bar-track">
            <div class="bar-fill" style="width:${report.aiContentPct}%;background:${aiTone.color};"></div>
          </div>
          <div class="metric-row">
            <span>Avg Sentence: <b>${report.documentStats.avgSentenceWords}w</b></span>
            <span>Burstiness CV: <b>${report.documentStats.burstinessCv}</b></span>
            <span>Comma Lists: <b>${report.documentStats.commaListRatioPct}%</b></span>
          </div>
        </div>

        <div class="score-card" style="border-color:${plagTone.border};">
          <div class="score-label">Plagiarism Similarity (Separate Check)</div>
          <div class="score-big" style="color:${plagTone.color};">${report.plagiarismSimilarityPct}%</div>
          <div class="score-sub">${report.originalityPct}% Original Content</div>
          <span class="verdict-pill" style="background:${plagTone.bg};border:1px solid ${plagTone.border};color:${plagTone.color};">
            ${report.plagiarismSimilarityPct <= 5 ? "Low Similarity" : report.plagiarismSimilarityPct <= 15 ? "Moderate Similarity" : "Elevated Similarity"}
          </span>
          <div class="bar-track">
            <div class="bar-fill" style="width:${report.plagiarismSimilarityPct}%;background:${plagTone.color};"></div>
          </div>
          <div class="metric-row">
            <span>Max Match: <b>${report.maxConsecutiveMatch}w</b></span>
            <span>Mode: <b>${report.meaningCheckEnabled ? "Meaning Check: Active (Semantic)" : "Exact 5-Gram Check"}</b></span>
            ${
              report.matchedPassages.length > 0
                ? `<span>Copied: <b>${report.copiedMatchesCount ?? report.matchedPassages.length}</b></span>
                   <span>Reworded: <b>${report.rewordedMatchesCount ?? 0}</b></span>`
                : `<span>Matched Sentences: <b>0</b></span>`
            }
          </div>
        </div>
      </div>

      ${postCleanBanner}

      <div class="summary-box">
        <strong>Forensic Summary:</strong> ${escHtml(report.forensicSummary)}
      </div>

      <h2 class="section-title">Detected AI Writing Signals</h2>
      <div class="pills">${signalPills}</div>

      <div class="stats-grid">
        <div class="stat-tile"><div class="stat-num">${report.documentStats.tablesCount}</div><div class="stat-lbl">Tables Locked</div></div>
        <div class="stat-tile"><div class="stat-num">${report.documentStats.figuresCount}</div><div class="stat-lbl">Diagrams &amp; Figures</div></div>
        <div class="stat-tile"><div class="stat-num">${report.documentStats.equationsCount}</div><div class="stat-lbl">Equations Locked</div></div>
        <div class="stat-tile"><div class="stat-num">${report.documentStats.referencesCount}</div><div class="stat-lbl">References Locked</div></div>
      </div>

      <h2 class="section-title">Plagiarism &amp; Similarity Findings (Separate Report)</h2>
      <p style="font-size:12px;color:#475569;margin:0 0 10px;"><b>Comparison Scope:</b> ${escHtml(report.plagiarismScope)}</p>
      ${
        originalityReport
          ? `<div class="stats-grid" style="grid-template-columns:repeat(6,1fr);margin-bottom:12px;">
              <div class="stat-tile"><div class="stat-num">${originalityReport.scores.overallSimilarityPct}%</div><div class="stat-lbl">Overall (Dedup)</div></div>
              <div class="stat-tile"><div class="stat-num">${originalityReport.scores.exactMatchPct}%</div><div class="stat-lbl">Exact Match</div></div>
              <div class="stat-tile"><div class="stat-num">${originalityReport.scores.fuzzyMatchPct}%</div><div class="stat-lbl">Fuzzy Match</div></div>
              <div class="stat-tile"><div class="stat-num">${originalityReport.scores.semanticSimilarityPct}%</div><div class="stat-lbl">Semantic</div></div>
              <div class="stat-tile"><div class="stat-num">${originalityReport.scores.citationCoveragePct}%</div><div class="stat-lbl">Citations</div></div>
              <div class="stat-tile"><div class="stat-num">${originalityReport.scores.sourceAttributionCoveragePct}%</div><div class="stat-lbl">Attribution</div></div>
            </div>
            ${
              originalityReport.sources.length > 0
                ? `<table style="margin-bottom:12px;">
                    <thead><tr><th>#</th><th>Matched Academic / Public Source</th><th>Type</th><th>DOI / Link</th><th style="text-align:right;">Matches</th></tr></thead>
                    <tbody>${originalityReport.sources
                      .slice(0, 20)
                      .map(
                        (s, i) => `<tr>
                          <td style="width:36px;color:#64748b;font-weight:600;">[${i + 1}]</td>
                          <td><b>${escHtml(s.sourceTitle)}</b>${s.sourceAuthor ? `<br/><span style="font-size:10px;color:#64748b;">${escHtml(s.sourceAuthor)}${s.year ? ` (${s.year})` : ""}</span>` : ""}</td>
                          <td style="width:82px;font-size:10px;text-transform:uppercase;">${escHtml(s.sourceType || "source")}</td>
                          <td style="width:155px;font-size:10px;word-break:break-all;">${s.sourceUrl ? `<a href="${escHtml(s.sourceUrl)}" style="color:#0369a1;">${escHtml(s.doi || s.sourceUrl.slice(0, 38))}</a>` : escHtml(s.doi || "—")}</td>
                          <td style="width:74px;text-align:right;font-weight:700;">${s.matchCount} (${Math.round(s.maxSimilarity * 100)}%)</td>
                        </tr>`
                      )
                      .join("")}</tbody>
                  </table>`
                : ""
            }
            ${
              originalityReport.warnings.length > 0
                ? `<p style="font-size:11px;color:#b45309;margin:0 0 10px;"><b>Coverage notes:</b> ${originalityReport.warnings.map((w) => escHtml(w)).join(" • ")}</p>`
                : ""
            }`
          : ""
      }
      ${
        report.matchedPassages.length > 0
          ? `<table>
              <thead><tr><th>#</th><th>Matched Sentence</th><th style="text-align:center;">Type</th><th>Source</th><th style="text-align:right;">Score</th></tr></thead>
              <tbody>${matchedRows}</tbody>
            </table>`
          : `<div class="empty-pass">Zero matched plagiarized sentences detected within the checked scope.</div>`
      }

      <h2 class="section-title">Sentence-by-Sentence AI Signal Map</h2>
      ${
        report.sentenceBreakdown.length < report.documentStats.totalSentences
          ? `<p style="font-size:11px;color:#64748b;margin:0 0 8px;">Showing first <b>${report.sentenceBreakdown.length}</b> of <b>${report.documentStats.totalSentences}</b> eligible sentences for print readability.</p>`
          : ""
      }
      <div class="legend">
        <span><i class="dot" style="background:#dcfce7;border:1px solid #86efac;"></i>Likely Human (&lt;30%)</span>
        <span><i class="dot" style="background:#fef9c3;border:1px solid #fde047;"></i>Mixed Signals (30–59%)</span>
        <span><i class="dot" style="background:#fee2e2;border:1px solid #fca5a5;"></i>Likely AI (&ge;60%)</span>
      </div>
      <div class="prose-highlight">${highlightedProse || "<em>No eligible prose sentences found.</em>"}</div>

      ${
        flaggedSentences.length > 0
          ? `<table>
              <thead><tr><th>Sent</th><th>Flagged Sentence</th><th>Triggered Signals</th><th style="text-align:right;">AI %</th></tr></thead>
              <tbody>${flaggedRows}</tbody>
            </table>`
          : ""
      }

      <footer class="stamp-footer">
        <div>
          <strong>Verified by Chetak AI &bull; Ananta Labs India</strong><br />
          Report ID: ${escHtml(report.reportId)} &bull; Generated: ${escHtml(generatedFormatted)}<br />
          <em>Note: AI content percentages are probabilistic writing-pattern estimates (sentence rhythm, list density, phrasing cues), not legal proof of authorship.</em>
        </div>
        <div class="seal">Chetak Original Verified</div>
      </footer>
    </div>
  </div>

<script>
  function downloadSelf() {
    var html = "<!DOCTYPE html>\\n" + document.documentElement.outerHTML;
    var blob = new Blob([html], { type: "text/html;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = ${JSON.stringify(downloadFileName)};
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
</script>
</body>
</html>`;
}
