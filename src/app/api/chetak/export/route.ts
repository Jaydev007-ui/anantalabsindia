import { NextRequest, NextResponse } from "next/server";
import zlib from "zlib";
import katex from "katex";
import {
  convertMarkdownMathToUnicode,
  latexExprToWordSegments,
} from "@/lib/scientificMath";
import { getImageDimensionsFromBuffer } from "@/lib/chetakPdfExtractor";

export const dynamic = "force-dynamic";

type ExportFormat = "docx" | "md" | "tex" | "csv" | "html" | "txt" | "json";

interface RenderedExportImage {
  index: number;
  pngBase64: string;
  width: number;
  height: number;
}

function sanitizeExportSvg(raw: string): string | null {
  const trimmed = raw.trim();
  const start = trimmed.indexOf("<svg");
  const end = trimmed.lastIndexOf("</svg>");
  if (start === -1 || end === -1) return null;
  let svg = trimmed.slice(start, end + 6);
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript\s*:/gi, "");
  if (!/\bxmlns=/.test(svg)) {
    svg = svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return svg;
}

function buildWordDrawingParagraphXml(
  rId: string,
  docPrId: number,
  name: string,
  widthPx: number,
  heightPx: number
): string {
  const safeW = Math.max(200, Number(widthPx) || 760);
  const safeH = Math.max(120, Number(heightPx) || 400);
  const maxWidthEmu = 5486400; // 6.0 inches
  const maxHeightEmu = 6858000; // 7.5 inches
  let cx = maxWidthEmu;
  let cy = Math.round((cx * safeH) / safeW);
  if (cy > maxHeightEmu) {
    cy = maxHeightEmu;
    cx = Math.round((cy * safeW) / safeH);
  }
  const safeName = escapeXml(name);
  return `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="160" w:after="160"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${docPrId}" name="${safeName}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${safeName}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

// ---------------------------------------------------------------------------
// Minimal standards-compliant ZIP builder (Store + Deflate + CRC32) for .docx
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZipBuffer(files: Array<{ name: string; content: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, "utf8");
    const raw = file.content;
    const compressed = zlib.deflateRawSync(raw);
    const crc = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function renderWordMathRunsXml(rawTex: string, isDisplay: boolean, bold = false): string {
  const segments = latexExprToWordSegments(rawTex);
  const sz = isDisplay ? "24" : "22";
  const color = isDisplay ? "0F172A" : "0369A1";
  return segments
    .map((seg) => {
      const vertAlign = seg.script ? `<w:vertAlign w:val="${seg.script}"/>` : "";
      const bTag = bold ? "<w:b/>" : "";
      const iTag = /^[a-zA-Z]$/.test(seg.text.trim()) ? "<w:i/>" : "";
      return `<w:r><w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math" w:cs="Cambria Math"/>${bTag}${iTag}<w:sz w:val="${sz}"/><w:color w:val="${color}"/>${vertAlign}</w:rPr><w:t xml:space="preserve">${escapeXml(
        seg.text
      )}</w:t></w:r>`;
    })
    .join("");
}

function renderInlineRunsXml(text: string, forceBold = false): string {
  // Parse inline math \(...\), $...$, **bold**, `code`, *italic* into genuine Word OOXML runs
  const pattern = /(\\\([\s\S]+?\\\)|(?<!\$)\$(?!\$)[^$\n]+?(?<!\$)\$(?!\$)|\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  const tokens = text.split(pattern);
  return tokens
    .filter((t) => t.length > 0)
    .map((tok) => {
      if (tok.startsWith("\\(") && tok.endsWith("\\)")) {
        return renderWordMathRunsXml(tok.slice(2, -2), false, forceBold);
      }
      if (tok.startsWith("$") && tok.endsWith("$") && tok.length > 2) {
        return renderWordMathRunsXml(tok.slice(1, -1), false, forceBold);
      }
      if (tok.startsWith("**") && tok.endsWith("**")) {
        const inner = tok.slice(2, -2);
        if (/\$|\\\(|`/.test(inner)) {
          return renderInlineRunsXml(inner, true);
        }
        return `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${escapeXml(inner)}</w:t></w:r>`;
      }
      if (tok.startsWith("`") && tok.endsWith("`")) {
        return `<w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>${
          forceBold ? "<w:b/>" : ""
        }<w:color w:val="0369A1"/></w:rPr><w:t xml:space="preserve">${escapeXml(tok.slice(1, -1))}</w:t></w:r>`;
      }
      if (tok.startsWith("*") && tok.endsWith("*")) {
        return `<w:r><w:rPr><w:i/>${forceBold ? "<w:b/>" : ""}</w:rPr><w:t xml:space="preserve">${escapeXml(
          tok.slice(1, -1)
        )}</w:t></w:r>`;
      }
      const rPr = forceBold ? "<w:rPr><w:b/></w:rPr>" : "";
      return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(tok)}</w:t></w:r>`;
    })
    .join("");
}

const GENERIC_HEADING_RE =
  /^(abstract|introduction|keywords|nomenclature|abbreviations|methodology|materials and methods|results|results and discussion|discussion|conclusions?|references|acknowledg(e)?ments|declarations?|appendix|overview|summary|prompt|response)$/i;

const PROMPT_LIKE_TITLE_RE =
  /^(use this|make\s|write\s|draft\s|give\s|please\s|can you|could you|help\s|explain\s|analyze\s|analyse\s|create\s|edit\s|revise\s|rewrite\s|humanize\s|keep\s|generate\s|summarize\s|find\s)/i;

function extractCleanDocumentTitle(
  rawTitle: string,
  markdown: string
): { title: string; hasMarkdownTitle: boolean } {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let checkedNonEmpty = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    checkedNonEmpty++;
    const match = trimmed.match(/^#{1,2}\s+(.+)$/);
    if (match?.[1]) {
      const cleanedHeading = match[1]
        .replace(/[*_`]/g, "")
        .replace(/\$[^$]*\$/g, "")
        .trim();
      if (cleanedHeading && !GENERIC_HEADING_RE.test(cleanedHeading)) {
        return { title: cleanedHeading.slice(0, 140), hasMarkdownTitle: true };
      }
    }
    if (checkedNonEmpty >= 15) break;
  }

  const hasMarkdownTitle = /^#{1,3}\s+\S/m.test(markdown);
  const cleanRaw = rawTitle.replace(/\s+/g, " ").trim();
  const isPromptLike =
    !cleanRaw ||
    cleanRaw === "Conversation" ||
    cleanRaw === "Chetak_Document" ||
    cleanRaw.includes("?") ||
    cleanRaw.endsWith("…") ||
    cleanRaw.endsWith("...") ||
    PROMPT_LIKE_TITLE_RE.test(cleanRaw);

  return {
    title: isPromptLike ? "Scientific Manuscript" : cleanRaw.slice(0, 140),
    hasMarkdownTitle,
  };
}

function buildDocxBuffer(
  title: string,
  markdown: string,
  renderedImages: RenderedExportImage[] = []
): Buffer {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const bodyBlocks: string[] = [];
  const embeddedMedia: Array<{ rId: string; filename: string; ext: "png" | "jpeg" | "gif" | "webp" | "svg"; data: Buffer }> = [];
  let svgBlockIndex = 0;

  // Only emit a separate Title banner if the document doesn't already start with Markdown headings
  const hasDocHeading = /^#{1,3}\s+\S/m.test(markdown);
  if (!hasDocHeading && title && title !== "Scientific Manuscript") {
    bodyBlocks.push(
      `<w:p><w:pPr><w:pStyle w:val="Title"/><w:spacing w:after="240"/></w:pPr><w:r><w:t>${escapeXml(title)}</w:t></w:r></w:p>`
    );
  }

  let i = 0;
  let inCode = false;
  let codeLang = "";
  let codeLines: string[] = [];

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      if (!inCode) {
        inCode = true;
        codeLang = trimmed.slice(3).trim().toLowerCase();
        codeLines = [];
      } else {
        inCode = false;
        const joinedCode = codeLines.join("\n");
        const isSvgBlock =
          codeLang === "svg" || (codeLang === "xml" && joinedCode.trim().startsWith("<svg"));
        if (isSvgBlock) {
          const currentIdx = svgBlockIndex++;
          const preRendered = renderedImages.find((img) => img.index === currentIdx);
          const mediaNum = embeddedMedia.length + 1;
          const rId = `rId${mediaNum + 1}`; // rId1 is styles.xml
          if (preRendered && preRendered.pngBase64) {
            const pngBuf = Buffer.from(preRendered.pngBase64, "base64");
            const filename = `image${mediaNum}.png`;
            embeddedMedia.push({ rId, filename, ext: "png", data: pngBuf });
            bodyBlocks.push(
              buildWordDrawingParagraphXml(
                rId,
                mediaNum,
                `Figure_${mediaNum}.png`,
                preRendered.width,
                preRendered.height
              )
            );
          } else {
            const cleanSvg = sanitizeExportSvg(joinedCode);
            if (cleanSvg) {
              const svgBuf = Buffer.from(cleanSvg, "utf8");
              const filename = `image${mediaNum}.svg`;
              embeddedMedia.push({ rId, filename, ext: "svg", data: svgBuf });
              bodyBlocks.push(
                buildWordDrawingParagraphXml(rId, mediaNum, `Figure_${mediaNum}.svg`, 760, 400)
              );
            }
          }
        } else {
          const codeBlock = codeLines
            .map(
              (cl) =>
                `<w:p><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/><w:spacing w:after="40"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="18"/><w:color w:val="0F172A"/></w:rPr><w:t xml:space="preserve">${escapeXml(
                  cl
                )}</w:t></w:r></w:p>`
            )
            .join("");
          bodyBlocks.push(codeBlock);
        }
        codeLang = "";
      }
      i++;
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      i++;
      continue;
    }

    // Display Equation Block: $$...$$ or \[...\]
    if (trimmed.startsWith("$$") || trimmed.startsWith("\\[")) {
      const closeDelim = trimmed.startsWith("\\[") ? "\\]" : "$$";
      let texBody = "";
      if (trimmed.endsWith(closeDelim) && trimmed.length > 4) {
        texBody = trimmed.slice(2, -2);
        i++;
      } else {
        const buf: string[] = [trimmed.slice(2)];
        i++;
        while (i < lines.length && !lines[i].trim().includes(closeDelim)) {
          buf.push(lines[i]);
          i++;
        }
        if (i < lines.length) {
          buf.push(lines[i].trim().replace(closeDelim, ""));
          i++;
        }
        texBody = buf.join(" ");
      }
      bodyBlocks.push(
        `<w:p><w:pPr><w:jc w:val="center"/><w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="0284C7"/></w:pBdr><w:spacing w:before="140" w:after="140"/></w:pPr>${renderWordMathRunsXml(
          texBody,
          true
        )}</w:p>`
      );
      continue;
    }

    // Markdown table detection
    if (trimmed.startsWith("|") && i + 1 < lines.length && lines[i + 1].trim().match(/^\|[\s\-:|]+\|$/)) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        tableLines.push(lines[i].trim());
        i++;
      }
      const rows = tableLines
        .filter((_, idx) => idx !== 1)
        .map((r) =>
          r
            .replace(/^\||\|$/g, "")
            .split("|")
            .map((c) => c.trim())
        );

      const xmlRows = rows
        .map((cells, rIdx) => {
          const isHeader = rIdx === 0;
          const xmlCells = cells
            .map((cell) => {
              const fill = isHeader ? `<w:shd w:val="clear" w:color="auto" w:fill="0F172A"/>` : "";
              const run = isHeader
                ? `<w:r><w:rPr><w:b/><w:color w:val="FFFFFF"/></w:rPr><w:t xml:space="preserve">${escapeXml(
                    convertMarkdownMathToUnicode(cell.replace(/\*\*/g, ""))
                  )}</w:t></w:r>`
                : renderInlineRunsXml(cell);
              return `<w:tc><w:tcPr>${fill}<w:tcMar><w:top w:w="80" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tcMar></w:tcPr><w:p>${run}</w:p></w:tc>`;
            })
            .join("");
          return `<w:tr>${xmlCells}</w:tr>`;
        })
        .join("");

      bodyBlocks.push(
        `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:color="E2E8F0"/><w:insideV w:val="single" w:sz="4" w:color="E2E8F0"/></w:tblBorders></w:tblPr>${xmlRows}</w:tbl>`
      );
      bodyBlocks.push(`<w:p><w:pPr><w:spacing w:after="120"/></w:pPr></w:p>`);
      continue;
    }

    if (!trimmed) {
      i++;
      continue;
    }

    // Embedded Base64 Markdown Image ![caption](data:image/...) — preserve uploaded .docx figures!
    const dataImgMatch = trimmed.match(/^!\[([^\]]*)\]\(data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)\)$/i);
    if (dataImgMatch) {
      const caption = dataImgMatch[1] || `Figure_${embeddedMedia.length + 1}`;
      const rawFmt = dataImgMatch[2].toLowerCase();
      const ext = (rawFmt === "jpg" ? "jpeg" : rawFmt) as "png" | "jpeg" | "webp" | "gif";
      const imgBuf = Buffer.from(dataImgMatch[3], "base64");
      const mediaNum = embeddedMedia.length + 1;
      const rId = `rId${mediaNum + 1}`;
      const filename = `image${mediaNum}.${ext === "jpeg" ? "jpg" : ext}`;
      embeddedMedia.push({ rId, filename, ext, data: imgBuf });
      const trueDims = getImageDimensionsFromBuffer(imgBuf, ext);
      bodyBlocks.push(
        buildWordDrawingParagraphXml(
          rId,
          mediaNum,
          caption,
          trueDims?.width ?? 720,
          trueDims?.height ?? 440
        )
      );
      i++;
      continue;
    }

    if (trimmed.startsWith("#### ")) {
      bodyBlocks.push(
        `<w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr>${renderInlineRunsXml(trimmed.slice(5), true)}</w:p>`
      );
    } else if (trimmed.startsWith("### ")) {
      bodyBlocks.push(
        `<w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr>${renderInlineRunsXml(trimmed.slice(4), true)}</w:p>`
      );
    } else if (trimmed.startsWith("## ")) {
      bodyBlocks.push(
        `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr>${renderInlineRunsXml(trimmed.slice(3), true)}</w:p>`
      );
    } else if (trimmed.startsWith("# ")) {
      bodyBlocks.push(
        `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${renderInlineRunsXml(trimmed.slice(2), true)}</w:p>`
      );
    } else if (/^[-*]\s+/.test(trimmed)) {
      bodyBlocks.push(
        `<w:p><w:pPr><w:ind w:left="360"/><w:spacing w:after="80"/></w:pPr><w:r><w:t xml:space="preserve">• </w:t></w:r>${renderInlineRunsXml(
          trimmed.replace(/^[-*]\s+/, "")
        )}</w:p>`
      );
    } else if (/^\d+\.\s+/.test(trimmed)) {
      bodyBlocks.push(
        `<w:p><w:pPr><w:ind w:left="360"/><w:spacing w:after="80"/></w:pPr>${renderInlineRunsXml(trimmed)}</w:p>`
      );
    } else {
      bodyBlocks.push(
        `<w:p><w:pPr><w:spacing w:after="120"/></w:pPr>${renderInlineRunsXml(trimmed)}</w:p>`
      );
    }
    i++;
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    ${bodyBlocks.join("\n    ")}
    <w:sectPr>
      <w:pgSz w:w="12240" w:h="15840"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/><w:color w:val="1E293B"/></w:rPr></w:rPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:styleId="Title">
    <w:name w:val="Title"/><w:pPr><w:spacing w:after="120"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="44"/><w:color w:val="0F172A"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/><w:pPr><w:spacing w:before="280" w:after="120"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="32"/><w:color w:val="0369A1"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/><w:pPr><w:spacing w:before="220" w:after="100"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="26"/><w:color w:val="0F172A"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/><w:pPr><w:spacing w:before="180" w:after="80"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="24"/><w:color w:val="334155"/></w:rPr>
  </w:style>
</w:styles>`;

  const hasPng = embeddedMedia.some((m) => m.ext === "png");
  const hasJpg = embeddedMedia.some((m) => m.ext === "jpeg");
  const hasWebp = embeddedMedia.some((m) => m.ext === "webp");
  const hasGif = embeddedMedia.some((m) => m.ext === "gif");
  const hasSvg = embeddedMedia.some((m) => m.ext === "svg");
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>${
    hasPng ? '\n  <Default Extension="png" ContentType="image/png"/>' : ""
  }${hasJpg ? '\n  <Default Extension="jpg" ContentType="image/jpeg"/>' : ""}${
    hasWebp ? '\n  <Default Extension="webp" ContentType="image/webp"/>' : ""
  }${hasGif ? '\n  <Default Extension="gif" ContentType="image/gif"/>' : ""}${
    hasSvg ? '\n  <Default Extension="svg" ContentType="image/svg+xml"/>' : ""
  }
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const mediaRels = embeddedMedia
    .map(
      (m) =>
        `  <Relationship Id="${m.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.filename}"/>`
    )
    .join("\n");

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${
    mediaRels ? `\n${mediaRels}` : ""
  }
</Relationships>`;

  return createZipBuffer([
    { name: "[Content_Types].xml", content: Buffer.from(contentTypesXml, "utf8") },
    { name: "_rels/.rels", content: Buffer.from(relsXml, "utf8") },
    { name: "word/_rels/document.xml.rels", content: Buffer.from(docRelsXml, "utf8") },
    { name: "word/styles.xml", content: Buffer.from(stylesXml, "utf8") },
    { name: "word/document.xml", content: Buffer.from(documentXml, "utf8") },
    ...embeddedMedia.map((m) => ({ name: `word/media/${m.filename}`, content: m.data })),
  ]);
}

function buildLatexSource(title: string, markdown: string): string {
  // Preserve inline $...$ and \(...\) math intact while escaping prose characters outside math
  const escTexPreservingMath = (line: string): string => {
    const parts = line.split(/(\\\([\s\S]+?\\\)|(?<!\$)\$(?!\$)[^$\n]+?(?<!\$)\$(?!\$))/g);
    return parts
      .map((part) => {
        if ((part.startsWith("$") && part.endsWith("$")) || (part.startsWith("\\(") && part.endsWith("\\)"))) {
          return part;
        }
        return part
          .replace(/%/g, "\\%")
          .replace(/&/g, "\\&")
          .replace(/#/g, "\\#")
          .replace(/\*\*([^*]+)\*\*/g, "\\textbf{$1}")
          .replace(/\*([^*]+)\*/g, "\\textit{$1}")
          .replace(/`([^`]+)`/g, "\\texttt{$1}");
      })
      .join("");
  };

  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inList = false;
  let idx = 0;
  let figNum = 0;

  while (idx < lines.length) {
    const t = lines[idx].trim();

    // Skip/convert fenced SVG blocks into clean LaTeX figure references (never raw XML code)
    if (t.startsWith("```")) {
      const lang = t.slice(3).trim().toLowerCase();
      const buf: string[] = [];
      idx++;
      while (idx < lines.length && !lines[idx].trim().startsWith("```")) {
        buf.push(lines[idx]);
        idx++;
      }
      idx++;
      const joined = buf.join("\n");
      if (lang === "svg" || (lang === "xml" && joined.trim().startsWith("<svg"))) {
        if (inList) { out.push("\\end{itemize}"); inList = false; }
        figNum++;
        out.push("\\begin{figure}[h]");
        out.push("\\centering");
        out.push(`\\includegraphics[width=0.9\\linewidth]{Figure_${figNum}.png}`);
        out.push(`\\caption{Scientific Figure ${figNum}}`);
        out.push("\\end{figure}");
      } else {
        if (inList) { out.push("\\end{itemize}"); inList = false; }
        out.push("\\begin{verbatim}");
        out.push(joined);
        out.push("\\end{verbatim}");
      }
      continue;
    }

    if (!t) {
      if (inList) {
        out.push("\\end{itemize}");
        inList = false;
      }
      out.push("");
      idx++;
      continue;
    }

    // Markdown table -> booktabs LaTeX table
    if (t.startsWith("|") && idx + 1 < lines.length && /^\|[\s\-:|]+\|$/.test(lines[idx + 1].trim())) {
      if (inList) { out.push("\\end{itemize}"); inList = false; }
      const tblLines: string[] = [];
      while (idx < lines.length && lines[idx].trim().startsWith("|")) {
        tblLines.push(lines[idx].trim());
        idx++;
      }
      const rows = tblLines
        .filter((_, r) => r !== 1)
        .map((r) => r.replace(/^\||\|$/g, "").split("|").map((c) => escTexPreservingMath(c.trim())));
      const colCount = rows[0]?.length || 2;
      out.push("\\begin{table}[h]");
      out.push("\\centering");
      out.push(`\\begin{tabular}{${"l".repeat(colCount)}}`);
      out.push("\\toprule");
      if (rows.length > 0) {
        out.push(`${rows[0].map((c) => `\\textbf{${c}}`).join(" & ")} \\\\`);
        out.push("\\midrule");
      }
      for (let r = 1; r < rows.length; r++) {
        out.push(`${rows[r].join(" & ")} \\\\`);
      }
      out.push("\\bottomrule");
      out.push("\\end{tabular}");
      out.push("\\end{table}");
      continue;
    }

    if (t.startsWith("# ")) {
      if (inList) { out.push("\\end{itemize}"); inList = false; }
      out.push(`\\section{${escTexPreservingMath(t.slice(2))}}`);
    } else if (t.startsWith("## ")) {
      if (inList) { out.push("\\end{itemize}"); inList = false; }
      out.push(`\\subsection{${escTexPreservingMath(t.slice(3))}}`);
    } else if (t.startsWith("### ")) {
      if (inList) { out.push("\\end{itemize}"); inList = false; }
      out.push(`\\subsubsection{${escTexPreservingMath(t.slice(4))}}`);
    } else if (t.startsWith("#### ")) {
      if (inList) { out.push("\\end{itemize}"); inList = false; }
      out.push(`\\paragraph{${escTexPreservingMath(t.slice(5))}}`);
    } else if (/^[-*]\s+/.test(t)) {
      if (!inList) { out.push("\\begin{itemize}"); inList = true; }
      out.push(`  \\item ${escTexPreservingMath(t.replace(/^[-*]\s+/, ""))}`);
    } else if (t.startsWith("$$") || t.startsWith("\\[")) {
      out.push(t);
    } else {
      out.push(escTexPreservingMath(t));
    }
    idx++;
  }
  if (inList) out.push("\\end{itemize}");

  const includeLatexTitle =
    Boolean(title) &&
    title !== "Scientific Manuscript" &&
    !/^#\s+/m.test(markdown.trimStart().slice(0, 200));

  return `\\documentclass[11pt,a4paper]{article}
\\usepackage[margin=1in]{geometry}
\\usepackage{amsmath,amssymb,bm}
\\usepackage{graphicx}
\\usepackage{booktabs}
\\usepackage{hyperref}

${includeLatexTitle ? `\\title{${escTexPreservingMath(title)}}\n\\author{}\n\\date{}\n\n` : ""}\\begin{document}
${includeLatexTitle ? "\\maketitle\n\n" : ""}${out.join("\n")}

\\end{document}
`;
}

function buildCsvContent(title: string, markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const csvRows: string[] = [];
  const escapeCsv = (val: string) => `"${convertMarkdownMathToUnicode(val).replace(/"/g, '""')}"`;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (l.startsWith("|") && l.endsWith("|") && !/^\|[\s\-:|]+\|$/.test(l)) {
      const cells = l
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((c) => escapeCsv(c.trim().replace(/\*\*/g, "")));
      csvRows.push(cells.join(","));
    }
  }

  if (csvRows.length > 0) {
    return csvRows.join("\r\n");
  }

  const fallback: string[] = [`"Document Title","Section","Content"`];
  let currentSection = "Overview";
  for (const raw of lines) {
    const t = raw.trim();
    if (!t) continue;
    if (t.startsWith("#")) {
      currentSection = t.replace(/^#+\s*/, "");
    } else {
      fallback.push([escapeCsv(title), escapeCsv(currentSection), escapeCsv(t.replace(/\*\*/g, ""))].join(","));
    }
  }
  return fallback.join("\r\n");
}

function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderKatexHtml(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
      output: "htmlAndMathml",
    });
  } catch {
    return escHtml(tex);
  }
}

function renderInlineHtml(text: string): string {
  const pattern = /(\\\([\s\S]+?\\\)|(?<!\$)\$(?!\$)[^$\n]+?(?<!\$)\$(?!\$)|\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  return text
    .split(pattern)
    .map((part) => {
      if (!part) return "";
      if (part.startsWith("\\(") && part.endsWith("\\)")) {
        return renderKatexHtml(part.slice(2, -2), false);
      }
      if (part.startsWith("$") && part.endsWith("$") && part.length > 2) {
        return renderKatexHtml(part.slice(1, -1), false);
      }
      if (part.startsWith("**") && part.endsWith("**")) {
        return `<strong>${renderInlineHtml(part.slice(2, -2))}</strong>`;
      }
      if (part.startsWith("`") && part.endsWith("`")) {
        return `<code>${escHtml(part.slice(1, -1))}</code>`;
      }
      if (part.startsWith("*") && part.endsWith("*")) {
        return `<em>${renderInlineHtml(part.slice(1, -1))}</em>`;
      }
      return escHtml(part);
    })
    .join("");
}

function renderMarkdownToScientificHtml(
  markdown: string,
  renderedImages: RenderedExportImage[] = []
): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  let svgBlockIndex = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();

    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim().toLowerCase();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      const joined = codeLines.join("\n");
      const isSvgBlock = lang === "svg" || (lang === "xml" && joined.trim().startsWith("<svg"));
      if (isSvgBlock) {
        const currentIdx = svgBlockIndex++;
        const preRendered = renderedImages.find((img) => img.index === currentIdx);
        if (preRendered && preRendered.pngBase64) {
          out.push(
            `<div class="svg-figure"><img src="data:image/png;base64,${preRendered.pngBase64}" alt="Figure ${currentIdx + 1}" /></div>`
          );
        } else {
          const cleanSvg = sanitizeExportSvg(joined);
          if (cleanSvg) {
            out.push(`<div class="svg-figure">${cleanSvg}</div>`);
          }
        }
      } else {
        out.push(`<pre><code>${escHtml(joined)}</code></pre>`);
      }
      continue;
    }

    if (trimmed.startsWith("$$") || trimmed.startsWith("\\[")) {
      const closeDelim = trimmed.startsWith("\\[") ? "\\]" : "$$";
      let tex = "";
      if (trimmed.endsWith(closeDelim) && trimmed.length > 4) {
        tex = trimmed.slice(2, -2);
        i++;
      } else {
        const buf: string[] = [trimmed.slice(2)];
        i++;
        while (i < lines.length && !lines[i].trim().includes(closeDelim)) {
          buf.push(lines[i]);
          i++;
        }
        if (i < lines.length) {
          buf.push(lines[i].trim().replace(closeDelim, ""));
          i++;
        }
        tex = buf.join("\n");
      }
      out.push(`<div class="eq-block">${renderKatexHtml(tex, true)}</div>`);
      continue;
    }

    if (trimmed.startsWith("|") && i + 1 < lines.length && /^\|[\s\-:|]+\|$/.test(lines[i + 1].trim())) {
      const tLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        tLines.push(lines[i].trim());
        i++;
      }
      const headers = tLines[0].replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const rows = tLines.slice(2).map((r) => r.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      out.push(
        `<table><thead><tr>${headers.map((h) => `<th>${renderInlineHtml(h)}</th>`).join("")}</tr></thead><tbody>${rows
          .map((row) => `<tr>${row.map((cell) => `<td>${renderInlineHtml(cell)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table>`
      );
      continue;
    }

    if (!trimmed) {
      i++;
      continue;
    }

    const htmlDataImgMatch = trimmed.match(/^!\[([^\]]*)\]\(((?:data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]+|blob:[^\s)]+))\)$/);
    if (htmlDataImgMatch) {
      const alt = escHtml(htmlDataImgMatch[1] || "Document Figure");
      out.push(`<div class="svg-figure"><img src="${htmlDataImgMatch[2]}" alt="${alt}" /></div>`);
      i++;
      continue;
    }

    if (trimmed === "---" || trimmed === "***") {
      out.push("<hr/>");
      i++;
      continue;
    }
    if (trimmed.startsWith("#### ")) {
      out.push(`<h4>${renderInlineHtml(trimmed.slice(5))}</h4>`);
      i++;
      continue;
    }
    if (trimmed.startsWith("### ")) {
      out.push(`<h3>${renderInlineHtml(trimmed.slice(4))}</h3>`);
      i++;
      continue;
    }
    if (trimmed.startsWith("## ")) {
      out.push(`<h2>${renderInlineHtml(trimmed.slice(3))}</h2>`);
      i++;
      continue;
    }
    if (trimmed.startsWith("# ")) {
      out.push(`<h1>${renderInlineHtml(trimmed.slice(2))}</h1>`);
      i++;
      continue;
    }
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInlineHtml(lines[i].trim().replace(/^[-*]\s+/, ""))}</li>`);
        i++;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInlineHtml(lines[i].trim().replace(/^\d+\.\s+/, ""))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    out.push(`<p>${renderInlineHtml(trimmed)}</p>`);
    i++;
  }

  return out.join("\n");
}

function buildPrintHtml(
  title: string,
  markdown: string,
  renderedImages: RenderedExportImage[] = []
): string {
  const renderedBody = renderMarkdownToScientificHtml(markdown, renderedImages);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<title>${escHtml(title)}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.css" crossorigin="anonymous"/>
<style>
  @page { margin: 16mm; }
  body { font-family: 'Segoe UI', 'Georgia', system-ui, sans-serif; color: #0f172a; max-width: 840px; margin: 36px auto; padding: 0 28px; line-height: 1.7; font-size: 15px; }
  h1, h2, h3, h4 { color: #0f172a; margin-top: 1.4em; margin-bottom: 0.5em; }
  h1:first-of-type { margin-top: 0; }
  h2 { border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; font-size: 19px; color: #0369a1; }
  h3 { font-size: 16px; color: #1e293b; }
  .eq-block { margin: 16px 0; padding: 14px 18px; background: #f8fafc; border-left: 3px solid #0284c7; border-radius: 6px; overflow-x: auto; text-align: center; }
  .svg-figure { margin: 18px 0; text-align: center; break-inside: avoid; page-break-inside: avoid; }
  .svg-figure img, .svg-figure svg { max-width: 100%; height: auto; border: 1px solid #e2e8f0; border-radius: 8px; background: #ffffff; padding: 8px; display: inline-block; }
  table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13.5px; }
  th { background: #0f172a; color: #ffffff; text-align: left; padding: 8px 12px; }
  td { border: 1px solid #cbd5e1; padding: 8px 12px; }
  tr:nth-child(even) td { background: #f8fafc; }
  pre { background: #f1f5f9; padding: 14px; border-radius: 8px; overflow-x: auto; font-size: 13px; border: 1px solid #e2e8f0; }
  code { font-family: 'Consolas', 'Courier New', monospace; background: #f1f5f9; padding: 1px 5px; border-radius: 4px; color: #0369a1; font-size: 0.92em; }
  pre code { background: none; padding: 0; color: #0f172a; }
  ul, ol { padding-left: 24px; margin: 10px 0; }
  li { margin: 4px 0; }
  @media print { body { margin: 0; max-width: 100%; } .eq-block { break-inside: avoid; } table { break-inside: avoid; } }
</style>
</head>
<body>
  <main>${renderedBody}</main>
</body>
</html>`;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const content = String(body?.content || "");
    const { title, hasMarkdownTitle } = extractCleanDocumentTitle(
      String(body?.title || ""),
      content
    );
    const format = (body?.format || "docx") as ExportFormat;
    const renderedImages: RenderedExportImage[] = Array.isArray(body?.renderedImages)
      ? body.renderedImages
      : [];

    if (!content.trim()) {
      return NextResponse.json({ error: "Document content is empty." }, { status: 400 });
    }

    const safeSlug = title.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "Document";

    if (format === "docx") {
      const docxBuf = buildDocxBuffer(title, content, renderedImages);
      return new NextResponse(new Uint8Array(docxBuf), {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": `attachment; filename="${safeSlug}.docx"`,
        },
      });
    }

    if (format === "tex") {
      const tex = buildLatexSource(title, content);
      return new NextResponse(tex, {
        status: 200,
        headers: {
          "Content-Type": "application/x-tex; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeSlug}.tex"`,
        },
      });
    }

    if (format === "csv") {
      const csv = buildCsvContent(title, content);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeSlug}.csv"`,
        },
      });
    }

    if (format === "html") {
      const html = buildPrintHtml(title, content, renderedImages);
      return new NextResponse(html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeSlug}.html"`,
        },
      });
    }

    if (format === "json") {
      const payload = JSON.stringify(
        {
          title,
          exportedAt: new Date().toISOString(),
          content,
        },
        null,
        2
      );
      return new NextResponse(payload, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeSlug}.json"`,
        },
      });
    }

    if (format === "txt") {
      let figIdx = 0;
      const cleanedForTxt = content.replace(/```(?:svg|xml)\s*\n[\s\S]*?```/gi, () => {
        figIdx++;
        return `[Figure ${figIdx}]`;
      });
      const bodyText = convertMarkdownMathToUnicode(cleanedForTxt.replace(/\*\*/g, ""));
      const plain =
        hasMarkdownTitle || title === "Scientific Manuscript"
          ? bodyText
          : `${title}\n${"=".repeat(60)}\n\n${bodyText}`;
      return new NextResponse(plain, {
        status: 200,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeSlug}.txt"`,
        },
      });
    }

    // Default: Markdown (.md)
    const md = `${content}`;
    return new NextResponse(md, {
      status: 200,
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safeSlug}.md"`,
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Export failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
