// Stremio "Continue watching" (§5.9) and the Media tab's Stremio rows: reads the user's
// library from Stremio's API (datastore of libraryItem, authenticated with the account's
// authKey), adds backdrops from Cinemeta (TMDB as fallback) and builds stremio:// deep links.
// Cinemeta (Stremio's catalogue) also gives the popular films and series, and each series'
// episodes with air dates: new episodes of library series come from there. Every film and
// series card gets its IMDb rating from IMDb's own daily dataset (imdbratings.ts).
// Verify on the real desktop app which deep links it honours (docs/VERIFY.md).

import fs from 'node:fs';
import path from 'node:path';
import { featureOn, formatMinutesLeft, type ContinueItem, type StremioEpisode, type StremioItem } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';
import { dirs } from '../paths';
import { ImdbRatings } from './imdbratings';
import { trending } from './trending';

const log = createLog('stremio');
const API = 'https://api.strem.io/api';
const CINEMETA = 'https://v3-cinemeta.strem.io';
const DAY = 86400_000;
/** Popular rows and series episode lists are fetched again after this. */
const EXTRAS_MAX_AGE = 6 * 3600_000;
/** The trending rows take about a minute to work out: twice a day, and kept on disk across restarts. */
const TRENDING_MAX_AGE = 12 * 3600_000;
const TRENDING_FILE = path.join(dirs.data, 'trending.json');

interface TrendingFile {
  at: number;
  movies: StremioItem[];
  series: StremioItem[];
  source: 'trending' | 'cinemeta';
}

function readTrendingFile(): TrendingFile | null {
  try {
    return JSON.parse(fs.readFileSync(TRENDING_FILE, 'utf8')) as TrendingFile;
  } catch {
    return null;
  }
}

function writeTrendingFile(t: TrendingFile): void {
  try {
    fs.writeFileSync(TRENDING_FILE, JSON.stringify(t));
  } catch {
    /* only a cache */
  }
}

export interface LibraryItem {
  _id: string;
  name: string;
  type: string;
  poster?: string;
  removed?: boolean;
  temp?: boolean;
  _ctime?: string;
  _mtime?: string;
  state?: {
    timeOffset?: number;
    duration?: number;
    video_id?: string;
    lastWatched?: string;
    season?: number;
    episode?: number;
    flaggedWatched?: number;
  };
}

const MOCK = [
  { id: 'tt0903747', type: 'series', title: 'Breaking Bad', season: 2, episode: 5, left: 18, total: 47, colors: ['#3b2f6b', '#1b1d2e', '#7a5cc4'] },
  { id: 'tt1375666', type: 'movie', title: 'Inception', left: 64, total: 148, colors: ['#5a2a24', '#1c1513', '#c96b3a'] },
  { id: 'tt5180504', type: 'series', title: 'The Witcher', season: 1, episode: 8, left: 58, total: 60, colors: ['#1d4a52', '#0e1a1d', '#5fa3a8'] },
  { id: 'tt2861424', type: 'series', title: 'Rick and Morty', season: 4, episode: 1, left: 22, total: 22, colors: ['#4a4320', '#16150c', '#a8c43a'] },
  { id: 'tt0816692', type: 'movie', title: 'Interstellar', left: 41, total: 169, colors: ['#23324f', '#0c111c', '#7d9ccf'] },
];

export interface CinemetaVideo {
  id: string;
  season?: number;
  episode?: number;
  number?: number;
  name?: string;
  title?: string;
  released?: string;
  thumbnail?: string;
}

export interface CinemetaMeta {
  id: string;
  type: string;
  name: string;
  poster?: string;
  background?: string;
  releaseInfo?: string;
  imdbRating?: string;
  genres?: string[];
}

/** Where someone is in a series: the episode they last watched (0/0 for not started). */
function lastWatched(item: LibraryItem): { season: number; episode: number } {
  const st = item.state ?? {};
  const parts = st.video_id?.split(':') ?? [];
  return {
    season: st.season ?? (parts.length >= 3 ? Number(parts[parts.length - 2]) || 0 : 0),
    episode: st.episode ?? (parts.length >= 3 ? Number(parts[parts.length - 1]) || 0 : 0),
  };
}

/**
 * Per series: the first episode after the one last watched that aired in the last 30 days,
 * else the next one airing within two weeks. Aired ones first (newest first), then upcoming
 * ones (soonest first). A series not started counts only from episodes that are new, so a
 * long-finished show never shows up here.
 */
export function newEpisodes(series: { item: LibraryItem; videos: CinemetaVideo[] }[], now = Date.now()): { item: LibraryItem; video: CinemetaVideo; upcoming: boolean }[] {
  const out: { item: LibraryItem; video: CinemetaVideo; upcoming: boolean; at: number }[] = [];
  for (const { item, videos } of series) {
    const last = lastWatched(item);
    const eps = videos
      .map((v) => ({ v, s: Number(v.season ?? 0), e: Number(v.episode ?? v.number ?? 0), at: Date.parse(v.released ?? '') }))
      .filter((x) => x.s > 0 && x.e > 0 && Number.isFinite(x.at))
      .filter((x) => x.s > last.season || (x.s === last.season && x.e > last.episode))
      .sort((a, b) => a.s - b.s || a.e - b.e);
    const aired = eps.find((x) => x.at <= now && x.at >= now - 30 * DAY);
    const next = eps.find((x) => x.at > now && x.at <= now + 14 * DAY);
    if (aired) out.push({ item, video: aired.v, upcoming: false, at: aired.at });
    else if (next) out.push({ item, video: next.v, upcoming: true, at: next.at });
  }
  return out
    .sort((a, b) => (a.upcoming === b.upcoming ? (a.upcoming ? a.at - b.at : b.at - a.at) : a.upcoming ? 1 : -1))
    .map(({ item, video, upcoming }) => ({ item, video, upcoming }));
}

/** The saved library (what Stremio's Library tab shows): movies and series not removed, newest first. */
export function savedLibrary(items: LibraryItem[], limit = 60): LibraryItem[] {
  const at = (i: LibraryItem) => Date.parse(i._mtime ?? i._ctime ?? '') || 0;
  return items
    .filter((i) => !i.removed && !i.temp && (i.type === 'movie' || i.type === 'series'))
    .sort((a, b) => at(b) - at(a))
    .slice(0, limit);
}

export class StremioService {
  private timer: NodeJS.Timeout | null = null;
  private backdrops = new Map<string, string | null>();
  private years = new Map<string, string | null>();
  /** Series episode lists from Cinemeta, refetched after EXTRAS_MAX_AGE. */
  private episodes = new Map<string, { at: number; videos: CinemetaVideo[] }>();
  private popularAt = 0;
  private popularBusy = false;
  private imdb = new ImdbRatings();

  constructor(private ctx: Ctx) {}

  start(): void {
    this.setStatus();
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), 5 * 60_000);
    let lastMock = this.ctx.config.get().integrations.stremio.mock;
    this.ctx.config.on('change', (c) => {
      if (c.integrations.stremio.mock === lastMock) return;
      lastMock = c.integrations.stremio.mock;
      void this.refresh();
    });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private setStatus(): void {
    const status = this.ctx.config.get().integrations.stremio.mock ? 'mock' : this.ctx.secrets.get().stremio?.authKey ? 'connected' : 'unconfigured';
    this.ctx.hub.update((s) => {
      s.integrations.stremio = status;
    });
  }

  async login(email: string, password: string): Promise<void> {
    const res = await fetch(`${API}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'Login', email, password, facebook: false }),
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await res.json()) as { result?: { authKey: string }; error?: { message: string } };
    if (!j.result?.authKey) throw new Error(j.error?.message ?? 'Stremio login failed');
    // Only the session key is kept; the password is never stored.
    await this.ctx.secrets.update((s) => {
      s.stremio = { authKey: j.result!.authKey, email };
    });
    this.ctx.config.update((c) => {
      c.integrations.stremio.email = email;
      c.integrations.stremio.mock = false;
    });
    log.info('Stremio connected', { email });
    this.setStatus();
    await this.refresh();
  }

  async logout(): Promise<void> {
    await this.ctx.secrets.update((s) => {
      delete s.stremio;
    });
    this.setStatus();
    this.ctx.hub.update((s) => {
      s.continueWatching = [];
      s.feeds.stremioLibrary = [];
    });
  }

  async refresh(): Promise<void> {
    this.setStatus();
    // Switched off in Advanced Settings → Features: nothing from Stremio on the TV, no requests.
    if (!featureOn(this.ctx.config.get().features, 'stremio')) {
      this.ctx.hub.update((s) => {
        s.continueWatching = [];
        s.feeds.stremioLibrary = [];
        s.feeds.stremioEpisodes = [];
      });
      return;
    }
    try {
      const status = this.ctx.hub.s.integrations.stremio;
      const raw = status === 'connected' ? await this.fetchLibrary() : [];
      const items = status === 'mock' ? await this.mockItems() : await this.continueWatching(raw);
      const saved = status === 'mock' ? await this.mockLibrary() : await this.libraryRow(raw);
      this.ctx.hub.update((s) => {
        s.continueWatching = items;
        s.feeds.stremioLibrary = saved;
      });
      this.rateSoon();
      // Extras don't hold up the library, and a Cinemeta hiccup doesn't mark Stremio as broken.
      void this.refreshEpisodes(raw).catch((e) => log.debug('New episodes failed', { error: errMsg(e) }));
      void this.refreshPopular(raw).catch((e) => log.debug('Popular rows failed', { error: errMsg(e) }));
    } catch (e) {
      log.warn('Library refresh failed', { error: errMsg(e) });
      this.ctx.hub.update((s) => {
        s.integrations.stremio = 'error';
      });
    }
  }

  private async fetchLibrary(): Promise<LibraryItem[]> {
    const authKey = this.ctx.secrets.get().stremio?.authKey;
    const res = await fetch(`${API}/datastoreGet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authKey, collection: 'libraryItem', ids: [], all: true }),
      signal: AbortSignal.timeout(20_000),
    });
    const j = (await res.json()) as { result?: LibraryItem[]; error?: { message: string } };
    if (!j.result) throw new Error(j.error?.message ?? 'datastoreGet failed');
    return j.result;
  }

  /** The Media tab's Library row: posters cached here, backdrops (for the Media hero) for the first ones. */
  private async libraryRow(raw: LibraryItem[]): Promise<StremioItem[]> {
    const out: StremioItem[] = [];
    for (const [n, i] of savedLibrary(raw).entries()) {
      const poster = i.poster ? await this.ctx.art.cacheRemote(i.poster, 'posters', 342).catch(() => null) : null;
      out.push({
        id: i._id,
        type: i.type,
        title: i.name,
        poster,
        backdrop: n < 24 ? await this.backdrop(i._id, i.type) : null,
        year: this.years.get(i._id) ?? null,
        rating: this.imdb.peek(i._id) ?? null,
      });
    }
    return out;
  }

  private async cinemeta<T>(pathname: string): Promise<T | null> {
    const res = await fetch(`${CINEMETA}${pathname}`, { signal: AbortSignal.timeout(15_000) });
    return res.ok ? ((await res.json()) as T) : null;
  }

  /** New and upcoming episodes of the series in the library (Cinemeta's episode lists). */
  private async refreshEpisodes(raw: LibraryItem[]): Promise<void> {
    const series = savedLibrary(raw, 200).filter((i) => i.type === 'series' && /^tt\d+$/.test(i._id));
    const lists: { item: LibraryItem; videos: CinemetaVideo[] }[] = [];
    for (const item of series) {
      let hit = this.episodes.get(item._id);
      if (!hit || Date.now() - hit.at > EXTRAS_MAX_AGE) {
        const j = await this.cinemeta<{ meta?: { videos?: CinemetaVideo[] } }>(`/meta/series/${item._id}.json`).catch(() => null);
        hit = { at: Date.now(), videos: j?.meta?.videos ?? hit?.videos ?? [] };
        this.episodes.set(item._id, hit);
      }
      lists.push({ item, videos: hit.videos });
    }
    const out: StremioEpisode[] = [];
    for (const { item, video, upcoming } of newEpisodes(lists)) {
      const still = video.thumbnail ? await this.ctx.art.cacheRemote(video.thumbnail, 'episodes', 640).catch(() => null) : null;
      out.push({
        seriesId: item._id,
        series: item.name,
        season: Number(video.season ?? 0),
        episode: Number(video.episode ?? video.number ?? 0),
        name: String(video.name ?? video.title ?? '').trim(),
        released: video.released ?? '',
        upcoming,
        thumb: still,
        backdrop: await this.backdrop(item._id, 'series'),
        rating: this.imdb.peek(item._id) ?? null,
      });
    }
    this.ctx.hub.update((s) => {
      s.feeds.stremioEpisodes = out;
    });
    this.rateSoon();
  }

  /** A Media tab card from a Cinemeta entry (poster cached; backdrop for the first ones). */
  private async cardFrom(m: CinemetaMeta, type: 'movie' | 'series', n: number, mine: Set<string>, why?: string): Promise<StremioItem> {
    return {
      id: m.id,
      type,
      title: m.name,
      poster: m.poster ? await this.ctx.art.cacheRemote(m.poster, 'posters', 342).catch(() => null) : null,
      backdrop: n < 12 && m.background ? await this.ctx.art.cacheRemote(m.background, 'cw', 1920).catch(() => null) : null,
      year: m.releaseInfo ?? null,
      rating: this.imdb.peek(m.id) === undefined ? m.imdbRating || null : this.imdb.peek(m.id),
      genres: (m.genres ?? []).slice(0, 3),
      inLibrary: mine.has(m.id),
      why,
    };
  }

  /**
   * Trending films and series: our own ranking (Wikipedia's most read + Netflix's Top 10, see
   * trending.ts), shown from Stremio's catalogue. Every 12 hours, kept on disk across restarts;
   * Stremio's own "top" catalogue only when neither source answers.
   */
  private async refreshPopular(raw: LibraryItem[]): Promise<void> {
    const mine = new Set(savedLibrary(raw, 1000).map((i) => i._id));
    const have = this.ctx.hub.s.feeds.stremioPopular;
    if (!have.movies.length) {
      const saved = readTrendingFile();
      if (saved && Date.now() - saved.at < TRENDING_MAX_AGE) {
        this.popularAt = saved.at;
        const mark = (l: StremioItem[]) => l.map((i) => ({ ...i, inLibrary: mine.has(i.id) }));
        this.ctx.hub.update((s) => {
          s.feeds.stremioPopular = { movies: mark(saved.movies), series: mark(saved.series), source: saved.source };
        });
        this.rateSoon();
        return;
      }
    }
    if (Date.now() - this.popularAt < TRENDING_MAX_AGE && have.movies.length) return;
    if (this.popularBusy) return;
    this.popularBusy = true;
    try {
      let source: 'trending' | 'cinemeta' = 'trending';
      const picks = await trending().catch(() => null);
      const fromPicks = async (type: 'movie' | 'series'): Promise<StremioItem[]> => {
        const out: StremioItem[] = [];
        for (const p of picks?.[type] ?? []) {
          if (out.length >= 20) break;
          const j = await this.cinemeta<{ meta?: CinemetaMeta }>(`/meta/${type}/${p.imdb}.json`).catch(() => null);
          if (!j?.meta?.name || !j.meta.poster) continue; // not in Stremio's catalogue
          out.push(await this.cardFrom({ ...j.meta, id: p.imdb }, type, out.length, mine, p.why));
        }
        return out;
      };
      let movies = await fromPicks('movie');
      let series = await fromPicks('series');
      if (!movies.length && !series.length) {
        source = 'cinemeta';
        const top = async (type: 'movie' | 'series'): Promise<StremioItem[]> => {
          const j = await this.cinemeta<{ metas?: CinemetaMeta[] }>(`/catalog/${type}/top.json`);
          return Promise.all((j?.metas ?? []).slice(0, 20).map((m, n) => this.cardFrom(m, type, n, mine)));
        };
        [movies, series] = [await top('movie'), await top('series')];
      }
      if (!movies.length && !series.length) return;
      this.popularAt = Date.now();
      this.ctx.hub.update((s) => {
        s.feeds.stremioPopular = { movies, series, source };
      });
      this.rateSoon();
      writeTrendingFile({ at: this.popularAt, movies, series, source });
      log.info(source === 'trending' ? 'Trending films and series' : 'Popular on Stremio (fallback)', { movies: movies.length, series: series.length });
    } finally {
      this.popularBusy = false;
    }
  }

  /** IMDb ratings onto every Stremio card once its row is there (the first time, after the dataset downloads). */
  private rateSoon(): void {
    void this.applyRatings().catch((e) => log.debug('IMDb ratings failed', { error: errMsg(e) }));
  }

  private async applyRatings(): Promise<void> {
    const s = this.ctx.hub.s;
    const ids = [
      ...s.continueWatching.map((i) => i.id),
      ...s.feeds.stremioLibrary.map((i) => i.id),
      ...s.feeds.stremioEpisodes.map((e) => e.seriesId),
      ...s.feeds.stremioPopular.movies.map((i) => i.id),
      ...s.feeds.stremioPopular.series.map((i) => i.id),
    ];
    const ratings = await this.imdb.lookup(ids);
    if (!ratings.size) return; // no dataset: Cinemeta's ratings stay
    const rate = (item: { rating?: string | null }, id: string) => {
      if (ratings.has(id)) item.rating = ratings.get(id) ?? null;
    };
    this.ctx.hub.update((s) => {
      for (const i of s.continueWatching) rate(i, i.id);
      for (const i of s.feeds.stremioLibrary) rate(i, i.id);
      for (const e of s.feeds.stremioEpisodes) rate(e, e.seriesId);
      for (const i of [...s.feeds.stremioPopular.movies, ...s.feeds.stremioPopular.series]) rate(i, i.id);
    });
  }

  /** Opens an episode's page in Stremio (its streams). */
  episodeLink(seriesId: string, season: number, episode: number): string {
    return this.deepLink('series', seriesId, `${seriesId}:${season}:${episode}`);
  }

  /** Opens a title's page in Stremio. */
  detailLink(type: string, id: string): string {
    return `stremio:///detail/${encodeURIComponent(type)}/${encodeURIComponent(id)}`;
  }

  private async continueWatching(raw: LibraryItem[]): Promise<ContinueItem[]> {
    const cw = raw
      .filter((i) => (!i.removed || i.temp) && (i.state?.timeOffset ?? 0) > 0 && i.type !== 'other')
      .sort((a, b) => Date.parse(b.state?.lastWatched ?? '0') - Date.parse(a.state?.lastWatched ?? '0'))
      .slice(0, 12);
    const out: ContinueItem[] = [];
    for (const i of cw) {
      const st = i.state ?? {};
      const videoId = st.video_id ?? null;
      const parts = videoId?.split(':') ?? [];
      const season = st.season ?? (parts.length >= 3 ? Number(parts[parts.length - 2]) : undefined);
      const episode = st.episode ?? (parts.length >= 3 ? Number(parts[parts.length - 1]) : undefined);
      const left = Math.max(0, (st.duration ?? 0) - (st.timeOffset ?? 0));
      const meta = [season && episode ? `S${season} E${episode}` : null, st.duration ? formatMinutesLeft(left) : null].filter(Boolean).join(' · ');
      out.push({
        id: i._id,
        type: i.type,
        title: i.name,
        meta,
        progress: st.duration ? Math.min(1, (st.timeOffset ?? 0) / st.duration) : 0,
        backdrop: await this.backdrop(i._id, i.type),
        poster: i.poster ?? null,
        deepLink: this.deepLink(i.type, i._id, videoId),
        videoId,
        rating: this.imdb.peek(i._id) ?? null,
      });
    }
    return out;
  }

  deepLink(type: string, id: string, videoId: string | null): string {
    const vid = encodeURIComponent(videoId ?? id);
    return `stremio:///detail/${encodeURIComponent(type)}/${encodeURIComponent(id)}/${vid}`;
  }

  private async backdrop(id: string, type: string): Promise<string | null> {
    if (this.backdrops.has(id)) return this.backdrops.get(id)!;
    let url: string | null = null;
    try {
      const res = await fetch(`https://v3-cinemeta.strem.io/meta/${type}/${id}.json`, { signal: AbortSignal.timeout(10_000) });
      if (res.ok) {
        const meta = ((await res.json()) as { meta?: { background?: string; releaseInfo?: string; year?: string } }).meta;
        url = meta?.background ?? null;
        this.years.set(id, meta?.releaseInfo ?? meta?.year ?? null);
      }
    } catch {
      /* ignore */
    }
    if (!url) url = await this.ctx.art.tmdbBackdrop(id).catch(() => null);
    // Full HD: the backdrop also fills the Home hero. Cinemeta's "medium" background is already 1920×1080.
    const local = url ? await this.ctx.art.cacheRemote(url, 'cw', 1920).catch(() => null) : null;
    this.backdrops.set(id, local);
    return local;
  }

  private async mockLibrary(): Promise<StremioItem[]> {
    const out: StremioItem[] = [];
    for (const m of MOCK) {
      out.push({ id: m.id, type: m.type, title: m.title, poster: await this.ctx.art.synthImage('lib-mock', m.id, m.colors, 342, 513), backdrop: await this.ctx.art.synthImage('cw-mock', m.id, m.colors, 720, 405), year: null });
    }
    return out;
  }

  private async mockItems(): Promise<ContinueItem[]> {
    const out: ContinueItem[] = [];
    for (const m of MOCK) {
      out.push({
        id: m.id,
        type: m.type,
        title: m.title,
        meta: [m.season ? `S${m.season} E${m.episode}` : null, m.left >= m.total ? 'Up next' : formatMinutesLeft(m.left * 60_000)].filter(Boolean).join(' · '),
        progress: 1 - m.left / m.total,
        backdrop: await this.ctx.art.synthImage('cw-mock', m.id, m.colors, 720, 405),
        poster: null,
        deepLink: this.deepLink(m.type, m.id, m.season ? `${m.id}:${m.season}:${m.episode}` : m.id),
        videoId: null,
      });
    }
    return out;
  }
}
