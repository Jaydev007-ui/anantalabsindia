// Chetak 1.1 — Automatic Live Internet & Q1 Academic Literature Search Engine
// Parallel zero-key live retrieval across OpenAlex (Q1 journals), arXiv, and Wikipedia.

export interface VerifiedSource {
  id: string; // e.g., "S1", "S2"
  title: string;
  authors?: string;
  year?: number;
  venue?: string;
  citations?: number;
  doi?: string;
  url: string;
  sourceType: "journal" | "preprint" | "encyclopedia" | "web";
  snippet: string;
}

const STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "for", "of", "to", "in", "on", "at", "by", "with",
  "is", "are", "was", "were", "be", "been", "being", "can", "could", "should", "would",
  "what", "why", "how", "when", "where", "who", "which", "give", "me", "write", "explain",
  "about", "please", "make", "tell", "describe", "summarize", "summary", "paper", "q1",
  "scientific", "introduction", "detailed", "complete", "analysis", "analyze", "latest",
  "research", "recent", "using", "from", "into", "their", "this", "that", "these", "those",
]);

export function extractSearchQuery(rawPrompt: string): string {
  const cleaned = rawPrompt
    .replace(/[^\w\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = cleaned.split(" ").filter((w) => w.length > 2 && !STOP_WORDS.has(w.toLowerCase()));
  if (words.length >= 2) return words.slice(0, 8).join(" ");
  return cleaned.slice(0, 80);
}

export function shouldAutoSearchWeb(prompt: string, hasAttachment: boolean): boolean {
  const p = prompt.trim().toLowerCase();
  if (p.length < 6) return false;
  // Skip trivial greetings
  if (/^(hi|hello|hey|thanks|thank you|ok|okay|good morning|good evening|bye)[!.\s]*$/.test(p)) {
    return false;
  }
  // If user uploaded a document and is only asking to summarize it without asking for external refs
  if (hasAttachment && !/\b(compare|literature|recent|latest|cite|citation|q1|reference|state of the art|sota|web|search)\b/i.test(p)) {
    return false;
  }
  return true;
}

function reconstructOpenAlexAbstract(invertedIndex: Record<string, number[]> | null | undefined): string {
  if (!invertedIndex || typeof invertedIndex !== "object") return "";
  const pairs: Array<[number, string]> = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (pos < 120) pairs.push([pos, word]);
    }
  }
  pairs.sort((a, b) => a[0] - b[0]);
  return pairs.map((p) => p[1]).join(" ").slice(0, 650);
}

async function fetchWithTimeout(url: string, timeoutMs = 4500, headers?: Record<string, string>): Promise<Response | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Chetak-1.1-Scientific-Engine/1.1 (Ananta Labs India; mailto:research@anantalabsindia.org)",
        ...(headers || {}),
      },
      cache: "no-store",
    });
    clearTimeout(timer);
    return res.ok ? res : null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

async function searchOpenAlex(query: string, limit = 4): Promise<Omit<VerifiedSource, "id">[]> {
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(
    query
  )}&per-page=${limit}&sort=relevance_score:desc&select=title,authorships,publication_year,cited_by_count,doi,primary_location,abstract_inverted_index`;
  const res = await fetchWithTimeout(url, 4500);
  if (!res) return [];
  try {
    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const out: Omit<VerifiedSource, "id">[] = [];
    for (const item of results) {
      const title = String(item?.title || "").trim();
      if (!title) continue;
      const authors = Array.isArray(item?.authorships)
        ? item.authorships
            .slice(0, 3)
            .map((a: { author?: { display_name?: string } }) => a?.author?.display_name)
            .filter(Boolean)
            .join(", ")
        : "";
      const venue = item?.primary_location?.source?.display_name || "Peer-Reviewed Journal";
      const doiRaw = item?.doi ? String(item.doi) : "";
      const landingUrl = item?.primary_location?.landing_page_url || doiRaw || "https://openalex.org";
      const abstractText = reconstructOpenAlexAbstract(item?.abstract_inverted_index);
      out.push({
        title,
        authors: authors || undefined,
        year: typeof item?.publication_year === "number" ? item.publication_year : undefined,
        venue,
        citations: typeof item?.cited_by_count === "number" ? item.cited_by_count : undefined,
        doi: doiRaw ? doiRaw.replace(/^https?:\/\/doi\.org\//i, "") : undefined,
        url: doiRaw || landingUrl,
        sourceType: "journal",
        snippet: abstractText || `Published in ${venue} (${item?.publication_year || "n.d."}).`,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchArxiv(query: string, limit = 3): Promise<Omit<VerifiedSource, "id">[]> {
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(
    query
  )}&start=0&max_results=${limit}&sortBy=relevance&sortOrder=descending`;
  const res = await fetchWithTimeout(url, 4500);
  if (!res) return [];
  try {
    const xml = await res.text();
    const entries = xml.split("<entry>").slice(1);
    const out: Omit<VerifiedSource, "id">[] = [];
    for (const entry of entries) {
      const title = (entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] || "").replace(/\s+/g, " ").trim();
      const summary = (entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] || "").replace(/\s+/g, " ").trim();
      const idUrl = (entry.match(/<id>([\s\S]*?)<\/id>/)?.[1] || "").trim();
      const published = (entry.match(/<published>(\d{4})/)?.[1] || "").trim();
      const authorMatches = [...entry.matchAll(/<name>([\s\S]*?)<\/name>/g)]
        .slice(0, 3)
        .map((m) => m[1].trim());
      if (!title || !idUrl) continue;
      out.push({
        title,
        authors: authorMatches.join(", ") || undefined,
        year: published ? Number(published) : undefined,
        venue: "arXiv",
        url: idUrl,
        sourceType: "preprint",
        snippet: summary.slice(0, 600),
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchWikipedia(query: string): Promise<Omit<VerifiedSource, "id">[]> {
  const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query
  )}&srlimit=2&format=json&origin=*`;
  const res = await fetchWithTimeout(searchUrl, 3500);
  if (!res) return [];
  try {
    const data = await res.json();
    const hits = Array.isArray(data?.query?.search) ? data.query.search : [];
    const out: Omit<VerifiedSource, "id">[] = [];
    for (const hit of hits.slice(0, 2)) {
      const pageTitle = String(hit?.title || "").trim();
      if (!pageTitle) continue;
      const sumRes = await fetchWithTimeout(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(pageTitle.replace(/ /g, "_"))}`,
        3000
      );
      if (sumRes) {
        const sumData = await sumRes.json();
        const extract = String(sumData?.extract || "").trim();
        const pageUrl = sumData?.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(pageTitle)}`;
        if (extract) {
          out.push({
            title: pageTitle,
            venue: "Wikipedia Scientific Reference",
            url: pageUrl,
            sourceType: "encyclopedia",
            snippet: extract.slice(0, 600),
          });
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Automatically searches OpenAlex (Q1 journals), arXiv, and Wikipedia in parallel,
 * deduplicates by title, and returns ranked, citation-tagged VerifiedSource items.
 */
export async function runAutoScientificWebSearch(rawPrompt: string): Promise<{
  query: string;
  sources: VerifiedSource[];
}> {
  const query = extractSearchQuery(rawPrompt);
  if (!query) return { query: "", sources: [] };

  const [openAlexRes, arxivRes, wikiRes] = await Promise.all([
    searchOpenAlex(query, 4),
    searchArxiv(query, 3),
    searchWikipedia(query),
  ]);

  // Prefer peer-reviewed journals & arXiv preprints; only add Wikipedia if academic hits < 4
  const combined =
    openAlexRes.length + arxivRes.length >= 4
      ? [...openAlexRes, ...arxivRes]
      : [...openAlexRes, ...arxivRes, ...wikiRes];
  const seen = new Set<string>();
  const deduped: VerifiedSource[] = [];

  for (const item of combined) {
    const key = item.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push({
      ...item,
      id: `S${deduped.length + 1}`,
    });
    if (deduped.length >= 6) break;
  }

  return { query, sources: deduped };
}

export function formatSourcesForPrompt(sources: VerifiedSource[]): string {
  if (!sources.length) return "";
  return sources
    .map((s) => {
      const metaParts = [
        s.authors ? `Authors: ${s.authors}` : null,
        s.venue ? `Venue: ${s.venue}` : null,
        s.year ? `Year: ${s.year}` : null,
        typeof s.citations === "number" ? `Citations: ${s.citations}` : null,
        s.doi ? `DOI: ${s.doi}` : null,
        `URL: ${s.url}`,
      ].filter(Boolean);
      return `[${s.id}] ${s.title}\n${metaParts.join(" | ")}\nAbstract/Excerpt: ${s.snippet}`;
    })
    .join("\n\n");
}
