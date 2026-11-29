// Chetak 1.1 — Scientific Mathematical Symbol & Typography Engine
// Converts LaTeX expressions into proper Unicode symbols, Word OOXML math runs
// (with real Cambria Math superscripts/subscripts), and typeset KaTeX HTML for PDF/HTML exports.

const GREEK_AND_SYMBOLS: Record<string, string> = {
  // Lowercase Greek
  "\\alpha": "α",
  "\\beta": "β",
  "\\gamma": "γ",
  "\\delta": "δ",
  "\\epsilon": "ε",
  "\\varepsilon": "ε",
  "\\zeta": "ζ",
  "\\eta": "η",
  "\\theta": "θ",
  "\\vartheta": "ϑ",
  "\\iota": "ι",
  "\\kappa": "κ",
  "\\lambda": "λ",
  "\\mu": "μ",
  "\\nu": "ν",
  "\\xi": "ξ",
  "\\pi": "π",
  "\\varpi": "ϖ",
  "\\rho": "ρ",
  "\\varrho": "ϱ",
  "\\sigma": "σ",
  "\\varsigma": "ς",
  "\\tau": "τ",
  "\\upsilon": "υ",
  "\\phi": "φ",
  "\\varphi": "ϕ",
  "\\chi": "χ",
  "\\psi": "ψ",
  "\\omega": "ω",
  // Uppercase Greek
  "\\Gamma": "Γ",
  "\\Delta": "Δ",
  "\\Theta": "Θ",
  "\\Lambda": "Λ",
  "\\Xi": "Ξ",
  "\\Pi": "Π",
  "\\Sigma": "Σ",
  "\\Upsilon": "Υ",
  "\\Phi": "Φ",
  "\\Psi": "Ψ",
  "\\Omega": "Ω",
  // Operators, Calculus & Relations
  "\\pm": "±",
  "\\mp": "∓",
  "\\times": "×",
  "\\cdot": "·",
  "\\div": "÷",
  "\\ast": "∗",
  "\\star": "⋆",
  "\\circ": "∘",
  "\\bullet": "•",
  "\\leq": "≤",
  "\\le": "≤",
  "\\geq": "≥",
  "\\ge": "≥",
  "\\neq": "≠",
  "\\ne": "≠",
  "\\approx": "≈",
  "\\equiv": "≡",
  "\\sim": "∼",
  "\\simeq": "≃",
  "\\cong": "≅",
  "\\propto": "∝",
  "\\ll": "≪",
  "\\gg": "≫",
  "\\infty": "∞",
  "\\partial": "∂",
  "\\nabla": "∇",
  "\\sum": "∑",
  "\\prod": "∏",
  "\\int": "∫",
  "\\iint": "∬",
  "\\iiint": "∭",
  "\\oint": "∮",
  "\\rightarrow": "→",
  "\\to": "→",
  "\\leftarrow": "←",
  "\\leftrightarrow": "↔",
  "\\Rightarrow": "⇒",
  "\\Leftarrow": "⇐",
  "\\Leftrightarrow": "⇔",
  "\\mapsto": "↦",
  "\\in": "∈",
  "\\notin": "∉",
  "\\subset": "⊂",
  "\\subseteq": "⊆",
  "\\supset": "⊃",
  "\\supseteq": "⊇",
  "\\cup": "∪",
  "\\cap": "∩",
  "\\emptyset": "∅",
  "\\forall": "∀",
  "\\exists": "∃",
  "\\neg": "¬",
  "\\land": "∧",
  "\\lor": "∨",
  "\\angle": "∠",
  "\\perp": "⊥",
  "\\parallel": "∥",
  "\\degree": "°",
  "\\hbar": "ℏ",
  "\\ell": "ℓ",
  "\\Re": "ℜ",
  "\\Im": "ℑ",
  "\\aleph": "ℵ",
  "\\dots": "…",
  "\\ldots": "…",
  "\\cdots": "⋯",
  "\\quad": " ",
  "\\qquad": "  ",
  "\\,": " ",
  "\\;": " ",
  "\\!": "",
  "\\left": "",
  "\\right": "",
  "\\big": "",
  "\\Big": "",
  "\\bigg": "",
  "\\Bigg": "",
};

const SUPERSCRIPT_MAP: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴",
  "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
  "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
  "n": "ⁿ", "i": "ⁱ", "x": "ˣ", "y": "ʸ", "t": "ᵗ",
  "a": "ᵃ", "b": "ᵇ", "c": "ᶜ", "d": "ᵈ", "e": "ᵉ",
  "k": "ᵏ", "m": "ᵐ", "p": "ᵖ", "r": "ʳ", "s": "ˢ",
  "T": "ᵀ", "*": "∗",
};

const SUBSCRIPT_MAP: Record<string, string> = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄",
  "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
  "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎",
  "a": "ₐ", "e": "ₑ", "h": "ₕ", "i": "ᵢ", "j": "ⱼ",
  "k": "ₖ", "l": "ₗ", "m": "ₘ", "n": "ₙ", "o": "ₒ",
  "p": "ₚ", "r": "ᵣ", "s": "ₛ", "t": "ₜ", "u": "ᵤ",
  "v": "ᵥ", "x": "ₓ",
};

const BLACKBOARD_MAP: Record<string, string> = {
  R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", E: "𝔼", P: "ℙ",
};

/**
 * Resolve balanced-brace commands like \frac{a}{b}, \sqrt{x}, \text{foo}, \hat{x}.
 */
function replaceBalancedFractions(expr: string): string {
  let out = expr;
  for (let pass = 0; pass < 6; pass++) {
    const idx = out.indexOf("\\frac");
    if (idx === -1) break;

    let pos = idx + 5;
    while (pos < out.length && out[pos] === " ") pos++;
    if (out[pos] !== "{") break;

    const readGroup = (start: number): [string, number] | null => {
      if (out[start] !== "{") return null;
      let depth = 0;
      for (let k = start; k < out.length; k++) {
        if (out[k] === "{") depth++;
        else if (out[k] === "}") {
          depth--;
          if (depth === 0) return [out.slice(start + 1, k), k + 1];
        }
      }
      return null;
    };

    const num = readGroup(pos);
    if (!num) break;
    let nextPos = num[1];
    while (nextPos < out.length && out[nextPos] === " ") nextPos++;
    const den = readGroup(nextPos);
    if (!den) break;

    const nStr = num[0].trim();
    const dStr = den[0].trim();
    const nFmt = /[\s+\-]/.test(nStr) ? `(${nStr})` : nStr;
    const dFmt = /[\s+\-]/.test(dStr) ? `(${dStr})` : dStr;
    out = out.slice(0, idx) + `${nFmt} / ${dFmt}` + out.slice(den[1]);
  }
  return out;
}

/**
 * Convert a single LaTeX expression (without outer $ delimiters) into clean Unicode scientific notation.
 */
export function latexExprToUnicode(rawTex: string, keepScriptsRaw = false): string {
  let s = rawTex.trim();
  if (!s) return "";

  // Strip non-math layout commands
  s = s.replace(/\\(?:tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)\b/g, "");
  s = s.replace(/\\begin\{(?:center|aligned|align\*?|equation\*?)\}|\\end\{(?:center|aligned|align\*?|equation\*?)\}/g, "");
  s = s.replace(/\\ttbl\[[^\]]*\]/g, "");

  // Resolve \frac{a}{b}
  s = replaceBalancedFractions(s);

  // Resolve \mathbb{R}, \hat{x}, \bar{x}, \vec{v}, \dot{x}, \sqrt{x}
  s = s.replace(/\\mathbb\{([A-Z])\}/g, (_, ch) => BLACKBOARD_MAP[ch] || ch);
  s = s.replace(/\\hat\{([^}]+)\}/g, "$1\u0302");
  s = s.replace(/\\bar\{([^}]+)\}/g, "$1\u0304");
  s = s.replace(/\\vec\{([^}]+)\}/g, "$1\u20D7");
  s = s.replace(/\\dot\{([^}]+)\}/g, "$1\u0307");
  s = s.replace(/\\ddot\{([^}]+)\}/g, "$1\u0308");
  s = s.replace(/\\sqrt\[([^\]]+)\]\{([^}]+)\}/g, "$1√($2)");
  s = s.replace(/\\sqrt\{([^}]+)\}/g, "√($1)");

  // Unwrap \text{...}, \mathrm{...}, \mathbf{...}, \boldsymbol{...}, \mathit{...}, \operatorname{...}, \mbox{...}
  for (let pass = 0; pass < 3; pass++) {
    s = s.replace(/\\(?:text|mathrm|mathbf|boldsymbol|mathit|mathsf|mathtt|operatorname|mbox|mathcal)\{([^}]*)\}/g, "$1");
  }

  // Known trig/log functions
  s = s.replace(/\\(sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log|exp|lim|max|min|arg|det|dim|sup|inf)\b/g, "$1");

  // Replace Greek letters & operators (longest macro first so \varepsilon precedes \var...)
  const sortedKeys = Object.keys(GREEK_AND_SYMBOLS).sort((a, b) => b.length - a.length);
  for (const key of sortedKeys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = /[a-zA-Z]$/.test(key) ? new RegExp(`${escaped}(?![a-zA-Z])`, "g") : new RegExp(escaped, "g");
    s = s.replace(regex, GREEK_AND_SYMBOLS[key]);
  }

  if (!keepScriptsRaw) {
    // Convert ^{...} and ^x to Unicode superscripts when every char maps cleanly
    s = s.replace(/\^\{([^}]+)\}/g, (_, grp: string) => {
      const mapped = [...grp].map((c) => SUPERSCRIPT_MAP[c]);
      return mapped.every(Boolean) ? mapped.join("") : `^(${grp})`;
    });
    s = s.replace(/\^([0-9a-zA-Z+\-*])/g, (_, ch: string) => SUPERSCRIPT_MAP[ch] || `^${ch}`);

    // Convert _{...} and _x to Unicode subscripts when every char maps cleanly
    s = s.replace(/_\{([^}]+)\}/g, (_, grp: string) => {
      const mapped = [...grp].map((c) => SUBSCRIPT_MAP[c]);
      return mapped.every(Boolean) ? mapped.join("") : `_${grp}`;
    });
    s = s.replace(/_([0-9a-zA-Z+\-])/g, (_, ch: string) => SUBSCRIPT_MAP[ch] || `_${ch}`);
  }

  // Clean leftover curly braces and excessive spaces
  if (!keepScriptsRaw) {
    s = s.replace(/[{}]/g, "");
  }
  return s.replace(/\s{2,}/g, " ").trim();
}

/**
 * Convert all inline & display math in a markdown string into clean Unicode scientific notation
 * (ideal for .txt and .csv exports).
 */
export function convertMarkdownMathToUnicode(text: string): string {
  return text
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => latexExprToUnicode(tex))
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => latexExprToUnicode(tex))
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, tex) => latexExprToUnicode(tex))
    .replace(/(?<!\$)\$(?!\$)([^$\n]+?)(?<!\$)\$(?!\$)/g, (_, tex) => latexExprToUnicode(tex));
}

export interface WordMathSegment {
  text: string;
  script?: "superscript" | "subscript";
}

/**
 * Parse a LaTeX expression into segments with real superscript/subscript metadata
 * so Word (.docx) renders genuine Cambria Math <w:vertAlign w:val="superscript|subscript"/> runs.
 */
export function latexExprToWordSegments(rawTex: string): WordMathSegment[] {
  const prepared = latexExprToUnicode(rawTex, true);
  const segments: WordMathSegment[] = [];
  let i = 0;
  let buf = "";

  const flush = () => {
    if (buf) {
      segments.push({ text: buf.replace(/[{}]/g, "") });
      buf = "";
    }
  };

  while (i < prepared.length) {
    const ch = prepared[i];
    if ((ch === "^" || ch === "_") && i + 1 < prepared.length) {
      flush();
      const scriptType: "superscript" | "subscript" = ch === "^" ? "superscript" : "subscript";
      if (prepared[i + 1] === "{") {
        let depth = 0;
        let end = i + 1;
        for (let k = i + 1; k < prepared.length; k++) {
          if (prepared[k] === "{") depth++;
          else if (prepared[k] === "}") {
            depth--;
            if (depth === 0) {
              end = k;
              break;
            }
          }
        }
        const inner = prepared.slice(i + 2, end).replace(/[{}]/g, "");
        if (inner) segments.push({ text: inner, script: scriptType });
        i = end + 1;
        continue;
      } else {
        segments.push({ text: prepared[i + 1], script: scriptType });
        i += 2;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return segments;
}
