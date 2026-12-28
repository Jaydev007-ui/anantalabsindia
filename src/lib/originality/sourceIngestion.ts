// Chetak 1.2 — Source Ingestion & Open Academic Retrieval Pipeline
// Supports user text, DOCX, PDF, Crossref, OpenAlex, arXiv, and permitted web URLs.
// Enforces SSRF protection and robots.txt checks. Never claims access to Turnitin/iThenticate.

import type { SourceDocument } from "./types";

const USER_AGENT = "ChetakOriginalityBot/1.2 (+https://chetak.anantalabsindia.org; contact@anantalabsindia.org)";

export function isSafePublicUrl(rawUrl: string): { safe: boolean; reason?: string; parsed?: URL } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { safe: false, reason: "Invalid URL format." };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { safe: false, reason: "Only http and https URLs are permitted." };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return { safe: false, reason: "Private or local hostnames are blocked." };
  }

  // Block IPv4 loopback, RFC1918, link-local (including AWS/GCP metadata 169.254.169.254), and CGNAT
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return { safe: false, reason: "Private or metadata IP address ranges are blocked." };
    }
  }

  // Block IPv6 loopback/ULA/link-local
  if (host.includes(":") && (/^(?:fe80|fc|fd)/i.test(host) || host === "::" || host.startsWith("::ffff:127."))) {
    return { safe: false, reason: "Private IPv6 address ranges are blocked." };
  }

  return { safe: true, parsed };
}

/**
 * Parses robots.txt rules for User-agent: * / ChetakOriginalityBot and checks if targetPath is permitted.
 */
export function isAllowedByRobotsTxt(robotsTxt: string, targetPath: string): boolean {
  if (!robotsTxt || !robotsTxt.trim()) return true;
  const path = targetPath.startsWith("/") ? targetPath : `/${targetPath}`;
  const lines = robotsTxt.split(/\r?\n/);

  let inRelevantAgent = false;
  const allowRules: string[] = [];
  const disallowRules: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const directive = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (directive === "user-agent") {
      const ua = value.toLowerCase();
      inRelevantAgent = ua === "*" || ua.includes("chetakoriginalitybot");
      continue;
    }
    if (!inRelevantAgent) continue;

    if (directive === "disallow" && value) {
      disallowRules.push(value);
    } else if (directive === "allow" && value) {
      allowRules.push(value);
    }
  }

  const matchesRule = (rule: string) => {
    const escaped = rule
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*");
    return new RegExp(`^${escaped}`).test(path);
  };

  let bestAllow = -1;
  let bestDisallow = -1;
  for (const r of allowRules) {
    if (matchesRule(r) && r.length > bestAllow) bestAllow = r.length;
  }
  for (const r of disallowRules) {
    if (matchesRule(r) && r.length > bestDisallow) bestDisallow = r.length;
  }
  if (bestDisallow === -1) return true;
  return bestAllow >= bestDisallow;
}

export async function fetchPermittedUrlSource(url: string, maxChars = 50000): Promise<{
  source: SourceDocument | null;
  error?: string;
}> {
  const check = isSafePublicUrl(url);
  if (!check.safe || !check.parsed) {
    return { source: null, error: check.reason || "Blocked URL." };
  }

  const target = check.parsed;
  // Respect robots.txt
  try {
    const robotsUrl = `${target.origin}/robots.txt`;
    const rCtrl = new AbortController();
    const rTimer = setTimeout(() => rCtrl.abort(), 5000);
    const rRes = await fetch(robotsUrl, {
      signal: rCtrl.signal,
      headers: { "User-Agent": USER_AGENT },
      redirect: "manual",
    });
    clearTimeout(rTimer);
    if (rRes.ok) {
      const rText = await rRes.text();
      if (!isAllowedByRobotsTxt(rText, target.pathname + target.search)) {
        return { source: null, error: `Access disallowed by ${target.hostname}/robots.txt.` };
      }
    }
  } catch {
    // If robots.txt is unreachable, proceed conservatively with strict timeout
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(target.toString(), {
      signal: ctrl.signal,
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,text/plain;q=0.9" },
      redirect: "error", // prevent redirect-based SSRF
    });
    clearTimeout(timer);
    if (!res.ok) return { source: null, error: `Remote URL returned HTTP ${res.status}.` };

    const cType = (res.headers.get("content-type") || "").toLowerCase();
    if (!cType.includes("text/html") && !cType.includes("text/plain")) {
      return { source: null, error: "Unsupported content type (expected text/html or text/plain)." };
    }

    const rawBody = await res.text();
    const titleMatch = rawBody.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch
      ? titleMatch[1].replace(/\s+/g, " ").trim().slice(0, 200)
      : target.hostname + target.pathname;

    const plain = cType.includes("text/html")
      ? rawBody
          .replace(/<(?:script|style|noscript|svg|nav|footer|header)[^>]*>[\s\S]*?<\/(?:script|style|noscript|svg|nav|footer|header)>/gi, " ")
          .replace(/<[^>]+>/g, " ")
          .replace(/&nbsp;/g, " ")
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/\s+/g, " ")
          .trim()
      : rawBody.trim();

    if (!plain) return { source: null, error: "No readable text found at URL." };

    return {
      source: {
        id: `url_${target.hostname}_${Date.now()}`,
        title,
        url: target.toString(),
        sourceType: "web_url",
        retrievedAt: new Date().toISOString(),
        text: plain.slice(0, maxChars),
      },
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      source: null,
      error: err instanceof Error ? err.message : "Failed to fetch URL.",
    };
  }
}

/**
 * Queries open, legal academic repositories (Crossref, OpenAlex, arXiv) with proper metadata.
 */
export async function searchOpenAcademicRepositories(
  query: string,
  maxResults = 6
): Promise<SourceDocument[]> {
  const cleanQuery = (query || "").trim().slice(0, 300);
  if (!cleanQuery) return [];
  const retrievedAt = new Date().toISOString();
  const limit = Math.min(10, Math.max(1, maxResults));

  const results = await Promise.allSettled([
    // 1. Crossref works (DOI, title, authors, year, abstract)
    (async (): Promise<SourceDocument[]> => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8000);
      try {
        const res = await fetch(
          `https://api.crossref.org/works?query=${encodeURIComponent(cleanQuery)}&rows=${Math.ceil(limit / 2)}&select=DOI,title,author,published,abstract,URL`,
          { signal: ctrl.signal, headers: { "User-Agent": USER_AGENT } }
        );
        clearTimeout(t);
        if (!res.ok) return [];
        const data = (await res.json()) as {
          message?: {
            items?: Array<{
              DOI?: string;
              title?: string[];
              author?: Array<{ given?: string; family?: string }>;
              published?: { "date-parts"?: number[][] };
              abstract?: string;
              URL?: string;
            }>;
          };
        };
        const out: SourceDocument[] = [];
        for (const item of data?.message?.items || []) {
          const title = item.title?.[0]?.trim();
          const abstract = (item.abstract || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
          if (!title || !abstract) continue;
          const authors = (item.author || [])
            .map((a) => [a.given, a.family].filter(Boolean).join(" "))
            .filter(Boolean)
            .slice(0, 5)
            .join(", ");
          const year = item.published?.["date-parts"]?.[0]?.[0];
          out.push({
            id: `crossref:${item.DOI || title.slice(0, 40)}`,
            title,
            author: authors || undefined,
            year: Number.isFinite(year) ? year : undefined,
            doi: item.DOI || undefined,
            url: item.URL || (item.DOI ? `https://doi.org/${item.DOI}` : undefined),
            sourceType: "crossref",
            retrievedAt,
            text: abstract,
          });
        }
        return out;
      } catch {
        clearTimeout(t);
        return [];
      }
    })(),

    // 2. OpenAlex works (reconstruct abstract_inverted_index)
    (async (): Promise<SourceDocument[]> => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8000);
      try {
        const res = await fetch(
          `https://api.openalex.org/works?search=${encodeURIComponent(cleanQuery)}&per-page=${Math.ceil(limit / 2)}&select=id,doi,title,publication_year,authorships,abstract_inverted_index,primary_location`,
          { signal: ctrl.signal, headers: { "User-Agent": USER_AGENT } }
        );
        clearTimeout(t);
        if (!res.ok) return [];
        const data = (await res.json()) as {
          results?: Array<{
            id?: string;
            doi?: string;
            title?: string;
            publication_year?: number;
            authorships?: Array<{ author?: { display_name?: string } }>;
            abstract_inverted_index?: Record<string, number[]>;
            primary_location?: { landing_page_url?: string };
          }>;
        };
        const out: SourceDocument[] = [];
        for (const item of data?.results || []) {
          if (!item.title || !item.abstract_inverted_index) continue;
          const pairs: Array<[number, string]> = [];
          for (const [word, positions] of Object.entries(item.abstract_inverted_index)) {
            for (const pos of positions) pairs.push([pos, word]);
          }
          pairs.sort((a, b) => a[0] - b[0]);
          const abstract = pairs.map((p) => p[1]).join(" ").trim();
          if (!abstract) continue;
          const doi = item.doi ? item.doi.replace(/^https?:\/\/doi\.org\//i, "") : undefined;
          const author = (item.authorships || [])
            .map((a) => a.author?.display_name)
            .filter(Boolean)
            .slice(0, 5)
            .join(", ");
          out.push({
            id: `openalex:${doi || item.id || item.title.slice(0, 40)}`,
            title: item.title.trim(),
            author: author || undefined,
            year: item.publication_year || undefined,
            doi,
            url: item.primary_location?.landing_page_url || item.doi || item.id,
            sourceType: "openalex",
            retrievedAt,
            text: abstract,
          });
        }
        return out;
      } catch {
        clearTimeout(t);
        return [];
      }
    })(),

    // 3. arXiv API
    (async (): Promise<SourceDocument[]> => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8000);
      try {
        const res = await fetch(
          `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(cleanQuery)}&max_results=${Math.ceil(limit / 2)}`,
          { signal: ctrl.signal, headers: { "User-Agent": USER_AGENT } }
        );
        clearTimeout(t);
        if (!res.ok) return [];
        const xml = await res.text();
        const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) || [];
        const out: SourceDocument[] = [];
        for (const entry of entries) {
          const id = entry.match(/<id>([\s\S]*?)<\/id>/)?.[1]?.trim();
          const title = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1]?.replace(/\s+/g, " ").trim();
          const summary = entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1]?.replace(/\s+/g, " ").trim();
          const published = entry.match(/<published>(\d{4})/)?.[1];
          const authors = Array.from(entry.matchAll(/<name>([\s\S]*?)<\/name>/g))
            .map((m) => m[1].trim())
            .slice(0, 5)
            .join(", ");
          if (!title || !summary) continue;
          out.push({
            id: `arxiv:${id || title.slice(0, 40)}`,
            title,
            author: authors || undefined,
            year: published ? parseInt(published, 10) : undefined,
            url: id || undefined,
            sourceType: "arxiv",
            retrievedAt,
            text: summary,
          });
        }
        return out;
      } catch {
        clearTimeout(t);
        return [];
      }
    })(),
  ]);

  const combined: SourceDocument[] = [];
  const seenKey = new Set<string>();
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const doc of r.value) {
      const k = (doc.doi || doc.title).toLowerCase();
      if (seenKey.has(k)) continue;
      seenKey.add(k);
      combined.push(doc);
    }
  }
  return combined.slice(0, limit);
}
