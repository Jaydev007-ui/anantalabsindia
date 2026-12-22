// Chetak 1.1 — Automatic Live Internet & All-Tier Academic Journal Discovery Engine
// Parallel zero-key live retrieval across:
//   1. OpenAlex Journals/Sources API (discovers matching journals across ALL tiers: Q1, Q2, Q3, Q4 & open-access)
//   2. OpenAlex Works API (peer-reviewed articles across all journal tiers with DOIs & abstracts)
//   3. CrossRef Works API (global DOI registry covering Elsevier, Springer, IEEE, Wiley, MDPI, Taylor & Francis, etc.)
//   4. arXiv API (physics, mathematics, CS, engineering preprints)
//   5. Wikipedia REST API (foundational scientific reference fallback)

export interface VerifiedSource {
  id: string; // e.g., "S1", "S2"
  title: string;
  authors?: string;
  year?: number;
  venue?: string;
  citations?: number;
  doi?: string;
  url: string;
  sourceType: "journal" | "journal_venue" | "preprint" | "encyclopedia" | "web";
  snippet: string;
}

export function getAcademicRecencyWindow() {
  const now = new Date();
  const currentYear = now.getFullYear();
  return {
    todayIso: now.toISOString().slice(0, 10),
    currentYear,
    minRecentYear: currentYear - 1, // strict primary window (e.g., 2025–2026)
    fallbackMinYear: currentYear - 3, // fallback only if niche query returns < 3 hits
  };
}

export interface DiscoveredJournal {
  name: string;
  venueType?: "journal" | "conference";
  publisher?: string;
  issn?: string;
  isOpenAccess?: boolean;
  apcUsd?: number | null;
  twoYrCitedness?: number | null;
  hIndex?: number;
  worksCount?: number;
  citedByCount?: number;
  homepageUrl: string;
}

const STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "for", "of", "to", "in", "on", "at", "by", "with",
  "is", "are", "was", "were", "be", "been", "being", "can", "could", "should", "would",
  "what", "why", "how", "when", "where", "who", "which", "give", "me", "write", "explain",
  "about", "please", "make", "tell", "describe", "summarize", "summary", "paper", "q1", "q2", "q3", "q4",
  "scientific", "introduction", "detailed", "complete", "analysis", "analyze", "latest",
  "research", "recent", "using", "from", "into", "their", "this", "that", "these", "those",
  "find", "journals", "journal", "list", "all", "related", "topic", "words", "word", "long",
  "yes", "no", "pages", "page", "references", "refs", "diagrams", "graphs", "images", "thesis",
  "humanize", "springer", "ieee", "elsevier", "upload", "attached", "generate", "draft",
  "experimental", "data", "study", "review", "needed", "also", "want", "proper", "real", "actual",
  "good", "best", "better", "full", "entire", "whole", "improve", "edit", "revise", "rewrite",
  "help", "need", "based", "format", "section", "sections", "chapter", "chapters", "article",
  "manuscript", "document", "file", "findings", "results", "tables", "figures", "create", "build",
]);

function isJunkAcademicTitle(title: string): boolean {
  const clean = title.trim();
  if (clean.length < 15) return true;
  return /\b(pdf\/epub|pdf dumps?|exam dumps?|braindumps?|practice test|test bank|questions and answers|free download|download|froggy|please see attached|full text pdf|edição completa|epub|ebook|1z0-\d+|1d0-\d+|az-\d+|aws-\d+|dying,|pond\b)\b/i.test(
    clean
  );
}

export function extractSearchQuery(rawPrompt: string): string {
  const cleaned = rawPrompt
    .replace(/\b\d+\s*words?\b/gi, " ")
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
  if (/^(hi|hello|hey|thanks|thank you|ok|okay|good morning|good evening|bye)[!.\s]*$/.test(p)) {
    return false;
  }
  if (
    hasAttachment &&
    !/\b(compare|literature|recent|latest|cite|citation|journal|journals|q1|q2|q3|q4|reference|state of the art|sota|web|search)\b/i.test(p)
  ) {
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
      if (pos < 140) pairs.push([pos, word]);
    }
  }
  pairs.sort((a, b) => a[0] - b[0]);
  return pairs.map((p) => p[1]).join(" ").slice(0, 750);
}

async function fetchWithTimeout(
  url: string,
  timeoutMs = 5000,
  headers?: Record<string, string>
): Promise<Response | null> {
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

/**
 * Discovers matching peer-reviewed journals across ALL tiers (Q1, Q2, Q3, Q4, open-access, specialized)
 * via OpenAlex Sources API.
 */
async function searchOpenAlexJournals(query: string, limit = 10): Promise<DiscoveredJournal[]> {
  const url = `https://api.openalex.org/sources?search=${encodeURIComponent(
    query
  )}&filter=type:journal&per-page=${limit}&sort=relevance_score:desc&select=display_name,host_organization_name,issn_l,is_oa,apc_usd,summary_stats,works_count,cited_by_count,homepage_url,id`;
  const res = await fetchWithTimeout(url, 4500);
  if (!res) return [];
  try {
    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const out: DiscoveredJournal[] = [];
    for (const item of results) {
      const name = String(item?.display_name || "").trim();
      if (!name) continue;
      const citedness = item?.summary_stats?.["2yr_mean_citedness"];
      out.push({
        name,
        venueType: "journal",
        publisher: item?.host_organization_name ? String(item.host_organization_name) : undefined,
        issn: item?.issn_l ? String(item.issn_l) : undefined,
        isOpenAccess: Boolean(item?.is_oa),
        apcUsd: typeof item?.apc_usd === "number" ? item.apc_usd : null,
        twoYrCitedness: typeof citedness === "number" ? Math.round(citedness * 100) / 100 : null,
        hIndex: typeof item?.summary_stats?.h_index === "number" ? item.summary_stats.h_index : undefined,
        worksCount: typeof item?.works_count === "number" ? item.works_count : undefined,
        citedByCount: typeof item?.cited_by_count === "number" ? item.cited_by_count : undefined,
        homepageUrl: String(item?.homepage_url || item?.id || "https://openalex.org"),
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Discovers matching academic conferences & proceedings via OpenAlex Sources API & CrossRef.
 */
async function searchOpenAlexConferences(query: string, limit = 8): Promise<DiscoveredJournal[]> {
  const url = `https://api.openalex.org/sources?search=${encodeURIComponent(
    query
  )}&filter=type:conference&per-page=${limit}&sort=relevance_score:desc&select=display_name,host_organization_name,issn_l,is_oa,summary_stats,works_count,cited_by_count,homepage_url,id`;
  const res = await fetchWithTimeout(url, 4500);
  const out: DiscoveredJournal[] = [];
  if (res) {
    try {
      const data = await res.json();
      const results = Array.isArray(data?.results) ? data.results : [];
      for (const item of results) {
        const name = String(item?.display_name || "").trim();
        if (!name) continue;
        out.push({
          name,
          venueType: "conference",
          publisher: item?.host_organization_name ? String(item.host_organization_name) : undefined,
          issn: item?.issn_l ? String(item.issn_l) : undefined,
          isOpenAccess: Boolean(item?.is_oa),
          hIndex: typeof item?.summary_stats?.h_index === "number" ? item.summary_stats.h_index : undefined,
          worksCount: typeof item?.works_count === "number" ? item.works_count : undefined,
          homepageUrl: String(item?.homepage_url || item?.id || "https://openalex.org"),
        });
      }
    } catch {
      // ignore
    }
  }

  // Supplement with CrossRef proceedings-article venues (recent years only)
  const { minRecentYear } = getAcademicRecencyWindow();
  const crUrl = `https://api.crossref.org/works?query=${encodeURIComponent(
    query
  )}&filter=type:proceedings-article,from-pub-date:${minRecentYear}-01-01&rows=5&select=container-title,publisher,URL,DOI`;
  const crRes = await fetchWithTimeout(crUrl, 4000);
  if (crRes) {
    try {
      const crData = await crRes.json();
      const items = Array.isArray(crData?.message?.items) ? crData.message.items : [];
      const seen = new Set(out.map((c) => c.name.toLowerCase()));
      for (const item of items) {
        const name = Array.isArray(item?.["container-title"]) ? String(item["container-title"][0] || "").trim() : "";
        if (!name || seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        out.push({
          name,
          venueType: "conference",
          publisher: item?.publisher ? String(item.publisher) : undefined,
          homepageUrl: item?.DOI ? `https://doi.org/${item.DOI}` : String(item?.URL || "https://www.crossref.org"),
        });
      }
    } catch {
      // ignore
    }
  }

  return out.slice(0, 10);
}

async function searchOpenAlexWorks(
  query: string,
  limit = 6,
  minYear = getAcademicRecencyWindow().minRecentYear
): Promise<Omit<VerifiedSource, "id">[]> {
  const fetchRows = Math.min(limit * 3, 50);
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(
    query
  )}&filter=type:article|review|book-chapter,has_doi:true,from_publication_date:${minYear}-01-01&per-page=${fetchRows}&sort=relevance_score:desc&select=title,authorships,publication_year,cited_by_count,doi,primary_location,abstract_inverted_index`;
  const res = await fetchWithTimeout(url, 4500);
  if (!res) return [];
  try {
    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const out: Omit<VerifiedSource, "id">[] = [];
    for (const item of results) {
      const title = String(item?.title || "").trim();
      if (!title || isJunkAcademicTitle(title)) continue;
      const pubYear = typeof item?.publication_year === "number" ? item.publication_year : undefined;
      if (pubYear !== undefined && pubYear < minYear) continue;
      const authors = Array.isArray(item?.authorships)
        ? item.authorships
            .slice(0, 3)
            .map((a: { author?: { display_name?: string } }) => a?.author?.display_name)
            .filter(Boolean)
            .join(", ")
        : "";
      const venue = item?.primary_location?.source?.display_name || "";
      if (!venue) continue;
      const doiRaw = item?.doi ? String(item.doi) : "";
      const landingUrl = item?.primary_location?.landing_page_url || doiRaw || "https://openalex.org";
      const abstractText = reconstructOpenAlexAbstract(item?.abstract_inverted_index);
      out.push({
        title,
        authors: authors || undefined,
        year: pubYear,
        venue,
        citations: typeof item?.cited_by_count === "number" ? item.cited_by_count : undefined,
        doi: doiRaw ? doiRaw.replace(/^https?:\/\/doi\.org\//i, "") : undefined,
        url: doiRaw || landingUrl,
        sourceType: "journal",
        snippet: abstractText || `Published in ${venue} (${pubYear || "n.d."}).`,
      });
    }
    // Sort newest-year-first while preserving OpenAlex relevance order on ties (ES2019+ stable sort)
    out.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    return out.slice(0, limit);
  } catch {
    return [];
  }
}

/**
 * Searches CrossRef global DOI registry across all publishers and journal tiers (Q1–Q4, regional, specialized),
 * strictly filtered to recent publication dates.
 */
async function searchCrossRef(
  query: string,
  limit = 4,
  minYear = getAcademicRecencyWindow().minRecentYear
): Promise<Omit<VerifiedSource, "id">[]> {
  const fetchRows = Math.min(limit * 2, 30);
  const url = `https://api.crossref.org/works?query=${encodeURIComponent(
    query
  )}&filter=type:journal-article,from-pub-date:${minYear}-01-01&rows=${fetchRows}&select=title,author,published-print,published-online,issued,container-title,DOI,URL,is-referenced-by-count,abstract`;
  const res = await fetchWithTimeout(url, 4500);
  if (!res) return [];
  try {
    const data = await res.json();
    const items = Array.isArray(data?.message?.items) ? data.message.items : [];
    const out: Omit<VerifiedSource, "id">[] = [];
    for (const item of items) {
      const title = Array.isArray(item?.title) ? String(item.title[0] || "").trim() : "";
      if (!title || isJunkAcademicTitle(title)) continue;
      const rawVenue = Array.isArray(item?.["container-title"])
        ? String(item["container-title"][0] || "").trim()
        : "";
      if (!rawVenue) continue;
      const venue = rawVenue;
      const authors = Array.isArray(item?.author)
        ? item.author
            .slice(0, 3)
            .map((a: { given?: string; family?: string }) => [a?.given, a?.family].filter(Boolean).join(" "))
            .filter(Boolean)
            .join(", ")
        : "";
      const rawYear =
        item?.["published-print"]?.["date-parts"]?.[0]?.[0] ||
        item?.["published-online"]?.["date-parts"]?.[0]?.[0] ||
        item?.issued?.["date-parts"]?.[0]?.[0] ||
        undefined;
      const year = typeof rawYear === "number" ? rawYear : undefined;
      if (year !== undefined && year < minYear) continue;
      const doi = item?.DOI ? String(item.DOI) : undefined;
      const rawAbs = item?.abstract ? String(item.abstract).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : "";
      out.push({
        title,
        authors: authors || undefined,
        year,
        venue,
        citations: typeof item?.["is-referenced-by-count"] === "number" ? item["is-referenced-by-count"] : undefined,
        doi,
        url: doi ? `https://doi.org/${doi}` : String(item?.URL || "https://www.crossref.org"),
        sourceType: "journal",
        snippet: rawAbs.slice(0, 600) || `Published in ${venue}${year ? ` (${year})` : ""}.`,
      });
    }
    out.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    return out.slice(0, limit);
  } catch {
    return [];
  }
}

async function searchArxiv(
  query: string,
  limit = 3,
  minYear = getAcademicRecencyWindow().minRecentYear
): Promise<Omit<VerifiedSource, "id">[]> {
  const maxResults = Math.min(limit * 3, 24);
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(
    query
  )}&start=0&max_results=${maxResults}&sortBy=submittedDate&sortOrder=descending`;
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
      const year = published ? Number(published) : undefined;
      if (year && year < minYear) continue;
      const authorMatches = [...entry.matchAll(/<name>([\s\S]*?)<\/name>/g)]
        .slice(0, 3)
        .map((m) => m[1].trim());
      if (!title || !idUrl) continue;
      out.push({
        title,
        authors: authorMatches.join(", ") || undefined,
        year,
        venue: "arXiv",
        url: idUrl,
        sourceType: "preprint",
        snippet: summary.slice(0, 600),
      });
      if (out.length >= limit) break;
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
        const pageUrl =
          sumData?.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(pageTitle)}`;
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
 * Automatically searches OpenAlex Journals (ALL tiers Q1-Q4), OpenAlex Works, CrossRef,
 * arXiv, and Wikipedia in parallel, deduplicates, and returns ranked VerifiedSource + DiscoveredJournal items.
 */
export async function runAutoScientificWebSearch(
  rawPrompt: string,
  options?: { includeConferences?: boolean; documentContext?: string; desiredRefCount?: number }
): Promise<{
  query: string;
  sources: VerifiedSource[];
  journals: DiscoveredJournal[];
  conferences: DiscoveredJournal[];
}> {
  // If a manuscript/paper/findings file was uploaded, extract search keywords from its clean title + abstract!
  const cleanedDocContext = options?.documentContext
    ? options.documentContext
        .replace(/---\s*RESEARCH FINDINGS FILE[^-]+---/gi, " ")
        .replace(/!\[[^\]]*\]\(data:image\/[^)]+\)/gi, " ")
        .replace(/[#*_`>|]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    : "";
  const seedText =
    cleanedDocContext.length > 40
      ? `${cleanedDocContext.slice(0, 900)} ${rawPrompt}`
      : rawPrompt;
  const query = extractSearchQuery(seedText);
  if (!query) return { query: "", sources: [], journals: [], conferences: [] };

  const targetCount = Math.min(Math.max(options?.desiredRefCount || 10, 10), 50);
  const openAlexLimit = Math.min(Math.ceil(targetCount * 0.75), 35);
  const crossRefLimit = Math.min(Math.ceil(targetCount * 0.5), 20);
  const arxivLimit = Math.min(Math.ceil(targetCount * 0.25), 8);

  const { currentYear, minRecentYear, fallbackMinYear } = getAcademicRecencyWindow();

  const [journalsRes, conferencesRes, openAlexRes, crossRefRes, arxivRes, wikiRes] = await Promise.all([
    searchOpenAlexJournals(query, 12),
    options?.includeConferences ? searchOpenAlexConferences(query, 8) : Promise.resolve([]),
    searchOpenAlexWorks(query, openAlexLimit, currentYear),
    searchCrossRef(query, crossRefLimit, currentYear),
    searchArxiv(query, arxivLimit, currentYear),
    searchWikipedia(query),
  ]);

  let academicCombined = [...openAlexRes, ...crossRefRes, ...arxivRes];
  // Backfill with minRecentYear (e.g., 2025) if strict currentYear search returned fewer than needed
  if (academicCombined.length < Math.min(targetCount, 6)) {
    const [oaPrev, crPrev] = await Promise.all([
      searchOpenAlexWorks(query, openAlexLimit, minRecentYear),
      searchCrossRef(query, crossRefLimit, minRecentYear),
    ]);
    academicCombined = [...academicCombined, ...oaPrev, ...crPrev];
  }
  // Only widen to fallbackMinYear if a niche query still returned < 3 recent academic works
  if (academicCombined.length < 3) {
    const [oaFallback, crFallback] = await Promise.all([
      searchOpenAlexWorks(query, openAlexLimit, fallbackMinYear),
      searchCrossRef(query, crossRefLimit, fallbackMinYear),
    ]);
    academicCombined = [...academicCombined, ...oaFallback, ...crFallback];
  }

  const combined = academicCombined.length >= 3 ? academicCombined : [...academicCombined, ...wikiRes];

  const seen = new Set<string>();
  const uniqueRaw: Omit<VerifiedSource, "id">[] = [];

  for (const item of combined) {
    if (isJunkAcademicTitle(item.title)) continue;
    const key = item.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    uniqueRaw.push(item);
  }

  // Strictly sort newest publication year first before slicing & assigning sequential IDs
  uniqueRaw.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
  const deduped: VerifiedSource[] = uniqueRaw.slice(0, targetCount).map((item, idx) => ({
    ...item,
    id: `${idx + 1}`,
  }));

  // Also collect unique journal venues discovered from the works themselves so ALL matching journals appear
  const journalSeen = new Set(journalsRes.map((j) => j.name.toLowerCase()));
  const allJournals: DiscoveredJournal[] = [...journalsRes];
  for (const src of deduped) {
    if (src.sourceType === "journal" && src.venue && !journalSeen.has(src.venue.toLowerCase())) {
      journalSeen.add(src.venue.toLowerCase());
      allJournals.push({
        name: src.venue,
        venueType: "journal",
        homepageUrl: src.url,
      });
    }
  }

  return {
    query,
    sources: deduped,
    journals: allJournals.slice(0, 15),
    conferences: conferencesRes,
  };
}

export function formatSourcesForPrompt(
  sources: VerifiedSource[],
  journals: DiscoveredJournal[] = [],
  conferences: DiscoveredJournal[] = []
): string {
  const blocks: string[] = [];

  if (journals.length > 0) {
    const journalLines = journals.map((j, i) => {
      const parts = [
        j.publisher ? `Publisher: ${j.publisher}` : null,
        j.issn ? `ISSN: ${j.issn}` : null,
        typeof j.twoYrCitedness === "number" ? `2yr Mean Citedness (IF proxy): ${j.twoYrCitedness}` : null,
        typeof j.hIndex === "number" ? `h-index: ${j.hIndex}` : null,
        typeof j.apcUsd === "number"
          ? j.apcUsd === 0
            ? "APC Fee: $0 (Diamond/Free OA)"
            : `APC Fee: ~$${j.apcUsd} USD`
          : "APC Fee: Subscription / Hybrid (check journal)",
        typeof j.isOpenAccess === "boolean" ? (j.isOpenAccess ? "Open Access" : "Subscription/Hybrid") : null,
        `URL: ${j.homepageUrl}`,
      ].filter(Boolean);
      return `${i + 1}. ${j.name} — ${parts.join(" | ")}`;
    });
    blocks.push(
      `DISCOVERED PEER-REVIEWED JOURNALS ACROSS ALL TIERS (Q1, Q2, Q3, Q4 & SPECIALIZED):\n${journalLines.join("\n")}`
    );
  }

  if (conferences.length > 0) {
    const confLines = conferences.map((c, i) => {
      const parts = [
        c.publisher ? `Publisher/Organizer: ${c.publisher}` : null,
        typeof c.hIndex === "number" ? `h-index: ${c.hIndex}` : null,
        typeof c.worksCount === "number" ? `Proceedings Papers: ${c.worksCount}` : null,
        `URL: ${c.homepageUrl}`,
      ].filter(Boolean);
      return `${i + 1}. ${c.name} — ${parts.join(" | ")}`;
    });
    blocks.push(`DISCOVERED SUBJECT-MATCHING CONFERENCES & PROCEEDINGS:\n${confLines.join("\n")}`);
  }

  if (sources.length > 0) {
    const { todayIso, currentYear, minRecentYear } = getAcademicRecencyWindow();
    const workLines = sources.map((s) => {
      const metaParts = [
        s.authors ? `Authors: ${s.authors}` : null,
        s.venue ? `Journal/Venue: ${s.venue}` : null,
        s.year ? `Year: ${s.year}` : null,
        typeof s.citations === "number" ? `Citations: ${s.citations}` : null,
        s.doi ? `DOI: ${s.doi}` : null,
        `URL: ${s.url}`,
      ].filter(Boolean);
      return `[${s.id}] ${s.title}\n${metaParts.join(" | ")}\nAbstract/Excerpt: ${s.snippet}`;
    });
    blocks.push(
      `CURRENT DATE: ${todayIso} | STRICTLY LATEST ${currentYear}–${minRecentYear} VERIFIED LITERATURE (sorted newest-first; prioritize ${currentYear} findings and never treat outdated figures as current):\n${workLines.join("\n\n")}`
    );
  }

  return blocks.join("\n\n");
}
