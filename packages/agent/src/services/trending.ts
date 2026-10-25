// "Trending" films and series for the Media tab, by our own judgement instead of Stremio's
// "top" catalogue (which Bas found full of junk). Two free signals, no keys:
//  - Wikipedia: the most-read English articles of the last 7 days (what people look up and
//    talk about), narrowed to films and series through Wikidata, which also gives their IMDb id;
//  - Netflix: its official global weekly Top 10 (what people actually watch there), found in
//    Stremio's catalogue (Cinemeta) by exact title.
// The two rankings are merged with reciprocal rank fusion (a title high in both rises), stale
// titles are dropped (films released over two years ago, series with nothing new in a year),
// and the rest are shown from Stremio's catalogue, so OK opens them in Stremio.

import { createLog, errMsg } from '../log';

const log = createLog('trending');
const UA = 'TVOS/0.1 (home TV front end)';
const DAY = 86400_000;

// Wikidata "instance of" (P31) classes.
const FILM = new Set(['Q11424', 'Q24869', 'Q202866', 'Q506240', 'Q29168811', 'Q24862', 'Q93204', 'Q20650540']);
const SERIES = new Set(['Q5398426', 'Q1259759', 'Q581714', 'Q526877', 'Q63952888', 'Q117467246', 'Q15416', 'Q113687694']);
const SEASON = new Set(['Q3464665', 'Q70990126']);

export interface TrendingPick {
  imdb: string;
  type: 'movie' | 'series';
  score: number;
  /** Where it ranked: "Wikipedia #3 · Netflix #1". */
  why: string;
}

/** Sums views per article over several days of Wikipedia's top list; skips the main page, special pages and lists. */
export function aggregateTop(days: { article: string; views: number }[][]): Map<string, number> {
  const out = new Map<string, number>();
  for (const day of days) {
    for (const a of day) {
      if (a.article.includes(':') || a.article === 'Main_Page' || /^(List_of|Deaths_in|\d{4}_in)/.test(a.article)) continue;
      out.set(a.article, (out.get(a.article) ?? 0) + a.views);
    }
  }
  return out;
}

interface WdEntity {
  id: string;
  claims?: Record<string, { mainsnak?: { datavalue?: { value?: unknown } } }[]>;
  sitelinks?: { enwiki?: { title: string } };
  missing?: string;
}

const claimValues = (e: WdEntity, p: string): unknown[] => (e.claims?.[p] ?? []).map((c) => c.mainsnak?.datavalue?.value).filter((v) => v !== undefined);
const qids = (e: WdEntity, p: string): string[] => claimValues(e, p).map((v) => (v as { id?: string }).id ?? '').filter(Boolean);
const times = (e: WdEntity, p: string): number[] =>
  claimValues(e, p)
    .map((v) => Date.parse(String((v as { time?: string }).time ?? '').replace(/^\+/, '')))
    .filter((t) => Number.isFinite(t));

export interface Classified {
  kind: 'movie' | 'series' | 'season' | null;
  imdb: string | null;
  /** Release (films) or start (series, seasons), the earliest given. */
  date: number | null;
  /** End (series), when it has one. */
  ended: number | null;
  /** A season's series (Wikidata id). */
  series: string | null;
}

export function classify(e: WdEntity): Classified {
  const types = qids(e, 'P31');
  const kind = types.some((t) => FILM.has(t)) ? 'movie' : types.some((t) => SEASON.has(t)) ? 'season' : types.some((t) => SERIES.has(t)) ? 'series' : null;
  const imdb = (claimValues(e, 'P345').map(String).find((v) => /^tt\d+$/.test(v)) as string | undefined) ?? null;
  const dates = [...times(e, 'P577'), ...times(e, 'P580')];
  const ends = times(e, 'P582');
  return {
    kind,
    imdb,
    date: dates.length ? Math.min(...dates) : null,
    ended: ends.length ? Math.max(...ends) : null,
    series: kind === 'season' ? (qids(e, 'P179')[0] ?? qids(e, 'P361')[0] ?? null) : null,
  };
}

/** Recent enough to be "trending": films out for under two years (or coming within two months), series not over for a year. */
export function fresh(c: Classified, now = Date.now()): boolean {
  if (c.kind === 'movie') return c.date === null || (c.date > now - 730 * DAY && c.date < now + 60 * DAY);
  return c.ended === null || c.ended > now - 365 * DAY;
}

/** Reciprocal rank fusion: each list adds 1 / (k + rank). */
export function fuse(lists: string[][], k = 10): Map<string, number> {
  const score = new Map<string, number>();
  for (const list of lists) list.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + 1 / (k + i + 1)));
  return score;
}

/** Netflix's weekly global Top 10 (TSV): the latest week's films and series, most viewed first. */
export function netflixWeek(tsv: string): { films: string[]; series: string[]; week: string | null } {
  const rows = tsv.split(/\r?\n/).slice(1).map((l) => l.split('\t')).filter((r) => r.length >= 8);
  const week = rows.reduce<string | null>((w, r) => (!w || r[0] > w ? r[0] : w), null);
  const latest = rows.filter((r) => r[0] === week);
  const byViews = (cat: RegExp) =>
    latest
      .filter((r) => cat.test(r[1]))
      .sort((a, b) => Number(b[7]) - Number(a[7]))
      .map((r) => r[3]);
  const unique = (l: string[]) => l.filter((t, i) => l.indexOf(t) === i);
  return { films: unique(byViews(/^Films/)), series: unique(byViews(/^TV/)), week };
}

/**
 * The Cinemeta title a Netflix Top 10 entry means: the same name, the newest when several
 * share it ("Tyson" the 2026 docuseries, not an older namesake). Netflix's charts also count
 * old catalogue films (kids rewatching Ice Age), which aren't "trending": films only from
 * this year or last; series new, or still running (a new season).
 */
export function pickNetflixMatch(metas: { id: string; name: string; releaseInfo?: string }[], title: string, type: 'movie' | 'series', thisYear: number): string | null {
  const year = (r?: string) => Number(/\d{4}/.exec(r ?? '')?.[0] ?? 0);
  const same = metas.filter((m) => /^tt\d+$/.test(m.id) && sameTitle(m.name, title)).sort((a, b) => year(b.releaseInfo) - year(a.releaseInfo));
  const m = same[0];
  if (!m) return null;
  const y = year(m.releaseInfo);
  if (type === 'movie') return y >= thisYear - 1 ? m.id : null;
  return y >= thisYear - 1 || /[–-]\s*$/.test(m.releaseInfo ?? '') ? m.id : null;
}

export function sameTitle(a: string, b: string): boolean {
  const n = (s: string) => s.toLowerCase().replace(/[™®]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  return n(a) === n(b);
}

async function json<T>(url: string): Promise<T | null> {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) });
  return res.ok ? ((await res.json()) as T) : null;
}

async function wikidata(titles: string[]): Promise<WdEntity[]> {
  const out: WdEntity[] = [];
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50).map((t) => t.replace(/_/g, ' '));
    const q = new URLSearchParams({ action: 'wbgetentities', sites: 'enwiki', titles: batch.join('|'), props: 'claims|sitelinks', sitefilter: 'enwiki', format: 'json' });
    const j = await json<{ entities?: Record<string, WdEntity> }>(`https://www.wikidata.org/w/api.php?${q}`).catch(() => null);
    out.push(...Object.values(j?.entities ?? {}).filter((e) => !e.missing));
  }
  return out;
}

async function wikidataIds(ids: string[]): Promise<WdEntity[]> {
  const out: WdEntity[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const q = new URLSearchParams({ action: 'wbgetentities', ids: ids.slice(i, i + 50).join('|'), props: 'claims', format: 'json' });
    const j = await json<{ entities?: Record<string, WdEntity> }>(`https://www.wikidata.org/w/api.php?${q}`).catch(() => null);
    out.push(...Object.values(j?.entities ?? {}));
  }
  return out;
}

/** Most-read films and series on Wikipedia over the last 7 days, with IMDb ids, best first. */
async function wikipediaRanks(now: number): Promise<{ movie: string[]; series: string[] }> {
  const days: { article: string; views: number }[][] = [];
  for (let d = 1; d <= 7; d++) {
    const t = new Date(now - d * DAY);
    const path = `${t.getUTCFullYear()}/${String(t.getUTCMonth() + 1).padStart(2, '0')}/${String(t.getUTCDate()).padStart(2, '0')}`;
    const j = await json<{ items?: { articles: { article: string; views: number }[] }[] }>(`https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia.org/all-access/${path}`).catch(() => null);
    if (j?.items?.[0]) days.push(j.items[0].articles);
  }
  const views = aggregateTop(days);
  const titles = [...views.entries()].sort((a, b) => b[1] - a[1]).slice(0, 1200).map(([t]) => t);
  const entities = await wikidata(titles);
  const byTitle = new Map(entities.map((e) => [e.sitelinks?.enwiki?.title.replace(/ /g, '_') ?? '', e]));
  // Seasons count for their series.
  const seasonParents = new Map<string, string>();
  for (const e of entities) {
    const c = classify(e);
    if (c.kind === 'season' && c.series) seasonParents.set(e.id, c.series);
  }
  const parents = new Map((await wikidataIds([...new Set(seasonParents.values())])).map((e) => [e.id, e]));
  const out = { movie: [] as string[], series: [] as string[] };
  for (const t of titles) {
    const e = byTitle.get(t);
    if (!e) continue;
    let c = classify(e);
    if (c.kind === 'season') {
      const p = parents.get(seasonParents.get(e.id) ?? '');
      if (!p) continue;
      const pc = classify(p);
      // A new season is what's fresh, not the show's first air date.
      c = { ...pc, kind: 'series', ended: c.ended ?? (c.date && c.date > now - 365 * DAY ? null : pc.ended) };
    }
    if (!c.kind || !c.imdb || !fresh(c, now)) continue;
    const list = c.kind === 'movie' ? out.movie : out.series;
    if (!list.includes(c.imdb)) list.push(c.imdb);
  }
  return out;
}

/** Netflix's latest weekly Top 10, found in Cinemeta by exact title. */
async function netflixRanks(): Promise<{ movie: string[]; series: string[] }> {
  const res = await fetch('https://www.netflix.com/tudum/top10/data/all-weeks-global.tsv', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) return { movie: [], series: [] };
  const week = netflixWeek(await res.text());
  const thisYear = new Date().getUTCFullYear();
  const find = async (type: 'movie' | 'series', title: string): Promise<string | null> => {
    const j = await json<{ metas?: { id: string; name: string; releaseInfo?: string }[] }>(`https://v3-cinemeta.strem.io/catalog/${type}/top/search=${encodeURIComponent(title)}.json`).catch(() => null);
    const hit = pickNetflixMatch(j?.metas ?? [], title, type, thisYear);
    return hit;
  };
  const out = { movie: [] as string[], series: [] as string[] };
  for (const t of week.films) {
    const id = await find('movie', t);
    if (id && !out.movie.includes(id)) out.movie.push(id);
  }
  for (const t of week.series) {
    const id = await find('series', t.replace(/:\s*(Season|Limited Series|Part|Volume)\b.*$/i, ''));
    if (id && !out.series.includes(id)) out.series.push(id);
  }
  return out;
}

/** Our trending films and series (IMDb ids, best first), or null when neither source answered. */
export async function trending(now = Date.now()): Promise<{ movie: TrendingPick[]; series: TrendingPick[] } | null> {
  const none = (what: string) => (e: unknown): { movie: string[]; series: string[] } => {
    log.warn(`${what} failed`, { error: errMsg(e) });
    return { movie: [], series: [] };
  };
  const [wiki, netflix] = await Promise.all([wikipediaRanks(now).catch(none('Wikipedia trending')), netflixRanks().catch(none('Netflix Top 10'))]);
  if (!wiki.movie.length && !wiki.series.length && !netflix.movie.length && !netflix.series.length) return null;
  const pick = (type: 'movie' | 'series'): TrendingPick[] => {
    const w = wiki[type];
    const n = netflix[type];
    return [...fuse([w, n]).entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([imdb, score]) => ({
        imdb,
        type,
        score,
        why: [w.includes(imdb) ? `Wikipedia #${w.indexOf(imdb) + 1}` : null, n.includes(imdb) ? `Netflix #${n.indexOf(imdb) + 1}` : null].filter(Boolean).join(' · '),
      }));
  };
  const out = { movie: pick('movie'), series: pick('series') };
  log.info('Trending', { films: out.movie.length, series: out.series.length, fromWikipedia: wiki.movie.length + wiki.series.length, fromNetflix: netflix.movie.length + netflix.series.length });
  return out;
}
