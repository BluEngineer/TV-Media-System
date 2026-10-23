// Stremio "Continue watching" (§5.9): reads the user's library from Stremio's API
// (datastore of libraryItem, authenticated with the account's authKey), adds
// backdrops from Cinemeta (TMDB as fallback) and builds stremio:// deep links.
// Verify on the real desktop app which deep links it honours (docs/VERIFY.md).

import { formatMinutesLeft, type ContinueItem } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';

const log = createLog('stremio');
const API = 'https://api.strem.io/api';

interface LibraryItem {
  _id: string;
  name: string;
  type: string;
  poster?: string;
  removed?: boolean;
  temp?: boolean;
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

export class StremioService {
  private timer: NodeJS.Timeout | null = null;
  private backdrops = new Map<string, string | null>();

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
    });
  }

  async refresh(): Promise<void> {
    this.setStatus();
    try {
      const status = this.ctx.hub.s.integrations.stremio;
      const items = status === 'mock' ? await this.mockItems() : status === 'connected' ? await this.library() : [];
      this.ctx.hub.update((s) => {
        s.continueWatching = items;
      });
    } catch (e) {
      log.warn('Library refresh failed', { error: errMsg(e) });
      this.ctx.hub.update((s) => {
        s.integrations.stremio = 'error';
      });
    }
  }

  private async library(): Promise<ContinueItem[]> {
    const authKey = this.ctx.secrets.get().stremio?.authKey;
    const res = await fetch(`${API}/datastoreGet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authKey, collection: 'libraryItem', ids: [], all: true }),
      signal: AbortSignal.timeout(20_000),
    });
    const j = (await res.json()) as { result?: LibraryItem[]; error?: { message: string } };
    if (!j.result) throw new Error(j.error?.message ?? 'datastoreGet failed');
    const cw = j.result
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
      if (res.ok) url = ((await res.json()) as { meta?: { background?: string } }).meta?.background ?? null;
    } catch {
      /* ignore */
    }
    if (!url) url = await this.ctx.art.tmdbBackdrop(id).catch(() => null);
    // Full HD: the backdrop also fills the Home hero. Cinemeta's "medium" background is already 1920×1080.
    const local = url ? await this.ctx.art.cacheRemote(url, 'cw', 1920).catch(() => null) : null;
    this.backdrops.set(id, local);
    return local;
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
