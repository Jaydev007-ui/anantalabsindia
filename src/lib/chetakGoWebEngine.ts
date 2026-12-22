// Chetak GO — Zero-API Open-Internet Fetch, Deterministic Math & BM25 Composer Engine
// Strictly key-free public endpoints ONLY (NO Groq/NVIDIA/OpenAI/Gemini, NO OpenAlex/CrossRef/arXiv).

export interface GoWebSnippet {
  title: string;
  text: string;
  url: string;
  source: "duckduckgo" | "news" | "wikipedia" | "stackoverflow" | "web" | "searxng";
  publishedAt?: string;
  publishedYear?: number;
}

export interface GoMathResult {
  expression: string;
  result: string;
  steps: string;
}

export interface GoWebRetrievalResult {
  query: string;
  rawCount: number;
  rankedFacts: GoWebSnippet[];
  compactContext: string;
  sourcesUsed: string[];
}

export interface GoComposerProfile {
  intentCategory: string;
  responseStyle: string;
  needsMath: boolean;
  isCoding: boolean;
  wantsComparison: boolean;
  wantsDraft: boolean;
}

const STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "for", "of", "to", "in", "on", "at", "by", "with",
  "is", "are", "was", "were", "be", "been", "being", "am", "can", "could", "should", "would",
  "will", "shall", "may", "might", "do", "does", "did", "have", "has", "had",
  "what", "why", "how", "when", "where", "who", "which", "whose", "whom",
  "give", "me", "my", "mine", "you", "your", "us", "our", "we", "i", "it", "its",
  "write", "explain", "about", "please", "make", "tell", "describe", "summarize",
  "show", "list", "find", "help", "need", "want", "know", "this", "that", "these", "those",
  "from", "into", "their", "them", "they", "some", "any", "very", "just", "also", "like",
  "good", "best", "more", "most", "much", "many", "new", "use", "using", "used",
]);

const JUNK_TEXT_RE = /\b(cookie policy|accept all cookies|privacy policy|terms of service|sign up for our newsletter|subscribe now|javascript is disabled|enable javascript|all rights reserved|advertisement|click here to|log in to continue|create an account)\b/i;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/&hellip;/gi, "…")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : " ";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : " ";
    });
}

function stripHtmlTags(html: string, preserveCode = false): string {
  let text = html;
  if (preserveCode) {
    text = text
      .replace(/<pre[^>]*>\s*<code[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_, code) => {
        return `\n\`\`\`\n${decodeHtmlEntities(code.replace(/<[^>]+>/g, ""))}\n\`\`\`\n`;
      })
      .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_, code) => {
        return `\`${decodeHtmlEntities(code.replace(/<[^>]+>/g, "")).trim()}\``;
      });
  }
  return decodeHtmlEntities(
    text
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
      .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
      .replace(/<header[\s\S]*?<\/header>/gi, " ")
      .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|li|h[1-6]|div|tr)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function tokenizeQuery(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9+#.\s-]/g, " ")
        .split(/\s+/)
        .map((w) => w.replace(/^[-.]+|[-.]+$/g, ""))
        .filter((w) => w.length >= 2 && !STOP_WORDS.has(w))
    )
  );
}

function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  if (Math.abs(n) >= 1e9 || (Math.abs(n) > 0 && Math.abs(n) < 1e-6)) {
    return n.toExponential(4).replace(/\.?0+e/, "e");
  }
  return Number(n.toFixed(6)).toLocaleString("en-US", {
    maximumFractionDigits: 6,
  });
}

/**
 * Safe recursive-descent arithmetic evaluator (zero eval / zero Function).
 * Supports +, -, *, /, ^, parentheses, decimal numbers, and sqrt(...).
 */
function evaluateSafeArithmetic(rawExpr: string): number | null {
  const expr = rawExpr
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/−/g, "-")
    .replace(/π/g, String(Math.PI))
    .replace(/\s+/g, "");

  if (!expr || expr.length > 120) return null;
  if (!/^[0-9+\-*/^().sqrt]+$/i.test(expr)) return null;

  let pos = 0;

  const peek = () => expr[pos] || "";

  const parseExpression = (): number => {
    let left = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = expr[pos++];
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parsePower();
    while (peek() === "*" || peek() === "/") {
      const op = expr[pos++];
      const right = parsePower();
      if (op === "/") {
        if (right === 0) throw new Error("Division by zero");
        left /= right;
      } else {
        left *= right;
      }
    }
    return left;
  };

  const parsePower = (): number => {
    const base = parseUnary();
    if (peek() === "^") {
      pos++;
      const exp = parsePower();
      if (Math.abs(exp) > 1000) throw new Error("Exponent out of range");
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (peek() === "+") {
      pos++;
      return parseUnary();
    }
    if (peek() === "-") {
      pos++;
      return -parseUnary();
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    if (expr.slice(pos, pos + 5).toLowerCase() === "sqrt(") {
      pos += 5;
      const val = parseExpression();
      if (peek() !== ")" || val < 0) throw new Error("Invalid sqrt");
      pos++;
      return Math.sqrt(val);
    }
    if (peek() === "(") {
      pos++;
      const val = parseExpression();
      if (peek() !== ")") throw new Error("Unmatched parenthesis");
      pos++;
      return val;
    }
    const start = pos;
    let seenDot = false;
    while (pos < expr.length) {
      const ch = expr[pos];
      if (ch >= "0" && ch <= "9") {
        pos++;
      } else if (ch === "." && !seenDot) {
        seenDot = true;
        pos++;
      } else {
        break;
      }
    }
    if (start === pos) throw new Error("Expected number");
    const num = Number(expr.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error("Invalid number");
    return num;
  };

  try {
    const val = parseExpression();
    if (pos !== expr.length || !Number.isFinite(val)) return null;
    return val;
  } catch {
    return null;
  }
}

export function tryDeterministicMath(prompt: string): GoMathResult | null {
  const clean = prompt.trim();
  if (!clean || clean.length > 180) return null;

  // 1. Everyday percentages: "15% of 2400", "what is 20 percent of 500?"
  const pctMatch = clean.match(
    /^(?:what\s+is\s+|calculate\s+|find\s+)?(-?\d+(?:\.\d+)?)\s*(?:%|percent)\s+of\s+(-?\d+(?:\.\d+)?)\s*\??$/i
  );
  if (pctMatch) {
    const pct = Number(pctMatch[1]);
    const base = Number(pctMatch[2]);
    if (Number.isFinite(pct) && Number.isFinite(base)) {
      const ans = (pct / 100) * base;
      return {
        expression: `${pct}% of ${base}`,
        result: formatNumber(ans),
        steps: `$$\\frac{${pct}}{100} \\times ${base} = ${formatNumber(ans)}$$`,
      };
    }
  }

  // 2. Common unit conversions
  const unitMatch = clean.match(
    /^(?:convert\s+)?(-?\d+(?:\.\d+)?)\s*°?\s*(km|kilometers?|kilometres?|mi|miles?|m|meters?|metres?|ft|feet|foot|cm|centimeters?|in|inch|inches|kg|kilograms?|lb|lbs|pounds?|c|celsius|f|fahrenheit|l|liters?|litres?|gal|gallons?|gb|mb)\s+(?:to|in|into|=)\s+°?\s*(km|kilometers?|kilometres?|mi|miles?|m|meters?|metres?|ft|feet|foot|cm|centimeters?|in|inch|inches|kg|kilograms?|lb|lbs|pounds?|c|celsius|f|fahrenheit|l|liters?|litres?|gal|gallons?|gb|mb)\s*\??$/i
  );
  if (unitMatch) {
    const val = Number(unitMatch[1]);
    const norm = (u: string): string => {
      const l = u.toLowerCase();
      if (/^km|kilometer|kilometre/.test(l)) return "km";
      if (/^mi|mile/.test(l)) return "mi";
      if (/^m$|meter|metre/.test(l)) return "m";
      if (/^ft|feet|foot/.test(l)) return "ft";
      if (/^cm|centimeter/.test(l)) return "cm";
      if (/^in|inch/.test(l)) return "in";
      if (/^kg|kilogram/.test(l)) return "kg";
      if (/^lb|pound/.test(l)) return "lb";
      if (/^c$|celsius/.test(l)) return "C";
      if (/^f$|fahrenheit/.test(l)) return "F";
      if (/^l$|liter|litre/.test(l)) return "L";
      if (/^gal|gallon/.test(l)) return "gal";
      if (l === "gb") return "GB";
      if (l === "mb") return "MB";
      return l;
    };
    const from = norm(unitMatch[2]);
    const to = norm(unitMatch[3]);
    let out: number | null = null;
    let formula = "";

    const key = `${from}->${to}`;
    const factors: Record<string, [number, string]> = {
      "km->mi": [0.621371, `${val} × 0.621371`],
      "mi->km": [1.609344, `${val} × 1.609344`],
      "m->ft": [3.28084, `${val} × 3.28084`],
      "ft->m": [0.3048, `${val} × 0.3048`],
      "cm->in": [0.393701, `${val} × 0.393701`],
      "in->cm": [2.54, `${val} × 2.54`],
      "kg->lb": [2.204623, `${val} × 2.204623`],
      "lb->kg": [0.453592, `${val} × 0.453592`],
      "L->gal": [0.264172, `${val} × 0.264172`],
      "gal->L": [3.785412, `${val} × 3.785412`],
      "GB->MB": [1024, `${val} × 1024`],
      "MB->GB": [1 / 1024, `${val} ÷ 1024`],
    };

    if (factors[key]) {
      out = val * factors[key][0];
      formula = `${factors[key][1]} = ${formatNumber(out)} ${to}`;
    } else if (key === "C->F") {
      out = (val * 9) / 5 + 32;
      formula = `(${val} × 9/5) + 32 = ${formatNumber(out)} °F`;
    } else if (key === "F->C") {
      out = ((val - 32) * 5) / 9;
      formula = `(${val} − 32) × 5/9 = ${formatNumber(out)} °C`;
    }

    if (out !== null) {
      const displayTo = to === "C" || to === "F" ? `°${to}` : to;
      const displayFrom = from === "C" || from === "F" ? `°${from}` : from;
      return {
        expression: `${val} ${displayFrom} to ${displayTo}`,
        result: `${formatNumber(out)} ${displayTo}`,
        steps: `$$${formula}$$`,
      };
    }
  }

  // 3. Direct arithmetic expression: "what is (12 + 8) * 5?", "sqrt(144) + 2^3"
  const stripped = clean
    .replace(/^(?:what\s+is|calculate|compute|solve|evaluate)\s+/i, "")
    .replace(/[=?]+$/g, "")
    .trim();

  if (/[+\-*/^×÷−]|sqrt\s*\(/i.test(stripped) && /^[0-9+\-*/^×÷−().\sπsqrt]+$/i.test(stripped)) {
    const val = evaluateSafeArithmetic(stripped);
    if (val !== null) {
      return {
        expression: stripped,
        result: formatNumber(val),
        steps: `$$${stripped} = ${formatNumber(val)}$$`,
      };
    }
  }

  return null;
}

export function buildOpenWebQuery(rawPrompt: string): string {
  const cleaned = rawPrompt
    .replace(/[?!.,;:()[\]{}"'`]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const tokens = cleaned
    .split(" ")
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w.toLowerCase()));
  if (tokens.length >= 2) {
    return tokens.slice(0, 9).join(" ");
  }
  return cleaned.slice(0, 90);
}

export function isGreetingPrompt(prompt: string): boolean {
  const p = prompt.trim().toLowerCase().replace(/[!?.,]+$/g, "");
  return /^(hi+|hello+|hey+|hii+|namaste|good\s+(morning|afternoon|evening|night)|how\s+are\s+you|who\s+are\s+you|what\s+(is|are)\s+your\s+name|thanks?|thank\s+you|ok|okay|bye|goodbye|sup|yo)$/i.test(
    p
  );
}

function extractMaxRecentYear(text: string, maxCapYear = new Date().getFullYear()): number | undefined {
  const matches = text.match(/\b(20\d{2})\b/g);
  if (!matches) return undefined;
  let best = 0;
  for (const m of matches) {
    const y = Number(m);
    if (y >= 2000 && y <= maxCapYear && y > best) {
      best = y;
    }
  }
  return best > 0 ? best : undefined;
}

export function isBreakingOrVeryRecentPrompt(prompt: string): boolean {
  return /\b(today|tonight|now|right\s+now|breaking|news|this\s+week|this\s+month|latest|current|currently|live|score|price|cost|stock|share\s+price|exchange\s+rate|weather|forecast|who\s+won|launched|announced|release\s+date|update|election|standings)\b/i.test(
    prompt
  );
}

export function buildCurrentYearQuery(query: string, currentYear = new Date().getFullYear()): string {
  const trimmed = query.trim();
  if (!trimmed) return "";
  if (/\b(19|20)\d{2}\b/.test(trimmed)) return trimmed;
  return `${trimmed} ${currentYear}`;
}

function unwrapBingNewsUrl(rawUrl: string): string {
  const clean = decodeHtmlEntities(rawUrl.trim());
  try {
    const parsed = new URL(clean);
    const target = parsed.searchParams.get("url");
    return target ? decodeURIComponent(target) : clean;
  } catch {
    return clean;
  }
}

export function shouldFetchOpenInternetForGo(
  prompt: string,
  hasAttachment: boolean,
  profile: GoComposerProfile,
  mathResult: GoMathResult | null = null
): boolean {
  if (isGreetingPrompt(prompt)) return false;
  if (mathResult !== null) return false;

  const p = prompt.trim().toLowerCase();
  if (p.length < 4) return false;

  const currentYear = new Date().getFullYear();
  const dynamicYearRe = new RegExp(`\\b(${currentYear - 1}|${currentYear}|${currentYear + 1})\\b`);

  const hasExplicitLiveOrStatSignal =
    isBreakingOrVeryRecentPrompt(p) ||
    dynamicYearRe.test(p) ||
    /\b(recent|up\s*to\s*date|uptodate|newest|this\s+year|as\s+of|stats?|statistics?|figures?|numbers?|data|report|survey|index|population|gdp|economy|economic|inflation|unemployment|growth\s+rate|interest\s+rate|literacy|poverty|market\s+cap|valuation|revenue|net\s+worth|billionaires?|richest|wealthiest|largest|biggest|highest|lowest|fastest|top\s+\d+|best\s+|ranking|rankings?|leaderboard|benchmark|winner|champion|title|trophy|record|standings|ceo|president|prime\s+minister|pm|cm|governor|minister|leader|version|pricing|rate|schedule|crypto|bitcoin|btc|eth|gold|silver|petrol|diesel|nifty|sensex|nasdaq|s&p|forex|dollar|rupee|ai\s+models?|llm|search\s+(the\s+)?web|look\s+up|online)\b/i.test(
      p
    );

  if (hasExplicitLiveOrStatSignal) {
    return true;
  }

  // Skip live lookup for purely self-contained creative, writing, coding, or attached-document requests
  if (hasAttachment || profile.wantsDraft || profile.isCoding) {
    return false;
  }
  if (
    /\b(poem|story|joke|riddle|translate|grammar|rewrite|paraphrase|essay|letter|email|resume|cover\s+letter|recipe|workout|diet\s+plan|explain\s+(?:how|why)\s+(?:a|an|the)?\s*(?:photosynthesis|gravity|osmosis|recursion|binary\s+search))\b/i.test(
      p
    )
  ) {
    return false;
  }

  // Fetch 2026 live data automatically for general world-knowledge / entity factual questions
  return /\b(who\s+is|what\s+is\s+the|how\s+many|how\s+much|which\s+country|which\s+company|list\s+of|compare|vs\.?|versus)\b/i.test(
    p
  );
}

function isSafePublicHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes(".")) return false;
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.includes("duckduckgo.com") ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host === "::1" ||
      host.startsWith("[")
    ) {
      return false;
    }
    const lowerPath = parsed.pathname.toLowerCase();
    if (/\.(pdf|zip|exe|dmg|mp4|mp3|png|jpg|jpeg|webp|gif|svg|docx?|xlsx?|pptx?)$/i.test(lowerPath)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchTextWithTimeout(
  url: string,
  timeoutMs = 4000,
  maxBytes = 150_000,
  headers?: Record<string, string>
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
      redirect: "follow",
      headers: {
        "User-Agent": "Chetak-GO-Agent/1.0 (Ananta Labs India; +https://chetak.anantalabsindia.org)",
        Accept: "text/html,application/json,text/plain;q=0.9,*/*;q=0.5",
        ...(headers || {}),
      },
    });
    clearTimeout(timer);
    if (!res.ok) return null;

    if (!res.body) {
      const full = await res.text();
      return full.slice(0, maxBytes);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: false });
    let total = 0;
    let out = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      out += decoder.decode(value, { stream: true });
      if (total >= maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        break;
      }
    }
    out += decoder.decode();
    return out;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

async function fetchDuckDuckGoInstant(query: string): Promise<GoWebSnippet[]> {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const raw = await fetchTextWithTimeout(url, 4000, 120_000);
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as {
      Heading?: string;
      AbstractText?: string;
      AbstractURL?: string;
      Answer?: string;
      Definition?: string;
      DefinitionURL?: string;
      RelatedTopics?: Array<{ Text?: string; FirstURL?: string; Topics?: Array<{ Text?: string; FirstURL?: string }> }>;
    };
    const items: GoWebSnippet[] = [];
    if (data.Answer && String(data.Answer).trim().length > 3) {
      items.push({
        title: data.Heading || query,
        text: stripHtmlTags(String(data.Answer)),
        url: data.AbstractURL || "",
        source: "duckduckgo",
      });
    }
    if (data.AbstractText && data.AbstractText.trim().length > 20) {
      items.push({
        title: data.Heading || query,
        text: data.AbstractText.trim(),
        url: data.AbstractURL || "",
        source: "duckduckgo",
      });
    }
    if (data.Definition && data.Definition.trim().length > 15) {
      items.push({
        title: `${data.Heading || query} (Definition)`,
        text: data.Definition.trim(),
        url: data.DefinitionURL || "",
        source: "duckduckgo",
      });
    }
    const topics = Array.isArray(data.RelatedTopics) ? data.RelatedTopics : [];
    for (const t of topics) {
      if (items.length >= 5) break;
      if (t.Text && t.Text.trim().length > 25) {
        items.push({
          title: t.Text.split(" - ")[0].slice(0, 70),
          text: t.Text.trim(),
          url: t.FirstURL || "",
          source: "duckduckgo",
        });
      } else if (Array.isArray(t.Topics)) {
        for (const sub of t.Topics) {
          if (items.length >= 5) break;
          if (sub.Text && sub.Text.trim().length > 25) {
            items.push({
              title: sub.Text.split(" - ")[0].slice(0, 70),
              text: sub.Text.trim(),
              url: sub.FirstURL || "",
              source: "duckduckgo",
            });
          }
        }
      }
    }
    return items;
  } catch {
    return [];
  }
}

function decodeDdgRedirectUrl(href: string): string {
  const clean = decodeHtmlEntities(href.trim());
  try {
    const absolute = clean.startsWith("//") ? `https:${clean}` : clean;
    const u = new URL(absolute, "https://duckduckgo.com");
    const uddg = u.searchParams.get("uddg");
    if (uddg) return decodeURIComponent(uddg);
    if (absolute.startsWith("https://")) return absolute;
    return "";
  } catch {
    return "";
  }
}

function stripCdataAndEntities(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

async function fetchGoogleNewsRss(query: string, timeoutMs = 1500): Promise<GoWebSnippet[]> {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
  const xml = await fetchTextWithTimeout(url, timeoutMs, 90_000, {
    Accept: "application/rss+xml, application/xml, text/xml, */*",
  });
  if (!xml) return [];

  const currentYear = new Date().getFullYear();
  const maxAgeMs = 365 * 24 * 60 * 60 * 1000;
  const nowMs = Date.now();
  const parsed: Array<GoWebSnippet & { ts: number }> = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRe.exec(xml)) !== null) {
    const block = match[1];
    const titleRaw = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "";
    const linkRaw = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "";
    const pubDateRaw = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || "";
    const sourceRaw = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || "";

    const cleanTitle = stripCdataAndEntities(titleRaw).slice(0, 160);
    const link = stripCdataAndEntities(linkRaw);
    const sourceName = stripCdataAndEntities(sourceRaw).slice(0, 60);
    const ts = Date.parse(stripCdataAndEntities(pubDateRaw));
    if (!cleanTitle || !Number.isFinite(ts) || nowMs - ts > maxAgeMs) continue;

    const d = new Date(ts);
    const publishedAt = d.toISOString().slice(0, 10);
    const publishedYear = d.getUTCFullYear();
    parsed.push({
      title: cleanTitle,
      text: `${cleanTitle}${sourceName ? ` (${sourceName})` : ""} — Published ${publishedAt}`,
      url: link,
      source: "news",
      publishedAt,
      publishedYear,
      ts,
    });
  }

  parsed.sort((a, b) => b.ts - a.ts);
  const currentYearItems = parsed.filter((it) => it.publishedYear === currentYear);
  const finalItems = currentYearItems.length > 0 ? currentYearItems : parsed;
  return finalItems.slice(0, 7).map(({ ts: _ts, ...item }) => item);
}

async function fetchBingNewsRss(query: string, timeoutMs = 1500): Promise<GoWebSnippet[]> {
  const url = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss`;
  const xml = await fetchTextWithTimeout(url, timeoutMs, 90_000, {
    Accept: "application/rss+xml, application/xml, text/xml, */*",
  });
  if (!xml) return [];

  const currentYear = new Date().getFullYear();
  const maxAgeMs = 365 * 24 * 60 * 60 * 1000;
  const nowMs = Date.now();
  const parsed: Array<GoWebSnippet & { ts: number }> = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRe.exec(xml)) !== null) {
    const block = match[1];
    const titleRaw = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "";
    const descRaw = block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || "";
    const linkRaw = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "";
    const pubDateRaw = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || "";
    const sourceRaw =
      block.match(/<News:Source[^>]*>([\s\S]*?)<\/News:Source>/i)?.[1] ||
      block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] ||
      "";

    const cleanTitle = stripCdataAndEntities(titleRaw).slice(0, 160);
    const cleanDesc = stripCdataAndEntities(descRaw).slice(0, 420);
    const link = unwrapBingNewsUrl(stripCdataAndEntities(linkRaw));
    const sourceName = stripCdataAndEntities(sourceRaw).slice(0, 60);
    const ts = Date.parse(stripCdataAndEntities(pubDateRaw));
    if (!cleanTitle || !Number.isFinite(ts) || nowMs - ts > maxAgeMs) continue;

    const d = new Date(ts);
    const publishedAt = d.toISOString().slice(0, 10);
    const publishedYear = d.getUTCFullYear();
    const body = cleanDesc && cleanDesc.length >= 20 ? cleanDesc : cleanTitle;
    parsed.push({
      title: cleanTitle,
      text: `${body}${sourceName ? ` (${sourceName})` : ""} — Published ${publishedAt}`,
      url: link,
      source: "news",
      publishedAt,
      publishedYear,
      ts,
    });
  }

  parsed.sort((a, b) => b.ts - a.ts);
  const currentYearItems = parsed.filter((it) => it.publishedYear === currentYear);
  const finalItems = currentYearItems.length > 0 ? currentYearItems : parsed;
  return finalItems.slice(0, 7).map(({ ts: _ts, ...item }) => item);
}

async function fetchDuckDuckGoHtml(
  query: string,
  freshness: "m" | "y" = "y",
  timeoutMs = 1550
): Promise<GoWebSnippet[]> {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&df=${freshness}`;
  const html = await fetchTextWithTimeout(url, timeoutMs, 150_000, {
    "User-Agent":
      "Mozilla/5.0 (compatible; ChetakGO/1.0; +https://chetak.anantalabsindia.org)",
  });
  if (!html) return [];

  const currentYear = new Date().getFullYear();
  const results: GoWebSnippet[] = [];
  const blockRe = /<div[^>]*class="[^"]*result__body[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
  let match: RegExpExecArray | null;

  while ((match = blockRe.exec(html)) !== null && results.length < 6) {
    const block = match[1];
    if (/badge--ad|result--ad/i.test(block)) continue;

    const titleMatch = block.match(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!titleMatch) continue;

    const targetUrl = decodeDdgRedirectUrl(titleMatch[1]);
    if (!targetUrl || /duckduckgo\.com/i.test(targetUrl)) continue;

    const title = stripHtmlTags(titleMatch[2]).slice(0, 120);
    const snippetMatch = block.match(/<(?:a|div)[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/i);
    const snippet = snippetMatch ? stripHtmlTags(snippetMatch[1]) : "";

    if (title && snippet.length >= 25 && !JUNK_TEXT_RE.test(snippet)) {
      const publishedYear = extractMaxRecentYear(`${title} ${snippet}`, currentYear);
      results.push({ title, text: snippet, url: targetUrl, source: "duckduckgo", publishedYear });
    }
  }

  // Simpler fallback regex if DDG changes outer div structure
  if (results.length === 0) {
    const linkRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    const snipRe = /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
    const links = Array.from(html.matchAll(linkRe));
    const snips = Array.from(html.matchAll(snipRe));
    for (let i = 0; i < Math.min(links.length, snips.length, 6); i++) {
      const targetUrl = decodeDdgRedirectUrl(links[i][1]);
      const title = stripHtmlTags(links[i][2]).slice(0, 120);
      const snippet = stripHtmlTags(snips[i][1]);
      if (targetUrl && !/duckduckgo\.com/i.test(targetUrl) && snippet.length >= 25) {
        const publishedYear = extractMaxRecentYear(`${title} ${snippet}`, currentYear);
        results.push({ title, text: snippet, url: targetUrl, source: "duckduckgo", publishedYear });
      }
    }
  }

  return results;
}

async function fetchWikipediaSummaries(query: string, yearQuery?: string): Promise<GoWebSnippet[]> {
  const effectiveQuery = yearQuery || buildCurrentYearQuery(query);
  const currentYear = new Date().getFullYear();
  const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=4&srprop=snippet|timestamp&format=json&srsearch=${encodeURIComponent(effectiveQuery)}`;
  const raw = await fetchTextWithTimeout(searchUrl, 1600, 80_000);
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as {
      query?: { search?: Array<{ title?: string; snippet?: string; timestamp?: string }> };
    };
    const searchItems = (data.query?.search || []).filter(
      (s): s is { title: string; snippet?: string; timestamp?: string } => Boolean(s.title && s.title.trim())
    );
    const results: GoWebSnippet[] = [];

    // Emit 2026-anchored search snippets immediately (with edit timestamp!)
    for (const item of searchItems) {
      const cleanSnip = item.snippet ? stripHtmlTags(item.snippet) : "";
      if (cleanSnip.length < 30) continue;
      const updatedDate = item.timestamp ? item.timestamp.slice(0, 10) : undefined;
      const snippetYear = extractMaxRecentYear(`${item.title} ${cleanSnip}`, currentYear);
      const tsYear = updatedDate ? Number(updatedDate.slice(0, 4)) : undefined;
      results.push({
        title: item.title,
        text: cleanSnip,
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, "_"))}`,
        source: "wikipedia",
        publishedAt: updatedDate,
        publishedYear: snippetYear ?? (tsYear && Number.isFinite(tsYear) ? tsYear : undefined),
      });
    }

    const topItems = searchItems.slice(0, 2);
    const summaries = await Promise.allSettled(
      topItems.map(async (item): Promise<GoWebSnippet | null> => {
        const sumUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(item.title.replace(/ /g, "_"))}`;
        const sumRaw = await fetchTextWithTimeout(sumUrl, 1300, 80_000);
        if (!sumRaw) return null;
        const s = JSON.parse(sumRaw) as {
          title?: string;
          extract?: string;
          type?: string;
          content_urls?: { desktop?: { page?: string } };
        };
        if (s.type === "disambiguation" || !s.extract || s.extract.length < 40) return null;
        const updatedDate = item.timestamp ? item.timestamp.slice(0, 10) : undefined;
        const tsYear = updatedDate ? Number(updatedDate.slice(0, 4)) : undefined;
        const snippetYear = extractMaxRecentYear(`${s.title || item.title} ${s.extract}`, currentYear);
        return {
          title: s.title || item.title,
          text: s.extract.trim().slice(0, 900),
          url: s.content_urls?.desktop?.page || "",
          source: "wikipedia",
          publishedAt: updatedDate,
          publishedYear: snippetYear ?? (tsYear && tsYear === currentYear ? currentYear : undefined),
        };
      })
    );

    for (const r of summaries) {
      if (r.status === "fulfilled" && r.value !== null) {
        results.push(r.value);
      }
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchStackOverflowAnswers(query: string, timeoutMs = 1550): Promise<GoWebSnippet[]> {
  const fromDate = Math.floor((Date.now() - 2 * 365 * 24 * 3600 * 1000) / 1000);
  const url = `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=activity&fromdate=${fromDate}&site=stackoverflow&pagesize=3&q=${encodeURIComponent(query)}&filter=withbody`;
  const raw = await fetchTextWithTimeout(url, timeoutMs, 120_000);
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as {
      items?: Array<{
        title?: string;
        body?: string;
        link?: string;
        is_answered?: boolean;
        last_activity_date?: number;
      }>;
    };
    return (data.items || [])
      .filter((it) => it.title && it.body)
      .slice(0, 3)
      .map((it) => {
        const activityDate =
          typeof it.last_activity_date === "number" ? new Date(it.last_activity_date * 1000) : null;
        return {
          title: stripHtmlTags(it.title || "").slice(0, 120),
          text: stripHtmlTags(it.body || "", true).slice(0, 900),
          url: it.link || "",
          source: "stackoverflow" as const,
          publishedAt: activityDate ? activityDate.toISOString().slice(0, 10) : undefined,
          publishedYear: activityDate ? activityDate.getUTCFullYear() : undefined,
        };
      });
  } catch {
    return [];
  }
}

async function fetchSearxng(query: string, freshness: "m" | "y" = "y"): Promise<GoWebSnippet[]> {
  const base = (process.env.SEARXNG_URL || "").trim().replace(/\/$/, "");
  if (!base) return [];
  const timeRange = freshness === "m" ? "month" : "year";
  const url = `${base}/search?q=${encodeURIComponent(query)}&format=json&time_range=${timeRange}`;
  const raw = await fetchTextWithTimeout(url, 1550, 120_000);
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as {
      results?: Array<{ title?: string; content?: string; url?: string; publishedDate?: string }>;
    };
    const currentYear = new Date().getFullYear();
    return (data.results || [])
      .filter((r) => r.title && r.content && r.content.length >= 25)
      .slice(0, 6)
      .map((r) => {
        const ts = r.publishedDate ? Date.parse(r.publishedDate) : NaN;
        const publishedAt = Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : undefined;
        const publishedYear = Number.isFinite(ts)
          ? new Date(ts).getUTCFullYear()
          : extractMaxRecentYear(`${r.title || ""} ${r.content || ""}`, currentYear);
        return {
          title: stripHtmlTags(r.title || "").slice(0, 120),
          text: stripHtmlTags(r.content || "").slice(0, 600),
          url: r.url || "",
          source: "searxng" as const,
          publishedAt,
          publishedYear,
        };
      });
  } catch {
    return [];
  }
}

async function fetchPublicPageExcerpt(url: string, fallbackTitle: string): Promise<GoWebSnippet[]> {
  if (!isSafePublicHttpsUrl(url)) return [];
  const html = await fetchTextWithTimeout(url, 2800, 150_000);
  if (!html) return [];

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch ? stripHtmlTags(titleMatch[1]).slice(0, 110) : fallbackTitle;

  const cleanedHtml = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ");

  const blocks = Array.from(cleanedHtml.matchAll(/<(p|li)[^>]*>([\s\S]*?)<\/\1>/gi))
    .map((m) => stripHtmlTags(m[2]))
    .filter((t) => t.length >= 55 && t.length <= 550 && !JUNK_TEXT_RE.test(t))
    .slice(0, 5);

  if (blocks.length === 0) return [];
  return [
    {
      title: pageTitle || fallbackTitle,
      text: blocks.join(" "),
      url,
      source: "web",
    },
  ];
}

async function fetchStatArticleExcerpt(
  url: string,
  queryTerms: string[],
  fallbackTitle: string,
  timeoutMs = 1000
): Promise<GoWebSnippet[]> {
  if (!isSafePublicHttpsUrl(url) || queryTerms.length === 0) return [];
  const html = await fetchTextWithTimeout(url, timeoutMs, 130_000);
  if (!html) return [];

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch ? stripHtmlTags(titleMatch[1]).slice(0, 110) : fallbackTitle;

  const cleanedHtml = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ");

  const blocks = Array.from(cleanedHtml.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi))
    .map((m) => stripHtmlTags(m[1]))
    .filter((t) => {
      if (t.length < 60 || t.length > 500 || JUNK_TEXT_RE.test(t) || !/\d/.test(t)) return false;
      const lower = t.toLowerCase();
      return queryTerms.some((term) => lower.includes(term));
    })
    .slice(0, 3);

  if (blocks.length === 0) return [];
  const now = new Date();
  return [
    {
      title: pageTitle || fallbackTitle,
      text: blocks.join(" "),
      url,
      source: "web",
      publishedAt: now.toISOString().slice(0, 10),
      publishedYear: now.getFullYear(),
    },
  ];
}

function jaccardSimilarity(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const w of setA) {
    if (setB.has(w)) inter++;
  }
  return inter / (setA.size + setB.size - inter || 1);
}

export function rankAndCompressGoFacts(
  prompt: string,
  snippets: GoWebSnippet[],
  options?: { isCoding?: boolean; maxChars?: number }
): { rankedFacts: GoWebSnippet[]; compactContext: string } {
  const maxChars = options?.maxChars ?? 3000;
  const queryTerms = tokenizeQuery(prompt);

  // Split long excerpts into crisp candidate facts/paragraphs
  const candidates: GoWebSnippet[] = [];
  for (const sn of snippets) {
    const cleanText = sn.text.replace(/\s+/g, " ").trim();
    if (cleanText.length < 30 || JUNK_TEXT_RE.test(cleanText)) continue;

    if (cleanText.length > 520 && sn.source !== "stackoverflow") {
      const sentences = cleanText.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [cleanText];
      let chunk = "";
      for (const s of sentences) {
        if ((chunk + " " + s).trim().length > 420 && chunk.length >= 80) {
          candidates.push({ ...sn, text: chunk.trim() });
          chunk = s.trim();
        } else {
          chunk = `${chunk} ${s}`.trim();
        }
      }
      if (chunk.length >= 40) {
        candidates.push({ ...sn, text: chunk.trim() });
      }
    } else {
      candidates.push({ ...sn, text: cleanText });
    }
  }

  if (candidates.length === 0) {
    return { rankedFacts: [], compactContext: "" };
  }

  const currentYear = new Date().getFullYear();
  const todayIso = new Date().toISOString().slice(0, 10);
  const statUnitRe = /\d+(?:\.\d+)?\s*(?:%|per\s*cent|billion|million|trillion|crore|lakh|thousand|usd|\$|₹|€|£|rank|th\b|st\b|nd\b|rd\b)/i;

  // Strict current-year preference: when >= 3 fresh current-year candidates exist, drop clearly stale ones
  const currentYearCount = candidates.filter(
    (c) => c.publishedYear === currentYear || `${c.title} ${c.text}`.includes(String(currentYear))
  ).length;
  const activeCandidates =
    currentYearCount >= 3
      ? candidates.filter((c) => {
          const textAll = `${c.title} ${c.text}`;
          if (textAll.includes(String(currentYear)) || textAll.includes(String(currentYear - 1))) return true;
          const yr = c.publishedYear ?? extractMaxRecentYear(textAll, currentYear);
          return yr === undefined || yr > currentYear - 2;
        })
      : candidates;

  const pool = activeCandidates.length > 0 ? activeCandidates : candidates;

  const avgLen =
    pool.reduce((acc, c) => acc + c.text.split(/\s+/).length, 0) / pool.length || 40;

  // Compute simple IDF weights across candidate set
  const df = new Map<string, number>();
  for (const term of queryTerms) {
    let count = 0;
    for (const c of pool) {
      if (c.text.toLowerCase().includes(term) || c.title.toLowerCase().includes(term)) count++;
    }
    df.set(term, count);
  }

  const k1 = 1.4;
  const b = 0.7;
  const N = pool.length;

  const scored = pool.map((c) => {
    const bodyLower = c.text.toLowerCase();
    const titleLower = c.title.toLowerCase();
    const words = bodyLower.split(/\s+/);
    const dl = words.length || 1;
    let score = 0;

    for (const term of queryTerms) {
      let tf = 0;
      for (const w of words) {
        if (w.includes(term)) tf++;
      }
      if (tf > 0) {
        const docFreq = df.get(term) || 1;
        const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
        score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (dl / avgLen))));
      }
      if (titleLower.includes(term)) {
        score += 0.9;
      }
    }

    // Source trust & freshness boosts (strictly favor live dated news and recency-filtered results)
    if (c.source === "news") {
      score *= 1.45;
      if (c.publishedAt) {
        const ageDays = (Date.now() - Date.parse(c.publishedAt)) / (24 * 3600 * 1000);
        if (Number.isFinite(ageDays) && ageDays <= 30) score *= 1.15;
      }
    } else if (c.source === "duckduckgo") {
      score *= 1.25;
    } else if (c.source === "stackoverflow" && options?.isCoding) {
      score *= 1.35;
    } else if (c.source === "searxng") {
      score *= 1.15;
    } else if (c.source === "web") {
      score *= 1.3;
    } else if (c.source === "wikipedia") {
      score *= 0.98;
    }

    // Boost concrete quantitative statistics
    if (statUnitRe.test(c.text)) {
      score *= 1.25;
    }

    const detectedYear = c.publishedYear ?? extractMaxRecentYear(`${c.title} ${c.text}`, currentYear);
    if (detectedYear !== undefined) {
      if (detectedYear >= currentYear) score *= 1.45;
      else if (detectedYear === currentYear - 1) score *= 1.0;
      else if (detectedYear <= currentYear - 2) score *= 0.35;
    }

    return { item: c, score, tokens: tokenizeQuery(c.text) };
  });

  scored.sort((a, b) => b.score - a.score);

  const selected: GoWebSnippet[] = [];
  const selectedTokens: string[][] = [];
  const seenPrefixes = new Set<string>();
  let totalChars = 0;

  for (const s of scored) {
    if (selected.length >= 10) break;
    const prefix = s.item.text.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60);
    if (seenPrefixes.has(prefix)) continue;

    const dup = selectedTokens.some((toks) => jaccardSimilarity(toks, s.tokens) > 0.72);
    if (dup) continue;

    if (totalChars + s.item.text.length > maxChars && selected.length >= 3) continue;

    seenPrefixes.add(prefix);
    selected.push(s.item);
    selectedTokens.push(s.tokens);
    totalChars += s.item.text.length;
  }

  const header = `VERIFIED ${currentYear} LIVE DATA (Fetched ${todayIso} — ALL facts & statistics MUST reflect ${currentYear}; DO NOT substitute older pre-${currentYear} figures):`;
  const compactContext = [
    header,
    ...selected.map(
      (f, idx) => `${idx + 1}. ${f.publishedAt ? `[${f.publishedAt}] ` : ""}**${f.title}**: ${f.text}`
    ),
  ]
    .join("\n")
    .slice(0, maxChars);

  return { rankedFacts: selected, compactContext };
}

export async function fetchOpenInternetForGo(
  prompt: string,
  opts?: { isCoding?: boolean; maxChars?: number; fastTimeoutMs?: number }
): Promise<GoWebRetrievalResult> {
  const query = buildOpenWebQuery(prompt);
  if (!query) {
    return { query: "", rawCount: 0, rankedFacts: [], compactContext: "", sourcesUsed: [] };
  }

  const currentYear = new Date().getFullYear();
  const yearQuery = buildCurrentYearQuery(query, currentYear);
  const isBreaking = isBreakingOrVeryRecentPrompt(prompt);
  const freshness: "m" | "y" = isBreaking ? "m" : "y";
  const perSourceBudgetMs = opts?.fastTimeoutMs ?? 1600;
  const totalBudgetMs = perSourceBudgetMs + 300;
  const withTimeout = <T,>(promise: Promise<T>, fallback: T): Promise<T> =>
    Promise.race([
      promise,
      new Promise<T>((resolve) => setTimeout(() => resolve(fallback), perSourceBudgetMs)),
    ]);

  const tasks: Array<Promise<GoWebSnippet[]>> = [
    withTimeout(fetchBingNewsRss(yearQuery, perSourceBudgetMs), []),
    withTimeout(fetchGoogleNewsRss(yearQuery, perSourceBudgetMs), []),
    withTimeout(fetchWikipediaSummaries(query, yearQuery), []),
    withTimeout(fetchDuckDuckGoHtml(yearQuery, freshness, perSourceBudgetMs), []),
  ];
  if (opts?.isCoding) {
    tasks.push(withTimeout(fetchStackOverflowAnswers(query, perSourceBudgetMs), []));
  }
  if ((process.env.SEARXNG_URL || "").trim()) {
    tasks.push(withTimeout(fetchSearxng(yearQuery, freshness), []));
  }

  const settled = await Promise.race([
    Promise.allSettled(tasks),
    new Promise<PromiseSettledResult<GoWebSnippet[]>[]>((resolve) =>
      setTimeout(() => resolve([]), totalBudgetMs)
    ),
  ]);
  let allSnippets: GoWebSnippet[] = [];
  for (const res of settled) {
    if (res.status === "fulfilled" && Array.isArray(res.value)) {
      allSnippets = allSnippets.concat(res.value);
    }
  }

  // Fast 2026 stat enrichment: if fewer than 3 concrete stat-bearing snippets arrived,
  // extract query-matched numeric paragraphs from up to 2 decoded Bing News article URLs (1000ms cap)
  const statUnitRe = /\d+(?:\.\d+)?\s*(?:%|per\s*cent|billion|million|trillion|crore|lakh|thousand|usd|\$|₹|€|£|rank|th\b|st\b|nd\b|rd\b)/i;
  const statBearingCount = allSnippets.filter((s) => statUnitRe.test(s.text)).length;
  if (statBearingCount < 3) {
    const candidateUrls = Array.from(
      new Set(
        allSnippets
          .filter((s) => s.source === "news" && isSafePublicHttpsUrl(s.url) && !s.url.includes("news.google.com"))
          .map((s) => s.url)
      )
    ).slice(0, 2);

    if (candidateUrls.length > 0) {
      const qTerms = tokenizeQuery(query);
      const enriched = await Promise.allSettled(
        candidateUrls.map((u) => fetchStatArticleExcerpt(u, qTerms, query, 1000))
      );
      for (const e of enriched) {
        if (e.status === "fulfilled" && e.value.length > 0) {
          allSnippets = allSnippets.concat(e.value);
        }
      }
    }
  }

  // If a strict past-month breaking query returned zero snippets, broaden once to past-year
  if (allSnippets.length === 0 && freshness === "m") {
    const widened = await fetchDuckDuckGoHtml(yearQuery, "y", 1100);
    if (widened.length > 0) {
      allSnippets = allSnippets.concat(widened);
    }
  }

  const { rankedFacts, compactContext } = rankAndCompressGoFacts(prompt, allSnippets, {
    isCoding: opts?.isCoding,
    maxChars: opts?.maxChars ?? 3200,
  });

  const labelMap: Record<GoWebSnippet["source"], string> = {
    news: "Live News",
    duckduckgo: "DuckDuckGo",
    wikipedia: "Wikipedia",
    stackoverflow: "StackOverflow",
    web: "Open Web",
    searxng: "SearXNG",
  };
  const sourcesUsed = Array.from(new Set(allSnippets.map((s) => labelMap[s.source])));

  return {
    query,
    rawCount: allSnippets.length,
    rankedFacts,
    compactContext,
    sourcesUsed,
  };
}

function buildDraftTemplate(prompt: string): string {
  const lower = prompt.toLowerCase();
  if (/leave\s+(application|email|letter|request)/i.test(lower)) {
    return [
      "Here is a clean, ready-to-send leave email template:",
      "",
      "**Subject:** Leave Request — [Your Name] ([Start Date] to [End Date])",
      "",
      "Dear [Manager's Name],",
      "",
      "I am writing to request leave from **[Start Date]** to **[End Date]** due to [brief reason, e.g., personal / family / medical work]. I will complete my priority tasks before leaving and ensure smooth handover to [Colleague's Name, if applicable].",
      "",
      "Please let me know if this works for you. I will be reachable on phone/WhatsApp in case of anything urgent.",
      "",
      "Best regards,  ",
      "**[Your Name]**  ",
      "[Your Role / Contact Number]",
    ].join("\n");
  }

  if (/\b(email|letter|mail)\b/i.test(lower)) {
    return [
      "Here is a ready-to-customize email draft:",
      "",
      "**Subject:** [Clear, Specific Subject]",
      "",
      "Hi [Recipient's Name],",
      "",
      "I hope you are doing well. I am reaching out regarding **[topic / purpose from your request]**.",
      "",
      "- **Key Point:** [Add main detail or update]",
      "- **Next Step / Request:** [State clearly what you need and by when]",
      "",
      "Thank you for your time. Looking forward to hearing from you.",
      "",
      "Best regards,  ",
      "**[Your Name]**",
    ].join("\n");
  }

  return [
    "Here is a structured starter draft based on your request:",
    "",
    `> **Topic:** ${prompt.trim()}`,
    "",
    "- **Opening:** State your main point clearly in one sentence.",
    "- **Key Details:** Add 2–3 concise supporting points or action items.",
    "- **Closing:** End with a friendly, direct call to action.",
  ].join("\n");
}

function rankDocumentContext(prompt: string, groundingContext: string): string {
  const clean = groundingContext.replace(/\s+/g, " ").trim();
  const paragraphs = groundingContext
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length >= 40);

  const chunks = paragraphs.length >= 2 ? paragraphs : clean.match(/.{1,360}(?:\.\s|$)/g) || [clean];
  const snippets: GoWebSnippet[] = chunks.slice(0, 60).map((text, idx) => ({
    title: `Section ${idx + 1}`,
    text: text.trim(),
    url: "",
    source: "web",
  }));

  const { rankedFacts } = rankAndCompressGoFacts(prompt, snippets, { maxChars: 2400 });
  if (rankedFacts.length === 0) {
    return clean.slice(0, 1200);
  }
  const lead = rankedFacts[0].text;
  const details = rankedFacts.slice(1, 5).map((f) => `- ${f.text}`).join("\n");
  return details ? `${lead}\n\n### Relevant Details from Your Document\n${details}` : lead;
}

/**
 * Zero-API Answer Composer: delivers a clean, helpful Markdown answer when the
 * Sovereign Chetak 0.5B/3B model server is offline or not yet linked to Vercel.
 * Strictly zero References section and zero [1]/[S1] tags.
 */
export function composeZeroApiGoAnswer(params: {
  prompt: string;
  profile?: GoComposerProfile;
  rankedFacts: GoWebSnippet[];
  mathResult?: GoMathResult | null;
  groundingContext?: string;
}): string {
  const prompt = params.prompt.trim();
  const lower = prompt.toLowerCase();

  // 1. Warm greeting / identity
  if (isGreetingPrompt(prompt)) {
    if (/who\s+are\s+you|your\s+name/i.test(lower)) {
      return "I'm **Chetak GO** by Ananta Labs India — your fast, all-purpose everyday AI assistant. Ask me everyday questions, quick calculations, unit conversions, coding questions, or upload a document to analyze!";
    }
    if (/thanks?|thank\s+you/i.test(lower)) {
      return "You're welcome! Let me know if there's anything else I can help you with.";
    }
    if (/bye|goodbye/i.test(lower)) {
      return "Goodbye! Come back anytime you need quick answers or help.";
    }
    if (/how\s+are\s+you/i.test(lower)) {
      return "Doing great and ready to help! What would you like to explore or solve today?";
    }
    return "Hey! I'm **Chetak GO** — how can I help you today? You can ask me general questions, quick calculations, unit conversions, coding lookups, or attach a document.";
  }

  // 2. Deterministic Math / Unit Conversion
  if (params.mathResult) {
    return [
      `### Result`,
      `**${params.mathResult.expression}** = **${params.mathResult.result}**`,
      "",
      params.mathResult.steps,
    ].join("\n");
  }

  // 3. Attached Document Q&A (when no web facts override it)
  if (params.groundingContext && params.groundingContext.trim().length > 30 && params.rankedFacts.length === 0) {
    return [
      "Here are the most relevant points from your attached document:",
      "",
      rankDocumentContext(prompt, params.groundingContext),
    ].join("\n");
  }

  // 4. Draft template fallback when no web lookup was performed
  if (params.profile?.wantsDraft && params.rankedFacts.length === 0) {
    return buildDraftTemplate(prompt);
  }

  // 5. Live Open-Internet Fact Synthesis (clean Markdown, ZERO references/citation tags)
  if (params.rankedFacts.length > 0) {
    const leadFact = params.rankedFacts[0];
    const remaining = params.rankedFacts.slice(1, 6);
    const lines: string[] = [leadFact.text];

    if (remaining.length > 0) {
      lines.push("");
      lines.push(params.profile?.isCoding ? "### Helpful Solutions & Notes" : "### Key Points");
      for (const fact of remaining) {
        if (fact.text.includes("```")) {
          lines.push(`**${fact.title}**\n${fact.text}`);
        } else {
          const cleanTitle = fact.title && fact.title.length <= 75 ? `**${fact.title}:** ` : "";
          lines.push(`- ${cleanTitle}${fact.text}`);
        }
      }
    }

    return lines.join("\n");
  }

  return [
    "I couldn't find enough details for that exact question right now.",
    "",
    "- Try rephrasing with 2–5 clear keywords (e.g., *\"how does inverter AC save power\"* or *\"python sort dict by value\"*).",
    "- For instant math or unit conversions, type expressions like `18% of 4500` or `25 km to miles`.",
  ].join("\n");
}
