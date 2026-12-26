"use client";

import React, { useMemo, useState } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { Check, Copy, Download, Image as ImageIcon } from "lucide-react";

interface ChetakMarkdownProps {
  content: string;
}

function cleanKatexExpression(tex: string): string {
  return tex
    .trim()
    .replace(/\\mbox\{([^}]*)\}/g, "\\text{$1}")
    .replace(/\\ttbl\[[^\]]*\]/g, "")
    .replace(/\\(?:tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)\b/g, "")
    .replace(/\\begin\{center\}|\\end\{center\}/g, "");
}

const KATEX_CACHE = new Map<string, string>();
const MAX_KATEX_CACHE = 600;

function renderKatex(tex: string, displayMode: boolean): string {
  const cleaned = cleanKatexExpression(tex);
  const cacheKey = `${displayMode ? "D" : "I"}:${cleaned}`;
  const cached = KATEX_CACHE.get(cacheKey);
  if (cached !== undefined) return cached;
  try {
    const html = katex.renderToString(cleaned, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
    if (KATEX_CACHE.size >= MAX_KATEX_CACHE) {
      const oldestKey = KATEX_CACHE.keys().next().value;
      if (oldestKey !== undefined) KATEX_CACHE.delete(oldestKey);
    }
    KATEX_CACHE.set(cacheKey, html);
    return html;
  } catch {
    return tex;
  }
}

function sanitizeSvgMarkup(raw: string): string | null {
  const trimmed = raw.trim();
  const svgStart = trimmed.indexOf("<svg");
  const svgEnd = trimmed.lastIndexOf("</svg>");
  if (svgStart === -1 || svgEnd === -1) return null;
  const extracted = trimmed.slice(svgStart, svgEnd + 6);
  const cleaned = extracted
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript\s*:/gi, "");
  return cleaned;
}

function ScientificSvgFigure({ svgCode, index }: { svgCode: string; index: number }) {
  const [copied, setCopied] = useState(false);
  const sanitized = sanitizeSvgMarkup(svgCode);

  if (!sanitized) {
    return <CodeBlock language="svg" code={svgCode} />;
  }

  const handleDownload = () => {
    try {
      const blob = new Blob([sanitized], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Figure_${index}.svg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      // ignore download errors
    }
  };

  const handleDownloadPng = () => {
    try {
      let svg = sanitized;
      if (!/\bxmlns=/.test(svg)) {
        svg = svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
      }
      let width = 760;
      let height = 400;
      const vbMatch = svg.match(/viewBox\s*=\s*["']\s*[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
      if (vbMatch) {
        width = Math.max(240, Math.round(Number(vbMatch[1]) || 760));
        height = Math.max(140, Math.round(Number(vbMatch[2]) || 400));
      }
      if (!/\bwidth=/.test(svg.slice(0, 220))) {
        svg = svg.replace("<svg", `<svg width="${width}" height="${height}"`);
      }
      const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const scale = 2;
        const canvas = document.createElement("canvas");
        canvas.width = width * scale;
        canvas.height = height * scale;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.fillStyle = "#FFFFFF";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.scale(scale, scale);
          ctx.drawImage(img, 0, 0, width, height);
          const pngUrl = canvas.toDataURL("image/png");
          const a = document.createElement("a");
          a.href = pngUrl;
          a.download = `Figure_${index}.png`;
          document.body.appendChild(a);
          a.click();
          a.remove();
        }
        URL.revokeObjectURL(url);
      };
      img.onerror = () => URL.revokeObjectURL(url);
      img.src = url;
    } catch {
      // ignore png errors
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(sanitized);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <figure className="my-4 rounded-xl overflow-hidden border border-sky-500/30 bg-[#070B14] shadow-lg">
      <div className="flex items-center justify-between px-3.5 py-2 bg-slate-900/90 border-b border-slate-800 text-xs text-slate-300">
        <span className="inline-flex items-center gap-1.5 font-mono uppercase tracking-wider text-[11px] text-sky-400">
          <ImageIcon className="w-3.5 h-3.5" />
          Chetak 1.2 Scientific Figure
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 text-slate-300 hover:text-white transition px-2 py-0.5 rounded hover:bg-slate-800"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-400">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy SVG</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleDownloadPng}
            className="inline-flex items-center gap-1 text-emerald-300 hover:text-white transition px-2 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30"
          >
            <Download className="w-3.5 h-3.5" />
            <span>PNG</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1 text-sky-300 hover:text-white transition px-2 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30"
          >
            <Download className="w-3.5 h-3.5" />
            <span>SVG</span>
          </button>
        </div>
      </div>
      <div className="p-4 bg-white flex items-center justify-center overflow-x-auto">
        <div
          className="w-full max-w-[760px] [&>svg]:w-full [&>svg]:h-auto [&>svg]:max-h-[460px] [&>svg]:mx-auto"
          dangerouslySetInnerHTML={{ __html: sanitized }}
        />
      </div>
    </figure>
  );
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="my-3 rounded-xl overflow-hidden border border-slate-700/80 bg-[#070B14] shadow-lg">
      <div className="flex items-center justify-between px-3.5 py-2 bg-slate-900/90 border-b border-slate-800 text-xs text-slate-400">
        <span className="font-mono uppercase tracking-wider text-[11px] text-sky-400">
          {language || "code"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition px-2 py-0.5 rounded hover:bg-slate-800"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-emerald-400">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Copy code</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-4 overflow-x-auto text-[13px] leading-relaxed font-mono text-slate-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

const EPISTEMIC_STYLES: Record<string, string> = {
  "[VERIFIED FACT]": "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  "[THEORETICAL INTERPRETATION]": "bg-sky-500/15 text-sky-300 border-sky-500/30",
  "[EXPLORATORY HYPOTHESIS]": "bg-amber-500/15 text-amber-300 border-amber-500/30",
  "[REPORTED LITERATURE GAP]": "bg-rose-500/15 text-rose-300 border-rose-500/30",
  "[AI-INFERRED RESEARCH OPPORTUNITY]": "bg-violet-500/15 text-violet-300 border-violet-500/30",
};

function looksLikeCurrencyOrProse(inner: string): boolean {
  const s = inner.trim();
  if (!s) return true;
  if (/^\s|\s$/.test(inner)) return true;
  const hasMathSyntax = /[\\^_=+\-*/{}()<>|]/.test(s);
  if (hasMathSyntax) return false;
  // Plain currency amount like "2,500 USD", "100 or 200", "50 to 100"
  if (/^\d[\d,.\s]*(?:USD|INR|EUR|GBP|CAD|AUD|billion|million|thousand|crore|lakh|per\b|\bor\b|\bto\b|\band\b|\bfor\b)?/i.test(s) && /[a-zA-Z]{2,}/.test(s)) {
    return true;
  }
  // Multiple plain words with no math operators
  if (s.split(/\s+/).length >= 3 && /^[A-Za-z0-9,.;:'"\s%]+$/.test(s)) {
    return true;
  }
  return false;
}

function splitMarkdownTableRow(row: string): string[] {
  const trimmed = row.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  const cells: string[] = [];
  let buf = "";
  let inMath = false;
  let inCode = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    const next = trimmed[i + 1];
    if (ch === "\\" && next === "|") {
      buf += "|";
      i++;
      continue;
    }
    if (ch === "`" && !inMath) {
      inCode = !inCode;
      buf += ch;
      continue;
    }
    if (ch === "$" && !inCode) {
      inMath = !inMath;
      buf += ch;
      continue;
    }
    if (ch === "|" && !inMath && !inCode) {
      cells.push(buf.trim());
      buf = "";
      continue;
    }
    buf += ch;
  }
  cells.push(buf.trim());
  return cells;
}

function renderInline(text: string): React.ReactNode[] {
  // Tokenize inline math \(...\), $...$, markdown links [label](url), epistemic tags, **bold**, `code`, *italic*, and bare https:// URLs
  const pattern =
    /(\\\([\s\S]+?\\\)|(?<!\$)\$(?!\$|\s)[^$\n]*?(?<!\$|\s)\$(?!\$)|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\[(?:VERIFIED FACT|THEORETICAL INTERPRETATION|EXPLORATORY HYPOTHESIS|REPORTED LITERATURE GAP|AI-INFERRED RESEARCH OPPORTUNITY)\]|\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|https?:\/\/[^\s<>)]+)/g;

  const parts = text.split(pattern);
  return parts.map((part, idx) => {
    if (!part) return null;

    const mdLinkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (mdLinkMatch) {
      return (
        <a
          key={idx}
          href={mdLinkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sky-400 hover:text-sky-300 underline decoration-sky-500/40 underline-offset-2 break-words transition"
        >
          {mdLinkMatch[1]}
        </a>
      );
    }

    if (/^https?:\/\//.test(part)) {
      const cleanUrl = part.replace(/[.,;]+$/, "");
      const trailing = part.slice(cleanUrl.length);
      return (
        <React.Fragment key={idx}>
          <a
            href={cleanUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sky-400 hover:text-sky-300 underline decoration-sky-500/40 underline-offset-2 break-all transition"
          >
            {cleanUrl}
          </a>
          {trailing}
        </React.Fragment>
      );
    }

    if (EPISTEMIC_STYLES[part]) {
      return (
        <span
          key={idx}
          className={`inline-block mx-0.5 px-1.5 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wide rounded border align-middle ${EPISTEMIC_STYLES[part]}`}
        >
          {part.slice(1, -1)}
        </span>
      );
    }

    if (part.startsWith("\\(") && part.endsWith("\\)")) {
      return (
        <span
          key={idx}
          className="inline-block align-middle mx-0.5"
          dangerouslySetInnerHTML={{ __html: renderKatex(part.slice(2, -2), false) }}
        />
      );
    }

    if (part.startsWith("$") && part.endsWith("$") && part.length > 2) {
      const inner = part.slice(1, -1);
      if (looksLikeCurrencyOrProse(inner)) {
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      }
      return (
        <span
          key={idx}
          className="inline-block align-middle mx-0.5"
          dangerouslySetInnerHTML={{ __html: renderKatex(inner, false) }}
        />
      );
    }

    if (part.startsWith("**") && part.endsWith("**")) {
      const inner = part.slice(2, -2);
      if (EPISTEMIC_STYLES[inner]) {
        return (
          <span
            key={idx}
            className={`inline-block mx-0.5 px-1.5 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wide rounded border align-middle ${EPISTEMIC_STYLES[inner]}`}
          >
            {inner.slice(1, -1)}
          </span>
        );
      }
      // Recursively render math or inline code inside **bold** spans
      const hasNestedMathOrCode = /\$|\\\(|`/.test(inner);
      return (
        <strong key={idx} className="font-semibold text-white">
          {hasNestedMathOrCode ? renderInline(inner) : inner}
        </strong>
      );
    }

    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 mx-0.5 rounded bg-slate-800/90 border border-slate-700/70 text-sky-300 font-mono text-[13px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    if (part.startsWith("*") && part.endsWith("*")) {
      return (
        <em key={idx} className="italic text-slate-200">
          {part.slice(1, -1)}
        </em>
      );
    }

    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

const ChetakMarkdown = React.memo(function ChetakMarkdown({ content }: ChetakMarkdownProps) {
  const elements = useMemo(() => {
    const normalized = (content || "").replace(/\r\n/g, "\n");
    const lines = normalized.split("\n");
    const elements: React.ReactNode[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Fenced code blocks (with native scientific SVG figure rendering)
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeBuf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeBuf.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      const rawCode = codeBuf.join("\n");
      if (lang.toLowerCase() === "svg" || (lang.toLowerCase() === "xml" && rawCode.trim().startsWith("<svg"))) {
        elements.push(<ScientificSvgFigure key={`svg-${i}`} svgCode={rawCode} index={elements.length + 1} />);
      } else {
        elements.push(<CodeBlock key={`code-${i}`} language={lang} code={rawCode} />);
      }
      continue;
    }

    // Block math $$...$$ or \[...\] (with optional trailing equation number like (2) or (3a))
    if (trimmed.startsWith("$$") || trimmed.startsWith("\\[")) {
      const isBracket = trimmed.startsWith("\\[");
      const closeDelim = isBracket ? "\\]" : "$$";
      const openLen = 2;

      const singleMatch = isBracket
        ? trimmed.match(/^\\\[(.+?)\\\]\s*(\(\d+(?:\.\d+)?[a-z]?\))?$/)
        : trimmed.match(/^\$\$(.+?)\$\$\s*(\(\d+(?:\.\d+)?[a-z]?\))?$/);

      if (singleMatch) {
        const tex = singleMatch[1];
        const eqNum = singleMatch[2];
        elements.push(
          <div
            key={`math-${i}`}
            className="my-3 py-2.5 px-4 rounded-xl bg-slate-900/70 border border-slate-800 overflow-x-auto flex items-center gap-3 text-sky-100"
          >
            <div
              className="flex-1 text-center min-w-0"
              dangerouslySetInnerHTML={{ __html: renderKatex(tex, true) }}
            />
            {eqNum && (
              <span className="shrink-0 font-mono text-xs text-slate-400">{eqNum}</span>
            )}
          </div>
        );
        i++;
        continue;
      }

      const mathLines: string[] = [trimmed.slice(openLen)];
      let eqNum: string | undefined;
      i++;
      while (i < lines.length) {
        const curTrim = lines[i].trim();
        const closeIdx = curTrim.indexOf(closeDelim);
        if (closeIdx !== -1) {
          const beforeClose = curTrim.slice(0, closeIdx);
          const afterClose = curTrim.slice(closeIdx + closeDelim.length).trim();
          if (beforeClose) mathLines.push(beforeClose);
          const numMatch = afterClose.match(/^\(\d+(?:\.\d+)?[a-z]?\)$/);
          if (numMatch) eqNum = numMatch[0];
          i++;
          break;
        }
        mathLines.push(lines[i]);
        i++;
      }
      elements.push(
        <div
          key={`mathblk-${i}`}
          className="my-3 py-2.5 px-4 rounded-xl bg-slate-900/70 border border-slate-800 overflow-x-auto flex items-center gap-3 text-sky-100"
        >
          <div
            className="flex-1 text-center min-w-0"
            dangerouslySetInnerHTML={{ __html: renderKatex(mathLines.join("\n"), true) }}
          />
          {eqNum && (
            <span className="shrink-0 font-mono text-xs text-slate-400">{eqNum}</span>
          )}
        </div>
      );
      continue;
    }

    // Markdown table
    if (trimmed.startsWith("|") && i + 1 < lines.length && /^\|[\s\-:|]+\|$/.test(lines[i + 1].trim())) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        tableLines.push(lines[i].trim());
        i++;
      }
      const headers = splitMarkdownTableRow(tableLines[0]);
      const bodyRows = tableLines.slice(2).map((row) => splitMarkdownTableRow(row));

      elements.push(
        <div key={`tbl-${i}`} className="my-4 overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-800/80 border-b border-slate-700">
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="px-3.5 py-2.5 font-semibold text-sky-200 whitespace-nowrap">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-slate-800/40 transition-colors">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-3.5 py-2 text-slate-300">
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (!trimmed) {
      i++;
      continue;
    }

    // Embedded Markdown Images ![caption](data:image/... or blob:...) — preserve uploaded .docx/PDF figures cleanly
    const imgLineMatch = trimmed.match(/^!\[([^\]]*)\]\(((?:data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]+|blob:[^\s)]+))\)$/);
    if (imgLineMatch) {
      const caption = imgLineMatch[1] || "Document Figure";
      const src = imgLineMatch[2];
      elements.push(
        <figure
          key={`img-${i}`}
          className="my-4 rounded-xl overflow-hidden border border-slate-700/80 bg-white p-3 shadow-md text-center"
        >
          <img
            src={src}
            alt={caption}
            className="max-w-full max-h-[480px] mx-auto object-contain rounded"
          />
          {caption && (
            <figcaption className="mt-2 text-xs text-slate-600 font-medium">{caption}</figcaption>
          )}
        </figure>
      );
      i++;
      continue;
    }

    if (trimmed === "---" || trimmed === "***") {
      elements.push(<hr key={`hr-${i}`} className="my-4 border-slate-800" />);
      i++;
      continue;
    }

    if (trimmed.startsWith("#### ")) {
      elements.push(
        <h4 key={`h4-${i}`} className="mt-3.5 mb-1.5 text-[15px] font-semibold text-sky-200">
          {renderInline(trimmed.slice(5))}
        </h4>
      );
      i++;
      continue;
    }

    if (trimmed.startsWith("### ")) {
      elements.push(
        <h3 key={`h3-${i}`} className="mt-4 mb-2 text-base font-semibold text-sky-300">
          {renderInline(trimmed.slice(4))}
        </h3>
      );
      i++;
      continue;
    }

    if (trimmed.startsWith("## ")) {
      elements.push(
        <h2 key={`h2-${i}`} className="mt-5 mb-2.5 text-lg font-bold text-white border-b border-slate-800 pb-1">
          {renderInline(trimmed.slice(3))}
        </h2>
      );
      i++;
      continue;
    }

    if (trimmed.startsWith("# ")) {
      elements.push(
        <h1 key={`h1-${i}`} className="mt-5 mb-3 text-xl font-bold text-white">
          {renderInline(trimmed.slice(2))}
        </h1>
      );
      i++;
      continue;
    }

    if (trimmed.startsWith("> ")) {
      elements.push(
        <blockquote
          key={`bq-${i}`}
          className="my-3 pl-4 border-l-2 border-sky-500/60 text-slate-300 italic bg-slate-900/40 py-2 pr-3 rounded-r-lg"
        >
          {renderInline(trimmed.slice(2))}
        </blockquote>
      );
      i++;
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const listItems: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        listItems.push(lines[i].trim().replace(/^[-*]\s+/, ""));
        i++;
      }
      elements.push(
        <ul key={`ul-${i}`} className="my-2.5 space-y-1.5 list-disc pl-5 text-slate-200">
          {listItems.map((li, lIdx) => (
            <li key={lIdx} className="leading-relaxed">
              {renderInline(li)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const startNum = parseInt(trimmed.match(/^(\d+)\.\s+/)?.[1] || "1", 10);
      const listItems: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        listItems.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      elements.push(
        <ol key={`ol-${i}`} start={startNum} className="my-2.5 space-y-1.5 list-decimal pl-5 text-slate-200">
          {listItems.map((li, lIdx) => (
            <li key={lIdx} className="leading-relaxed">
              {renderInline(li)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    elements.push(
      <p key={`p-${i}`} className="my-2 leading-7 text-slate-200">
        {renderInline(trimmed)}
      </p>
    );
    i++;
  }
    return elements;
  }, [content]);

  return (
    <div className="chetak-markdown text-[14px] sm:text-[15px] max-w-full overflow-x-hidden break-words [&_.katex-display]:overflow-x-auto [&_.katex-display]:max-w-full [&_.katex-display]:py-1">
      {elements}
    </div>
  );
});

export default ChetakMarkdown;
