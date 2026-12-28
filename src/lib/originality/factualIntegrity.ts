// Chetak 1.2 — Deterministic Scientific & Factual Integrity Engine
// Preserves signed numbers, scientific notation, single digits, units, chemical formulas,
// mathematical equations, citations, protected tokens, and flags altered scientific relationships.

import { extractCitationStrings } from "./layer5Citation";
import type { FactualIntegrityIssue, FactualIntegrityReport } from "./types";

function stripProtectedAndCitations(text: string): string {
  return (text || "")
    .replace(/⟦[TX]\d+⟧/g, " ")
    .replace(/\[\d+(?:\s*[-–,]\s*\d+)*\]/g, " ");
}

/**
 * Extracts a sorted multiset of signed numeric values, decimals, percentages, and scientific notation.
 * Captures unit-attached measurements (`500nm`, `20wt%`, `1.5e-6`, `5kV`) and single digits (`3 layers`, `pH 7`).
 */
export function extractNumericMultiset(text: string): string[] {
  const cleaned = stripProtectedAndCitations(text).replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, "");
  // Match signed/unsigned decimals, scientific notation (1.5e-6, 2.3E+4), and optional trailing %
  // Avoid matching digits embedded inside chemical/alloy identifiers like Ti6Al4V or SS316L or Ca10(PO4)6
  const re = /(?<![A-Za-z0-9_])([+-]?(?:\d+\.\d+|\d+)(?:[eE][+-]?\d+)?%?)(?![0-9_])/g;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned)) !== null) {
    let token = m[1];
    const start = m.index;
    const end = start + token.length;
    const nextChar = cleaned[end] || "";
    const prevChar = start > 0 ? cleaned[start - 1] : "";

    // Distinguish subtraction operator (`a - 5`) vs unary negative sign (`at -20 C`)
    if ((token.startsWith("-") || token.startsWith("+")) && /\d/.test(prevChar)) {
      token = token.slice(1);
    }
    // Skip chemical formula subscripts preceded directly by a letter (checked separately in extractChemicalFormulas)
    if (/[A-Za-z]/.test(prevChar)) continue;
    // Skip alloy codes where digits sit directly between uppercase tokens like 316L when preceded by letters
    if (nextChar && /[a-zA-Z]/.test(nextChar)) {
      // Keep if followed by a known scientific unit prefix (nm, um, mm, cm, wt, vol, kV, MPa, GPa, ms, Hz, mL, etc.)
      const suffix = cleaned.slice(end, end + 8);
      if (!/^(?:wt%|vol%|at%|mol%|nm|µm|um|mm|cm|km|mg|kg|mL|ml|µL|uL|kV|mV|MV|Pa|kPa|MPa|GPa|Hz|kHz|MHz|GHz|ms|ns|ps|min|hr|hrs|sec|s\b|K\b|C\b|HV\d*|dB|eV|keV|MeV|W\b|kW|MW|m\b|g\b|L\b|A\b|V\b|J\b|kJ|MJ|mol|ppm|ppb|rpm|deg)/i.test(suffix)) {
        // Check if pure number before punctuation/space isn't matched here anyway
        if (!/^[a-zA-Z]+/.test(suffix)) {
          out.push(token.toLowerCase());
        }
        continue;
      }
    }
    // Normalize "+40" -> "40" so explicit plus matches implicit positive, while keeping "-40" distinct
    const normalized = token.startsWith("+") ? token.slice(1) : token;
    out.push(normalized.toLowerCase());
  }
  return out.sort();
}

function multisetDiff(orig: string[], rewritten: string[]): { missing: string[]; added: string[] } {
  const counts = new Map<string, number>();
  for (const x of orig) counts.set(x, (counts.get(x) ?? 0) + 1);
  const added: string[] = [];
  for (const y of rewritten) {
    const c = counts.get(y) ?? 0;
    if (c > 0) counts.set(y, c - 1);
    else added.push(y);
  }
  const missing: string[] = [];
  for (const [k, c] of counts.entries()) {
    for (let i = 0; i < c; i++) missing.push(k);
  }
  return { missing: missing.sort(), added: added.sort() };
}

const SCIENTIFIC_UNIT_RE =
  /(?<=\d\s*)(?:wt%|vol%|at%|mol%|°C|°F|MPa|GPa|kPa|Pa|HV1|HV\d*|nm|µm|μm|um|mm|cm|m²\/s|m2\/s|mg\/kg|mg\/mL|µg\/mL|kg|mg|mL|µL|kV|mV|eV|keV|MeV|GHz|MHz|kHz|Hz|kJ|MJ|ms|ns|ppm|ppb|rpm|dB|mol|K)(?![A-Za-z])/g;

export function extractScientificUnits(text: string): string[] {
  const cleaned = stripProtectedAndCitations(text);
  const matches = cleaned.match(SCIENTIFIC_UNIT_RE) || [];
  return Array.from(new Set(matches.map((u) => u.trim())));
}

// Chemical formulas & alloy grades: TiO2, Al2O3, Ca10(PO4)6(OH)2, H2O, CO2, SS316L, Ti6Al4V
const CHEMICAL_FORMULA_RE =
  /\b(?:(?:[A-Z][a-z]?\d*|\([A-Z][a-z]?\d*\)\d*){2,}|(?:SS)?\d{3}L?|Ti\d*Al\d*V)\b/g;

export function extractChemicalFormulas(text: string): string[] {
  const cleaned = stripProtectedAndCitations(text);
  const raw = cleaned.match(CHEMICAL_FORMULA_RE) || [];
  // Filter out plain capitalized English words or common abbreviations without digits
  return Array.from(
    new Set(
      raw.filter((tok) => /\d/.test(tok) && !/^(?:Fig|Eq|Table|Ref|Sec|Vol|No)\d+$/i.test(tok))
    )
  );
}

const EQUATION_SPAN_RE =
  /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<!\$)\$(?!\$|\s)[^$\n]+?(?<!\$|\s)\$(?!\$)/g;

export function extractInlineEquations(text: string): string[] {
  const raw = text.match(EQUATION_SPAN_RE) || [];
  return raw.filter((eq) => {
    if (eq.startsWith("$$") || eq.startsWith("\\[") || eq.startsWith("\\(")) return true;
    const inner = eq.slice(1, -1).trim();
    return /[\\^_=+\-*/{}()<>|]/.test(inner);
  });
}

const POLARITY_PAIRS: Array<{ label: string; pos: RegExp; neg: RegExp }> = [
  {
    label: "increase vs decrease",
    pos: /\b(?:increas(?:e|ed|es|ing)|ris(?:e|es|ing)|rose|climbed|elevat(?:e|ed|es)|grew)\b/i,
    neg: /\b(?:decreas(?:e|ed|es|ing)|declin(?:e|ed|es|ing)|dropp(?:ed|ing)|fell|reduc(?:e|ed|es|ing))\b/i,
  },
  {
    label: "higher vs lower",
    pos: /\b(?:higher|greater|larger)\b/i,
    neg: /\b(?:lower|smaller|lesser)\b/i,
  },
  {
    label: "promote vs inhibit",
    pos: /\b(?:promot(?:e|ed|es|ing)|enhanc(?:e|ed|es|ing)|stimulat(?:e|ed|es|ing)|accelerat(?:e|ed|es|ing)|improv(?:e|ed|es|ing))\b/i,
    neg: /\b(?:inhibit(?:ed|s|ing)?|suppress(?:ed|es|ing)?|block(?:ed|s|ing)?|prevent(?:ed|s|ing)?|worsen(?:ed|s|ing)?|degrad(?:e|ed|es|ing))\b/i,
  },
  {
    label: "significant vs not significant",
    pos: /\b(?:statistically\s+)?significant(?:ly)?\b/i,
    neg: /\b(?:not|no|insignificant|non[- ]significant)\s+(?:statistically\s+)?significant|\binsignificant\b|\bnon[- ]significant\b/i,
  },
  {
    label: "positive vs negative correlation",
    pos: /\bpositive(?:ly)?\s+correlat/i,
    neg: /\bnegative(?:ly)?\s+correlat/i,
  },
  {
    label: "effective vs ineffective",
    pos: /\beffective(?:ly)?\b/i,
    neg: /\bineffective(?:ly)?\b|\bnot\s+effective\b/i,
  },
];

function detectRelationshipInversions(original: string, rewritten: string): string[] {
  const inversions: string[] = [];
  for (const pair of POLARITY_PAIRS) {
    const oPos = pair.pos.test(original);
    const oNeg = pair.neg.test(original);
    const rPos = pair.pos.test(rewritten);
    const rNeg = pair.neg.test(rewritten);

    // Only flag clear single-polarity flips (avoid false positives when sentence mentions both directions)
    if (oPos && !oNeg && rNeg && !rPos) {
      inversions.push(`Relationship flipped (${pair.label}: original positive, rewrite negative)`);
    } else if (oNeg && !oPos && rPos && !rNeg) {
      inversions.push(`Relationship flipped (${pair.label}: original negative, rewrite positive)`);
    }
  }
  return inversions;
}

/**
 * Deterministic verification that a rewritten passage preserves every empirical number, sign,
 * exponent, scientific unit, chemical formula, equation, citation, protected token, and directional finding.
 */
export function verifyFactualIntegrity(
  original: string,
  rewritten: string,
  requiredTokens: string[] = []
): FactualIntegrityReport {
  const issues: FactualIntegrityIssue[] = [];
  const origNums = extractNumericMultiset(original);
  const newNums = extractNumericMultiset(rewritten);
  const { missing: missingNumbers, added: addedNumbers } = multisetDiff(origNums, newNums);

  const numbersPreservedPct =
    origNums.length === 0
      ? 100
      : Math.round(((origNums.length - missingNumbers.length) / origNums.length) * 1000) / 10;

  if (missingNumbers.length > 0 || addedNumbers.length > 0) {
    issues.push({
      type: "number_changed",
      severity: "critical",
      message: `Numeric mismatch: missing [${missingNumbers.join(", ") || "none"}], added [${addedNumbers.join(", ") || "none"}].`,
    });
  }

  const origUnits = extractScientificUnits(original);
  const newUnitsSet = new Set(extractScientificUnits(rewritten));
  const missingUnits = origUnits.filter((u) => !newUnitsSet.has(u) && !rewritten.includes(u));
  if (missingUnits.length > 0) {
    issues.push({
      type: "unit_changed",
      severity: "critical",
      message: `Missing scientific unit(s): ${missingUnits.join(", ")}.`,
    });
  }

  const origFormulas = extractChemicalFormulas(original);
  const missingFormulas = origFormulas.filter((f) => !rewritten.includes(f));
  if (missingFormulas.length > 0) {
    issues.push({
      type: "formula_changed",
      severity: "critical",
      message: `Missing chemical/alloy formula(s): ${missingFormulas.join(", ")}.`,
    });
  }

  const origEqs = extractInlineEquations(original);
  const missingEquations = origEqs.filter((eq) => !rewritten.includes(eq));
  if (missingEquations.length > 0) {
    issues.push({
      type: "equation_missing",
      severity: "critical",
      message: `Missing equation(s): ${missingEquations.join(", ")}.`,
    });
  }

  const origCites = extractCitationStrings(original);
  const missingCitations = origCites.filter((c) => !rewritten.includes(c));
  if (missingCitations.length > 0) {
    issues.push({
      type: "citation_missing",
      severity: "high",
      message: `Missing citation(s): ${missingCitations.join(", ")}.`,
    });
  }

  const missingTokens = requiredTokens.filter((t) => !rewritten.includes(t));
  if (missingTokens.length > 0) {
    issues.push({
      type: "token_missing",
      severity: "critical",
      message: `Missing protected token(s): ${missingTokens.join(", ")}.`,
    });
  }

  const relationshipInversions = detectRelationshipInversions(original, rewritten);
  for (const inv of relationshipInversions) {
    issues.push({
      type: "relationship_inversion",
      severity: "high",
      message: inv,
    });
  }

  const preserved = issues.length === 0;
  return {
    preserved,
    needsHumanReview: !preserved,
    numbersPreservedPct,
    missingNumbers,
    addedNumbers,
    missingUnits,
    missingFormulas,
    missingEquations,
    missingCitations,
    missingTokens,
    relationshipInversions,
    issues,
  };
}
