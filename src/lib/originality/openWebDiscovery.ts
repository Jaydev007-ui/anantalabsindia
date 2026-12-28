// Chetak 1.2 — Polite Multi-Segment Open Academic & Public Source Discovery
// Uses official open JSON APIs ONLY (OpenAlex, Europe PMC, Crossref, Wikipedia — zero bot/HTML scraping).
// Adapted pacing, circuit-breaker, van der Corput segment spread, and transparent error reporting from
// cu-sanjay/Free-Turnitin-Plagiarism-Checker (Apache-2.0).

import {
  MAX_BRIDGE_GAP,
  MIN_RUN_WORDS,
  type ResolvedMatchStats,
  type ResolvedSourceSummary,
  type ResolvedSpan,
  buildDocIndex,
  findSourceRuns,
  planSegments,
  queryForWindow,
  resolveSpans,
  spreadOrder,
  tokenizeDocument,
  tokenizeSource,
} from "./turnitinMatcher";
import type { SourceDocument } from "./types";

const BOT_UA = "ChetakOriginalityEngine/1.2 (https://chetak.anantalabsindia.org; contact@anantalabsindia.org)";

export interface DiscoveryEngineDef {
  name: string;
  gapMs: number;
  run: (query: string, signal?: AbortSignal) => Promise<{
    sources: SourceDocument[];
    blocked?: boolean;
    message?: string;
  }>;
}

export interface DiscoveryEngineStat {
  name: string;
  queries: number;
  succeeded: number;
  failed: number;
  blocked: number;
  disabled: boolean;
  lastError: string;
}

export interface OpenDiscoveryResult {
  sources: SourceDocument[];
  resolved: {
    spans: ResolvedSpan[];
    sources: ResolvedSourceSummary[];
    stats: ResolvedMatchStats;
  };
  engineStats: DiscoveryEngineStat[];
  queriesExecuted: number;
  queriesPlanned: number;
  warnings: string[];
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true }
    );
  });
}

function combineSignal(outer: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(Math.max(1500, timeoutMs));
  return outer ? AbortSignal.any([outer, timeout]) : timeout;
}

async function openAlexQuery(query: string, signal?: AbortSignal) {
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=3&select=id,doi,title,publication_year,authorships,abstract_inverted_index,primary_location`;
  const res = await fetch(url, {
    headers: { "User-Agent": BOT_UA, Accept: "application/json" },
    signal: combineSignal(signal, 5000),
  });
  if (res.status === 429) {
    return { sources: [], blocked: true, message: "OpenAlex rate limited this server" };
  }
  if (!res.ok) throw new Error(`OpenAlex HTTP ${res.status}`);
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
  const retrievedAt = new Date().toISOString();
  const sources: SourceDocument[] = [];
  for (const item of data?.results || []) {
    if (!item.title || !item.abstract_inverted_index) continue;
    const pairs: Array<[number, string]> = [];
    for (const [w, positions] of Object.entries(item.abstract_inverted_index)) {
      for (const pos of positions) pairs.push([pos, w]);
    }
    pairs.sort((a, b) => a[0] - b[0]);
    const abstract = pairs.map((p) => p[1]).join(" ").trim();
    if (abstract.length < 40) continue;
    const doi = item.doi ? item.doi.replace(/^https?:\/\/doi\.org\//i, "") : undefined;
    const author = (item.authorships || [])
      .map((a) => a.author?.display_name)
      .filter(Boolean)
      .slice(0, 4)
      .join(", ");
    sources.push({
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
  return { sources };
}

async function europePmcQuery(query: string, signal?: AbortSignal) {
  const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(query)}&format=json&resultType=core&pageSize=3`;
  const res = await fetch(url, {
    headers: { "User-Agent": BOT_UA, Accept: "application/json" },
    signal: combineSignal(signal, 5000),
  });
  if (res.status === 429) {
    return { sources: [], blocked: true, message: "Europe PMC rate limited this server" };
  }
  if (!res.ok) throw new Error(`Europe PMC HTTP ${res.status}`);
  const data = (await res.json()) as {
    resultList?: {
      result?: Array<{
        id?: string;
        pmid?: string;
        doi?: string;
        title?: string;
        authorString?: string;
        pubYear?: string;
        abstractText?: string;
        source?: string;
      }>;
    };
  };
  const retrievedAt = new Date().toISOString();
  const sources: SourceDocument[] = [];
  for (const item of data?.resultList?.result || []) {
    const title = (item.title || "").replace(/<[^>]+>/g, "").trim();
    const abstract = (item.abstractText || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!title || abstract.length < 40) continue;
    const urlOut = item.doi
      ? `https://doi.org/${item.doi}`
      : item.pmid
      ? `https://europepmc.org/article/MED/${item.pmid}`
      : undefined;
    sources.push({
      id: `europepmc:${item.doi || item.id || title.slice(0, 40)}`,
      title,
      author: item.authorString?.slice(0, 180) || undefined,
      year: item.pubYear ? parseInt(item.pubYear, 10) : undefined,
      doi: item.doi || undefined,
      url: urlOut,
      sourceType: "openalex",
      retrievedAt,
      text: abstract,
    });
  }
  return { sources };
}

async function crossrefQuery(query: string, signal?: AbortSignal) {
  const url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=3&select=DOI,title,author,published,abstract,URL`;
  const res = await fetch(url, {
    headers: { "User-Agent": BOT_UA, Accept: "application/json" },
    signal: combineSignal(signal, 5000),
  });
  if (res.status === 429) {
    return { sources: [], blocked: true, message: "Crossref rate limited this server" };
  }
  if (!res.ok) throw new Error(`Crossref HTTP ${res.status}`);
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
  const retrievedAt = new Date().toISOString();
  const sources: SourceDocument[] = [];
  for (const item of data?.message?.items || []) {
    const title = item.title?.[0]?.trim();
    const abstract = (item.abstract || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!title || abstract.length < 40) continue;
    const author = (item.author || [])
      .map((a) => [a.given, a.family].filter(Boolean).join(" "))
      .filter(Boolean)
      .slice(0, 4)
      .join(", ");
    const year = item.published?.["date-parts"]?.[0]?.[0];
    sources.push({
      id: `crossref:${item.DOI || title.slice(0, 40)}`,
      title,
      author: author || undefined,
      year: Number.isFinite(year) ? year : undefined,
      doi: item.DOI || undefined,
      url: item.URL || (item.DOI ? `https://doi.org/${item.DOI}` : undefined),
      sourceType: "crossref",
      retrievedAt,
      text: abstract,
    });
  }
  return { sources };
}

async function wikipediaQuery(query: string, signal?: AbortSignal) {
  const params = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: query,
    gsrlimit: "2",
    prop: "extracts",
    explaintext: "1",
    exintro: "0",
    exchars: "4000",
    format: "json",
    origin: "*",
  });
  const res = await fetch(`https://en.wikipedia.org/w/api.php?${params}`, {
    headers: { "User-Agent": BOT_UA, Accept: "application/json" },
    signal: combineSignal(signal, 5000),
  });
  if (res.status === 429) {
    return { sources: [], blocked: true, message: "Wikipedia API rate limited this server" };
  }
  if (!res.ok) throw new Error(`Wikipedia HTTP ${res.status}`);
  const data = (await res.json()) as {
    query?: { pages?: Record<string, { pageid?: number; title?: string; extract?: string }> };
  };
  const retrievedAt = new Date().toISOString();
  const sources: SourceDocument[] = [];
  for (const page of Object.values(data?.query?.pages || {})) {
    const title = page.title?.trim();
    const extract = page.extract?.trim();
    if (!title || !extract || extract.length < 60) continue;
    sources.push({
      id: `wikipedia:${page.pageid || title}`,
      title: `Wikipedia — ${title}`,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
      sourceType: "web_url",
      retrievedAt,
      text: extract,
    });
  }
  return { sources };
}

export const DEFAULT_DISCOVERY_ENGINES: DiscoveryEngineDef[] = [
  { name: "OpenAlex", gapMs: 180, run: openAlexQuery },
  { name: "EuropePMC", gapMs: 200, run: europePmcQuery },
  { name: "Crossref", gapMs: 250, run: crossrefQuery },
  { name: "Wikipedia", gapMs: 150, run: wikipediaQuery },
];

export function createOpenDiscoveryProvider(options?: {
  engines?: DiscoveryEngineDef[];
  failureLimit?: number;
}) {
  const engines = options?.engines ?? DEFAULT_DISCOVERY_ENGINES;
  const failureLimit = options?.failureLimit ?? 2;

  const state = engines.map((engine) => ({
    engine,
    name: engine.name,
    queries: 0,
    succeeded: 0,
    failed: 0,
    blocked: 0,
    consecutive: 0,
    disabled: false,
    lastError: "",
    chain: Promise.resolve() as Promise<unknown>,
    nextAt: 0,
  }));

  const schedule = <T>(entry: (typeof state)[number], task: () => Promise<T>): Promise<T> => {
    const run = entry.chain.then(async () => {
      const wait = entry.nextAt - Date.now();
      if (wait > 0) await sleep(wait);
      entry.nextAt = Date.now() + entry.engine.gapMs;
      return task();
    });
    entry.chain = run.catch(() => undefined);
    return run;
  };

  async function queryEngine(
    entry: (typeof state)[number],
    query: string,
    signal?: AbortSignal
  ): Promise<{ sources: SourceDocument[]; error?: string }> {
    if (entry.disabled || signal?.aborted) return { sources: [] };
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const out = await schedule(entry, () => {
          if (entry.disabled || signal?.aborted) {
            return Promise.resolve({ sources: [] as SourceDocument[], skipped: true as const });
          }
          if (attempt === 0) entry.queries += 1;
          return entry.engine.run(query, signal);
        });
        if ("skipped" in out && out.skipped) {
          return { sources: [] };
        }
        if (out.blocked) {
          entry.blocked += 1;
          entry.consecutive += 1;
          entry.lastError = out.message || `${entry.name} rate limited`;
          if (entry.consecutive >= failureLimit) entry.disabled = true;
          return { sources: [], error: entry.lastError };
        }
        entry.succeeded += 1;
        entry.consecutive = 0;
        return { sources: out.sources };
      } catch (err) {
        if (signal?.aborted) return { sources: [] };
        entry.lastError =
          err instanceof Error ? err.message : `${entry.name} request failed`;
        if (attempt === 1) {
          entry.failed += 1;
          entry.consecutive += 1;
          if (entry.consecutive >= failureLimit) entry.disabled = true;
          return { sources: [], error: entry.lastError };
        }
        await sleep(300, signal);
      }
    }
    return { sources: [] };
  }

  return {
    async search(query: string, signal?: AbortSignal) {
      const settled = await Promise.all(state.map((e) => queryEngine(e, query, signal)));
      const sources: SourceDocument[] = [];
      const errors: Array<{ engine: string; message: string }> = [];
      settled.forEach((item, idx) => {
        sources.push(...item.sources);
        if (item.error) errors.push({ engine: state[idx].name, message: item.error });
      });
      return { sources, errors };
    },
    stats(): DiscoveryEngineStat[] {
      return state.map(({ name, queries, succeeded, failed, blocked, disabled, lastError }) => ({
        name,
        queries,
        succeeded,
        failed,
        blocked,
        disabled,
        lastError,
      }));
    },
  };
}

/**
 * Discovers open academic & public reference sources across evenly distributed segments of the
 * manuscript (van der Corput order), then runs bridged 5-shingle matching (`resolveSpans`).
 */
export async function discoverOpenSourcesForDocument(
  text: string,
  options?: {
    maxQueries?: number;
    timeBudgetMs?: number;
    excludeQuotes?: boolean;
    signal?: AbortSignal;
    provider?: ReturnType<typeof createOpenDiscoveryProvider>;
  }
): Promise<OpenDiscoveryResult> {
  const maxQueries = Math.max(1, Math.min(12, options?.maxQueries ?? 6));
  const timeBudgetMs = options?.timeBudgetMs ?? 9000;
  const excludeQuotes = options?.excludeQuotes ?? true;
  const deadline = Date.now() + timeBudgetMs;
  const provider = options?.provider ?? createOpenDiscoveryProvider();

  const doc = tokenizeDocument(text, { excludeQuotes });
  const docIndex = buildDocIndex(doc);
  const segments = planSegments(doc, { segmentWords: 35, queryWords: 10 });
  const order = spreadOrder(segments.length);

  const queries: string[] = [];
  for (const idx of order) {
    if (queries.length >= maxQueries) break;
    const win = segments[idx]?.primary;
    if (!win) continue;
    queries.push(queryForWindow(doc, win, 10));
  }

  const seenKeys = new Set<string>();
  const discovered: SourceDocument[] = [];
  const warnings: string[] = [];
  let queriesExecuted = 0;
  let cursor = 0;
  let timedOut = false;

  const workerCount = Math.min(3, queries.length);
  const worker = async () => {
    while (cursor < queries.length) {
      if (options?.signal?.aborted) break;
      if (Date.now() >= deadline - 800) {
        timedOut = true;
        break;
      }
      const q = queries[cursor++];
      queriesExecuted += 1;
      const res = await provider.search(q, options?.signal);
      for (const src of res.sources) {
        const k = (src.doi || src.url || src.title).toLowerCase();
        if (seenKeys.has(k)) continue;
        seenKeys.add(k);
        discovered.push(src);
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  if (timedOut && queriesExecuted < queries.length) {
    warnings.push(
      `Open source discovery stopped at time budget after ${queriesExecuted}/${queries.length} segment queries.`
    );
  }

  const engineStats = provider.stats();
  for (const st of engineStats) {
    if (st.disabled) {
      warnings.push(`${st.name} was paused after repeated failures (${st.lastError || "rate limited"}).`);
    } else if (st.succeeded === 0 && (st.failed > 0 || st.blocked > 0)) {
      warnings.push(`${st.name} returned no usable responses (${st.lastError || "blocked/error"}).`);
    }
  }

  // Run bridged 5-shingle matching across all discovered sources
  const sourceRuns = discovered.map((src) => {
    const sIds = tokenizeSource(src.text, doc);
    const runs = findSourceRuns(doc, docIndex, sIds, {
      minRun: MIN_RUN_WORDS,
      maxGap: MAX_BRIDGE_GAP,
    });
    return {
      key: src.id,
      title: src.title,
      author: src.author,
      year: src.year,
      doi: src.doi,
      url: src.url,
      sourceType: src.sourceType,
      text: src.text,
      runs,
    };
  });

  const resolved = resolveSpans(doc, sourceRuns, { minRun: MIN_RUN_WORDS });

  return {
    sources: discovered,
    resolved,
    engineStats,
    queriesExecuted,
    queriesPlanned: queries.length,
    warnings,
  };
}
