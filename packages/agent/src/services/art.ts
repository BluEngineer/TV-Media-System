// Hero art (§5.11): SteamGridDB search/pick, uploads, processing with sharp
// (1080p + 4K variants, a small pre-blurred copy for the colour wash), dominant
// colour extraction, and a disk cache for remote images (artwork, backdrops).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { AppArt } from '@tvos/shared';
import { rgbToHex, rgbToHsl } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { DEV, dirs } from '../paths';
import { createLog, errMsg } from '../log';
import { writeJsonAtomic } from '../config/store';

const log = createLog('art');
const SGDB = 'https://www.steamgriddb.com/api/v2';

/** cover: portrait box art (600×900 on SteamGridDB), for the game library. */
export type ArtKind = 'hero' | 'logo' | 'grid' | 'cover';

interface ArtMeta {
  hero?: string;
  logo?: string;
  grid?: string;
  cover?: string;
  colors?: string[];
  source?: string;
  /** Where each kind came from (the SteamGridDB URL), so a chooser can mark the current one. */
  sources?: Partial<Record<ArtKind, string>>;
  updatedAt?: number;
}

export interface SgdbAsset {
  id: number;
  url: string;
  thumb: string;
  width: number;
  height: number;
  /** SteamGridDB style: alternate, blurred, white_logo, material, no_logo… */
  style?: string;
  author?: string;
}

/** A SteamGridDB game an entry may match. */
export interface SgdbGame {
  id: number;
  name: string;
  /** Release year, when known. */
  year?: number;
}

/** k-means on a downscaled image; returns up to `k` colours, most characteristic first. */
export async function extractPalette(input: Buffer | string, k = 4): Promise<string[]> {
  const { data, info } = await sharp(input).resize(64, 36, { fit: 'cover' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const px: [number, number, number][] = [];
  for (let i = 0; i < data.length; i += info.channels) px.push([data[i], data[i + 1], data[i + 2]]);
  let centers = Array.from({ length: k }, (_, i) => px[Math.floor(((i + 0.5) / k) * px.length)]);
  let assign = new Array(px.length).fill(0);
  for (let iter = 0; iter < 10; iter++) {
    assign = px.map((p) => {
      let best = 0;
      let bd = Infinity;
      centers.forEach((c, ci) => {
        const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
        if (d < bd) {
          bd = d;
          best = ci;
        }
      });
      return best;
    });
    centers = centers.map((c, ci) => {
      const members = px.filter((_, i) => assign[i] === ci);
      if (!members.length) return c;
      return [0, 1, 2].map((ch) => members.reduce((a, m) => a + m[ch], 0) / members.length) as [number, number, number];
    });
  }
  const scored = centers.map((c, ci) => {
    const count = assign.filter((a) => a === ci).length;
    const hsl = rgbToHsl({ r: c[0], g: c[1], b: c[2] });
    const lightOk = hsl.l > 12 && hsl.l < 88 ? 1 : 0.25;
    return { hex: rgbToHex({ r: c[0], g: c[1], b: c[2] }), score: count * (0.25 + hsl.s / 100) * lightOk };
  });
  return scored.sort((a, b) => b.score - a.score).map((s) => s.hex);
}

export class ArtService {
  private meta = new Map<string, ArtMeta>();
  private paletteCache = new Map<string, string[]>();

  constructor(private ctx: Ctx) {}

  async start(): Promise<void> {
    this.loadMeta();
    this.ctx.hub.update((s) => {
      s.integrations.steamgriddb = this.key() ? 'connected' : 'unconfigured';
      s.integrations.tmdb = this.ctx.secrets.get().tmdbKey ? 'connected' : 'unconfigured';
    });
    void this.autoFetch();
  }

  private key(): string | undefined {
    return this.ctx.secrets.get().steamgriddbKey;
  }

  hasKey(): boolean {
    return !!this.key();
  }

  /** Apps and games share the art cache; tell both lists. */
  private changed(appId: string): void {
    if (appId.startsWith('game-')) this.ctx.gaming?.publish();
    else this.ctx.apps.publish();
  }

  private loadMeta(): void {
    if (!fs.existsSync(dirs.art)) return;
    for (const d of fs.readdirSync(dirs.art, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const f = path.join(dirs.art, d.name, 'meta.json');
      if (fs.existsSync(f)) {
        try {
          this.meta.set(d.name, JSON.parse(fs.readFileSync(f, 'utf8')));
        } catch {
          /* ignore */
        }
      }
    }
  }

  artFor(appId: string): AppArt {
    const m = this.meta.get(appId);
    const v = m?.updatedAt ? `?v=${m.updatedAt}` : '';
    const url = (file?: string) => (file ? `/art/${encodeURIComponent(appId)}/${file}${v}` : null);
    const has4k = !!m?.hero && fs.existsSync(path.join(dirs.art, appId, 'hero-4k.jpg'));
    return {
      hero: url(m?.hero),
      hero4k: has4k ? url('hero-4k.jpg') : null,
      heroBlur: m?.hero ? url('hero-blur.jpg') : null,
      logo: url(m?.logo),
      grid: url(m?.grid),
      cover: url(m?.cover),
      colors: m?.colors ?? [],
    };
  }

  /** Processes an image for an app and stores it in the art cache. */
  async process(appId: string, kind: ArtKind, input: Buffer, source: string): Promise<AppArt> {
    const safe = appId.replace(/[^a-z0-9_-]/gi, '_');
    const dir = path.join(dirs.art, safe);
    fs.mkdirSync(dir, { recursive: true });
    const m: ArtMeta = { ...(this.meta.get(safe) ?? {}) };
    const img = sharp(input, { failOn: 'none' }).rotate();
    const meta = await img.metadata();
    if (kind === 'hero') {
      await img.clone().resize(1920, 1080, { fit: 'cover', position: 'attention' }).jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(dir, 'hero.jpg'));
      if ((meta.width ?? 0) >= 2560) {
        await img.clone().resize(3840, 2160, { fit: 'cover', position: 'attention' }).jpeg({ quality: 80, mozjpeg: true }).toFile(path.join(dir, 'hero-4k.jpg'));
      }
      // Pre-blurred small copy: the browser upscales it for the soft colour layer (no CSS blur at 4K).
      await img.clone().resize(480, 270, { fit: 'cover' }).blur(14).jpeg({ quality: 70 }).toFile(path.join(dir, 'hero-blur.jpg'));
      m.hero = 'hero.jpg';
      m.colors = await extractPalette(path.join(dir, 'hero.jpg'));
    } else if (kind === 'logo') {
      await img.clone().resize(900, 340, { fit: 'inside', withoutEnlargement: true }).png().toFile(path.join(dir, 'logo.png'));
      m.logo = 'logo.png';
    } else if (kind === 'cover') {
      await img.clone().resize(400, 600, { fit: 'cover', position: 'attention' }).jpeg({ quality: 84, mozjpeg: true }).toFile(path.join(dir, 'cover.jpg'));
      m.cover = 'cover.jpg';
      if (!m.colors?.length) m.colors = await extractPalette(path.join(dir, 'cover.jpg'));
    } else {
      await img.clone().resize(640, 466, { fit: 'cover', position: 'attention' }).jpeg({ quality: 82 }).toFile(path.join(dir, 'grid.jpg'));
      m.grid = 'grid.jpg';
      if (!m.colors?.length) m.colors = await extractPalette(path.join(dir, 'grid.jpg'));
    }
    m.source = source;
    m.sources = { ...(m.sources ?? {}), [kind]: source };
    m.updatedAt = Date.now();
    writeJsonAtomic(path.join(dir, 'meta.json'), m);
    this.meta.set(safe, m);
    this.changed(safe);
    log.info('Art processed', { appId, kind, source });
    return this.artFor(safe);
  }

  clear(appId: string, kind?: ArtKind): void {
    const m = this.meta.get(appId);
    if (!m) return;
    if (!kind) {
      fs.rmSync(path.join(dirs.art, appId), { recursive: true, force: true });
      this.meta.delete(appId);
    } else {
      delete m[kind];
      if (m.sources) delete m.sources[kind];
      if (kind === 'hero') m.colors = [];
      m.updatedAt = Date.now();
      writeJsonAtomic(path.join(dirs.art, appId, 'meta.json'), m);
    }
    this.changed(appId);
  }

  async download(url: string): Promise<Buffer> {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'TVOS/0.1' } });
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  // ───── SteamGridDB ─────

  private async sgdb<T>(pathname: string): Promise<T> {
    const key = this.key();
    if (!key) throw new Error('SteamGridDB API key not set (Advanced Settings → Integrations)');
    const res = await fetch(`${SGDB}${pathname}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`SteamGridDB: HTTP ${res.status}`);
    const json = (await res.json()) as { success: boolean; data: T; errors?: string[] };
    if (!json.success) throw new Error(`SteamGridDB: ${json.errors?.join(', ') ?? 'error'}`);
    return json.data;
  }

  async search(term: string): Promise<SgdbGame[]> {
    const list = await this.sgdb<{ id: number; name: string; release_date?: number }[]>(`/search/autocomplete/${encodeURIComponent(term)}`);
    return list.map((g) => ({ id: g.id, name: g.name, year: g.release_date ? new Date(g.release_date * 1000).getFullYear() : undefined }));
  }

  /** Still images only (animated ones can't be a cover here), a page of up to 50. */
  async assets(gameId: number, kind: ArtKind, page = 0): Promise<SgdbAsset[]> {
    const q = `types=static&page=${page}`;
    const p =
      kind === 'hero'
        ? `/heroes/game/${gameId}?${q}`
        : kind === 'logo'
          ? `/logos/game/${gameId}?${q}`
          : kind === 'cover'
            ? `/grids/game/${gameId}?dimensions=600x900,342x482,660x930&${q}`
            : `/grids/game/${gameId}?dimensions=920x430,460x215,1024x1024&${q}`;
    const list = await this.sgdb<(Omit<SgdbAsset, 'author'> & { author?: { name?: string } })[]>(p);
    return list
      .filter((a) => kind !== 'cover' || a.height > a.width) // box art only: portrait
      .map(({ id, url, thumb, width, height, style, author }) => ({ id, url, thumb, width, height, style, author: author?.name }));
  }

  /** Where each kind of an entry's art came from. */
  artSources(appId: string): Partial<Record<ArtKind, string>> {
    return this.meta.get(appId)?.sources ?? {};
  }

  /**
   * SteamGridDB games an entry may be: the one pinned by the owner, the exact Steam match,
   * then the name search. The first is the one art comes from.
   */
  async gameMatches(opts: { name: string; steamAppId?: number; sgdbId?: number }): Promise<SgdbGame[]> {
    const out: SgdbGame[] = [];
    const add = (g: SgdbGame | null | undefined) => {
      if (g && !out.some((x) => x.id === g.id)) out.push(g);
    };
    if (opts.sgdbId) add(await this.sgdb<{ id: number; name: string }>(`/games/id/${opts.sgdbId}`).catch(() => null));
    if (opts.steamAppId) add(await this.sgdb<{ id: number; name: string }>(`/games/steam/${opts.steamAppId}`).catch(() => null));
    for (const g of await this.search(opts.name).catch(() => [])) add(g);
    return out.slice(0, 10);
  }

  async pick(appId: string, kind: ArtKind, url: string): Promise<AppArt> {
    return this.process(appId, kind, await this.download(url), url);
  }

  private gameArtCache = new Map<string, string | null>();

  /** Landscape grid art for a Moonlight game row card (SteamGridDB), cached. */
  async gameArt(name: string): Promise<string | null> {
    if (this.gameArtCache.has(name)) return this.gameArtCache.get(name)!;
    let url: string | null = null;
    if (this.key() && !/^(desktop|steam big picture)$/i.test(name)) {
      const games = await this.search(name);
      if (games[0]) {
        const grids = await this.assets(games[0].id, 'grid');
        const wide = grids.find((g) => g.width > g.height) ?? grids[0];
        if (wide) url = await this.cacheRemote(wide.url, 'games', 640);
      }
    }
    this.gameArtCache.set(name, url);
    return url;
  }

  /**
   * Hero, cover and logo for a game in the library. A Steam app id finds the exact game;
   * otherwise the name is searched. Kinds already there are kept unless `force`.
   * Returns the kinds that were set.
   */
  async fetchGameArt(appId: string, opts: { name: string; steamAppId?: number; sgdbId?: number; force?: boolean }): Promise<ArtKind[]> {
    if (!this.key()) return [];
    const gameId = opts.sgdbId ?? (await this.gameMatches(opts))[0]?.id ?? null;
    if (!gameId) return [];
    const have = this.meta.get(appId);
    const done: ArtKind[] = [];
    for (const kind of ['hero', 'cover', 'logo'] as const) {
      if (have?.[kind] && !opts.force) continue;
      const list = await this.assets(gameId, kind).catch(() => [] as SgdbAsset[]);
      // Covers: the proper 2:3 box art first, with its title on it (not a blurred or logo-less style).
      const pick = kind === 'cover' ? (list.find((a) => a.height > a.width * 1.3 && (!a.style || a.style === 'alternate')) ?? list[0]) : list[0];
      if (!pick) continue;
      await this.pick(appId, kind, pick.url);
      done.push(kind);
    }
    return done;
  }

  /** On first run with a key: fetch a hero for every app that has an artQuery and no hero yet. */
  private async autoFetch(): Promise<void> {
    const apps = this.ctx.apps.entries();
    for (const app of apps) {
      if (this.meta.get(app.id)?.hero) continue;
      if (this.key() && app.artQuery) {
        try {
          const games = await this.search(app.artQuery);
          if (!games[0]) continue;
          const heroes = await this.assets(games[0].id, 'hero');
          if (heroes[0]) await this.pick(app.id, 'hero', heroes[0].url);
        } catch (e) {
          log.warn('Auto art fetch failed', { app: app.id, error: errMsg(e) });
        }
      } else if (DEV) {
        await this.synthHero(app.id, app.tint ?? ['#2a2f3a', '#15181e']).catch((e) => log.debug('Synthetic art failed', { error: errMsg(e) }));
      }
    }
  }

  /** Dev only: abstract placeholder art so the hero fade/colour pipeline can be seen without keys. */
  private async synthHero(appId: string, [a, b]: [string, string]): Promise<void> {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080">
      <defs>
        <radialGradient id="g1" cx="70%" cy="35%" r="60%"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}" stop-opacity="0"/></radialGradient>
        <radialGradient id="g2" cx="95%" cy="80%" r="45%"><stop offset="0" stop-color="${b}"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
        <linearGradient id="l" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b0c10"/><stop offset="1" stop-color="${b}"/></linearGradient>
      </defs>
      <rect width="1920" height="1080" fill="url(#l)"/>
      <rect width="1920" height="1080" fill="url(#g1)"/>
      <rect width="1920" height="1080" fill="url(#g2)"/>
      ${Array.from({ length: 14 }, (_, i) => `<circle cx="${900 + ((i * 337) % 1000)}" cy="${80 + ((i * 211) % 900)}" r="${40 + ((i * 53) % 160)}" fill="${i % 2 ? a : '#ffffff'}" fill-opacity="${0.04 + (i % 5) * 0.02}"/>`).join('')}
    </svg>`;
    await this.process(appId, 'hero', await sharp(Buffer.from(svg)).jpeg().toBuffer(), 'synthetic');
  }

  // ───── Remote image cache (artwork, backdrops) ─────

  /** Downloads + resizes a remote image once; returns a local /art URL. */
  async cacheRemote(url: string, bucket: string, width: number): Promise<string> {
    const hash = crypto.createHash('sha1').update(`${url}|${width}`).digest('hex').slice(0, 16);
    const dir = path.join(dirs.art, `_${bucket}`);
    const file = path.join(dir, `${hash}.jpg`);
    if (!fs.existsSync(file)) {
      fs.mkdirSync(dir, { recursive: true });
      const buf = await this.download(url);
      await sharp(buf, { failOn: 'none' }).resize({ width, withoutEnlargement: true }).jpeg({ quality: 82 }).toFile(file);
    }
    return `/art/_${bucket}/${hash}.jpg`;
  }

  async paletteFromUrl(url: string): Promise<string[]> {
    const hit = this.paletteCache.get(url);
    if (hit) return hit;
    const local = url.startsWith('/art/') ? path.join(dirs.art, decodeURIComponent(url.slice(5).split('?')[0])) : null;
    const colors = await extractPalette(local && fs.existsSync(local) ? local : await this.download(url));
    this.paletteCache.set(url, colors);
    if (this.paletteCache.size > 300) this.paletteCache.delete(this.paletteCache.keys().next().value!);
    return colors;
  }

  // ───── TMDB (backdrop fallback for Continue watching) ─────

  async tmdbBackdrop(imdbId: string): Promise<string | null> {
    const key = this.ctx.secrets.get().tmdbKey;
    if (!key || !/^tt\d+$/.test(imdbId)) return null;
    const bearer = key.length > 40;
    const url = `https://api.themoviedb.org/3/find/${imdbId}?external_source=imdb_id${bearer ? '' : `&api_key=${key}`}`;
    const res = await fetch(url, { headers: bearer ? { Authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const j = (await res.json()) as { movie_results?: { backdrop_path?: string }[]; tv_results?: { backdrop_path?: string }[] };
    const p = j.movie_results?.[0]?.backdrop_path ?? j.tv_results?.[0]?.backdrop_path;
    return p ? `https://image.tmdb.org/t/p/original${p}` : null;
  }

  /** Mock album art / backdrops for dev data. */
  async synthImage(bucket: string, name: string, colors: string[], w: number, h: number): Promise<string> {
    const dir = path.join(dirs.art, `_${bucket}`);
    const file = path.join(dir, `${name}.jpg`);
    if (!fs.existsSync(file)) {
      fs.mkdirSync(dir, { recursive: true });
      const [a, b, c] = [colors[0], colors[1] ?? colors[0], colors[2] ?? colors[0]];
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
        <defs>
          <linearGradient id="l" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${c}"/></linearGradient>
          <radialGradient id="r" cx="30%" cy="70%" r="60%"><stop offset="0" stop-color="${b}"/><stop offset="1" stop-color="${b}" stop-opacity="0"/></radialGradient>
        </defs>
        <rect width="${w}" height="${h}" fill="url(#l)"/><rect width="${w}" height="${h}" fill="url(#r)"/>
        <circle cx="${w * 0.72}" cy="${h * 0.3}" r="${Math.min(w, h) * 0.22}" fill="#fff" fill-opacity="0.1"/>
        <rect x="${w * 0.08}" y="${h * 0.62}" width="${w * 0.5}" height="${h * 0.04}" fill="#fff" fill-opacity="0.18"/>
      </svg>`;
      await sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toFile(file);
    }
    return `/art/_${bucket}/${name}.jpg`;
  }
}
