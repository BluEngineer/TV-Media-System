// Spotify Now Playing (§5.12). The official desktop app is the Connect target;
// we read playback through the Web API (OAuth PKCE) and control it. A mock mode
// feeds fake tracks so the viewer can be built without an account.

import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { emptyNowPlaying, featureOn, type NowPlaying, type SpotifyPick, type SpotifyPickRow } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';
import { DATA_DIR } from '../paths';
import { tapKey } from '../win/input';
import { topLevelWindows } from '../win/windows';

/**
 * When Spotify's rate limit ends. Kept on disk: an agent restart (frequent while developing)
 * must not ask again early, which can stretch the ban.
 */
const RATE_LIMIT_FILE = path.join(DATA_DIR, 'spotify-rate-limit.json');
/** Tracks seen only through the desktop app's window title get ids like this (no Spotify id). */
const LOCAL_ID = 'local:';

interface LocalState {
  /** The desktop app has a window. */
  open: boolean;
  /** Its title shows a track ("Artist - Song"). */
  playing: boolean;
  artist: string;
  title: string;
}

const log = createLog('spotify');
// The read scopes feed the Media tab's picks (recently played, top tracks, playlists). Accounts that
// signed in before they were added get "sign in again" there; playback keeps working meanwhile.
const SCOPES = 'user-read-playback-state user-read-currently-playing user-modify-playback-state user-top-read user-read-recently-played playlist-read-private';

interface SpImage { url: string; width: number | null }
interface SpItem {
  id: string;
  name: string;
  duration_ms: number;
  artists?: { name: string }[];
  album?: { name: string; release_date?: string; images: SpImage[] };
  show?: { name: string; publisher?: string; images: SpImage[] };
  images?: SpImage[];
}
interface SpPlayer {
  device?: { id: string; name: string; type: string; is_active: boolean };
  progress_ms: number | null;
  is_playing: boolean;
  item: SpItem | null;
}

interface SpTrack {
  uri: string;
  name: string;
  artists?: { name: string }[];
  album?: { name: string; images: SpImage[] };
}
interface SpAlbum {
  uri: string;
  name: string;
  artists?: { name: string }[];
  images: SpImage[];
}
interface SpPlaylist {
  uri: string;
  name: string;
  owner?: { display_name?: string };
  images: SpImage[] | null;
  tracks?: { total: number };
}

/** A cover around 300 px (Spotify lists 640, 300 and 64). */
function cover(images: SpImage[] | null | undefined): string | null {
  const list = [...(images ?? [])].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (list.find((i) => (i.width ?? 0) >= 250) ?? list.at(-1))?.url ?? null;
}

const artistNames = (a?: { name: string }[]) => (a ?? []).map((x) => x.name).join(', ');

/**
 * The Media tab's Spotify rows from the web API's answers. Spotify closed its recommendations
 * to new apps (Nov 2024), so these are what is left: recently played, top tracks (last weeks),
 * your playlists and new releases.
 */
export function picksFrom(data: {
  recent?: { items?: { track: SpTrack | null }[] } | null;
  top?: { items?: SpTrack[] } | null;
  playlists?: { items?: (SpPlaylist | null)[] } | null;
  releases?: { albums?: { items?: SpAlbum[] } } | null;
}): SpotifyPickRow[] {
  const track = (t: SpTrack): SpotifyPick => ({ uri: t.uri, kind: 'track', title: t.name, subtitle: artistNames(t.artists), art: cover(t.album?.images) });
  const unique = (list: SpotifyPick[]) => list.filter((p, i) => list.findIndex((q) => q.uri === p.uri) === i);
  const rows: SpotifyPickRow[] = [
    {
      id: 'recent',
      title: 'Recently played',
      items: unique((data.recent?.items ?? []).map((i) => i.track).filter((t): t is SpTrack => !!t?.uri).map(track)).slice(0, 20),
    },
    { id: 'top', title: 'Your top tracks', items: unique((data.top?.items ?? []).filter((t) => t?.uri).map(track)).slice(0, 20) },
    {
      id: 'playlists',
      title: 'Your playlists',
      items: (data.playlists?.items ?? [])
        .filter((p): p is SpPlaylist => !!p?.uri)
        .map((p) => ({
          uri: p.uri,
          kind: 'playlist' as const,
          title: p.name,
          subtitle: [p.owner?.display_name, p.tracks?.total ? `${p.tracks.total} songs` : null].filter(Boolean).join(' · '),
          art: cover(p.images),
        }))
        .slice(0, 20),
    },
    {
      id: 'new',
      title: 'New releases',
      items: (data.releases?.albums?.items ?? [])
        .filter((a) => a?.uri)
        .map((a) => ({ uri: a.uri, kind: 'album' as const, title: a.name, subtitle: artistNames(a.artists), art: cover(a.images) }))
        .slice(0, 20),
    },
  ];
  return rows.filter((r) => r.items.length);
}

const MOCK_TRACKS = [
  { title: 'Northern Lights', artist: 'Kaleo Drift', album: 'Low Sun', year: '2024', colors: ['#d8683a', '#2a6c8c', '#6b2a62'], dur: 214_000 },
  { title: 'Glass Harbour', artist: 'Mira Sol', album: 'Tidewater', year: '2023', colors: ['#2f8f83', '#1b2f6b', '#c9b25a'], dur: 187_000 },
  { title: 'Paper Planes at Dusk', artist: 'The Quiet Hours', album: 'Arcades', year: '2025', colors: ['#7d3cc4', '#e0567a', '#1c1f4a'], dur: 241_000 },
];

export class SpotifyService {
  private verifiers = new Map<string, { verifier: string; at: number }>();
  private timer: NodeJS.Timeout | null = null;
  private lastItemId: string | null = null;
  private wasPlaying = false;
  private primed = false;
  private emptyPolls = 0;
  private lastQueueAt = 0;
  private backoffUntil = (() => {
    try {
      return Number(JSON.parse(fs.readFileSync(RATE_LIMIT_FILE, 'utf8')).until) || 0;
    } catch {
      return 0;
    }
  })();
  private mock = { idx: 0, startedAt: Date.now(), pausedAt: 0 as number, playing: true };

  constructor(private ctx: Ctx) {}

  private cfg() {
    return this.ctx.config.get().integrations.spotify;
  }

  start(): void {
    this.setStatus();
    this.schedule(500);
    this.ctx.config.on('change', () => this.setStatus());
    // The desktop app is the Connect target (§5.12): keep it running, minimised.
    setTimeout(() => void this.keepDesktopRunning(), 8000);
    this.keeper = setInterval(() => void this.keepDesktopRunning(), 120_000);
    this.devicesTimer = setInterval(() => void this.refreshDevices(), 120_000);
    this.countTimer = setInterval(() => this.logRequests(), 15 * 60_000);
    // Media tab picks: four requests every half hour.
    setTimeout(() => void this.refreshPicks(), 20_000).unref();
    this.picksTimer = setInterval(() => void this.refreshPicks(), 30 * 60_000);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.keeper) clearInterval(this.keeper);
    if (this.devicesTimer) clearInterval(this.devicesTimer);
    if (this.countTimer) clearInterval(this.countTimer);
    if (this.picksTimer) clearInterval(this.picksTimer);
  }

  // ───── Media tab picks ─────

  async refreshPicks(): Promise<void> {
    // Switched off in Advanced Settings → Features: no Spotify rows, no requests.
    if (!featureOn(this.ctx.config.get().features, 'spotify')) {
      this.ctx.hub.update((s) => void (s.feeds.spotify = { ...s.feeds.spotify, rows: [] }));
      return;
    }
    const status = this.ctx.hub.s.integrations.spotify;
    if (status === 'mock') {
      const art = await Promise.all(MOCK_TRACKS.map((t, i) => this.ctx.art.synthImage('np-mock', `pick${i}`, t.colors, 300, 300)));
      const items = MOCK_TRACKS.map((t, i) => ({ uri: `spotify:track:mock${i}`, kind: 'track' as const, title: t.title, subtitle: t.artist, art: art[i] }));
      this.ctx.hub.update((s) => {
        s.feeds.spotify = { status: 'ok', rows: [{ id: 'recent', title: 'Recently played', items }], updatedAt: Date.now() };
      });
      return;
    }
    if (status !== 'connected') {
      this.ctx.hub.update((s) => {
        s.feeds.spotify = { status: 'off', rows: [], updatedAt: null };
      });
      return;
    }
    // 401/403: signed in before the read permissions existed.
    const get = <T>(p: string): Promise<T | null | 'denied'> =>
      this.api<T>('GET', p).catch((e: Error) => (/HTTP 40[13]/.test(e.message) ? ('denied' as const) : Promise.reject(e)));
    try {
      const recent = await get<{ items?: { track: SpTrack | null }[] }>('/me/player/recently-played?limit=40');
      const top = await get<{ items?: SpTrack[] }>('/me/top/tracks?time_range=short_term&limit=20');
      const playlists = await get<{ items?: (SpPlaylist | null)[] }>('/me/playlists?limit=20');
      const releases = await get<{ albums?: { items?: SpAlbum[] } }>('/browse/new-releases?limit=20');
      const ok = <T>(v: T | null | 'denied'): T | null => (v === 'denied' ? null : v);
      const rows = picksFrom({ recent: ok(recent), top: ok(top), playlists: ok(playlists), releases: ok(releases) });
      const needsLogin = recent === 'denied' || top === 'denied' || playlists === 'denied';
      this.ctx.hub.update((s) => {
        s.feeds.spotify = { status: needsLogin ? 'needs-login' : 'ok', rows, updatedAt: Date.now() };
      });
    } catch (e) {
      log.debug('Spotify picks failed', { error: errMsg(e) });
      if (!this.ctx.hub.s.feeds.spotify.rows.length) {
        this.ctx.hub.update((s) => {
          s.feeds.spotify = { ...s.feeds.spotify, status: 'error' };
        });
      }
    }
  }

  /** Plays a pick on this PC (Spotify Connect) and opens Now Playing on the TV. */
  async play(uri: string): Promise<void> {
    if (!/^spotify:(track|album|playlist|artist|show|episode):\w+$/.test(uri)) throw new Error('Not a Spotify link');
    const status = this.ctx.hub.s.integrations.spotify;
    if (status === 'mock') {
      this.mock.playing = true;
      await this.pollMock();
    } else {
      if (status !== 'connected') throw new Error('Spotify not connected');
      const r = await this.api<{ devices: { id: string; name: string }[] }>('GET', '/me/player/devices');
      const dev = (r?.devices ?? []).find((d) => this.isThisDevice(d.name));
      if (!dev) {
        await this.keepDesktopRunning();
        throw new Error('This PC is not visible in Spotify yet; is the Spotify app running and logged in?');
      }
      const single = uri.startsWith('spotify:track:') || uri.startsWith('spotify:episode:');
      await this.apiJson('PUT', `/me/player/play?device_id=${encodeURIComponent(dev.id)}`, single ? { uris: [uri] } : { context_uri: uri });
      log.info('Playing a pick', { uri });
      setTimeout(() => void this.poll().catch(() => undefined), 800);
    }
    this.ctx.tv.pauseYouTube('Spotify started');
    this.ctx.shell.send({ cmd: 'screen', screen: 'nowplaying' });
    this.ctx.tv.focusLauncher();
  }

  private keeper: NodeJS.Timeout | null = null;
  private picksTimer: NodeJS.Timeout | null = null;
  private devicesTimer: NodeJS.Timeout | null = null;
  private countTimer: NodeJS.Timeout | null = null;
  /** Web API requests since the last report (Spotify rate-limits busy apps for half an hour or more). */
  private requests = 0;
  /** The desktop app's state at the last tick ("Artist - Song", "paused" or "closed"), and the last web API poll. */
  private lastLocal = '';
  private lastApiAt = 0;

  private processRunning(image: string): Promise<boolean> {
    return new Promise((resolve) =>
      execFile('tasklist', ['/FI', `IMAGENAME eq ${image}`, '/NH', '/FO', 'CSV'], { windowsHide: true, timeout: 8000 }, (err, out) =>
        resolve(!err && out.toLowerCase().includes(image.toLowerCase())),
      ),
    );
  }

  private async keepDesktopRunning(): Promise<void> {
    if (!this.cfg().keepDesktopRunning || process.platform !== 'win32') return;
    if (!featureOn(this.ctx.config.get().features, 'spotify')) return;
    const app = this.ctx.apps.entry('spotify');
    const exe = app ? this.ctx.apps.executable(app) : null;
    if (!exe || exe.startsWith('shell:')) return;
    if (await this.processRunning('Spotify.exe')) return;
    log.info('Starting the Spotify desktop app minimised (Connect target)');
    spawn(exe, ['--minimized'], { detached: true, stdio: 'ignore', cwd: path.dirname(exe) }).unref();
    // Spotify sometimes shows its window anyway: give focus back to the launcher.
    setTimeout(() => {
      if (this.ctx.hub.s.foreground.appId === 'spotify' && this.ctx.hub.s.shell.screen !== 'nowplaying') this.ctx.tv.focusLauncher();
    }, 6000);
  }

  /** Whether this PC shows up as a Spotify Connect device (for "Play on this TV"). */
  private async refreshDevices(): Promise<void> {
    if (this.ctx.hub.s.integrations.spotify !== 'connected') return;
    try {
      const r = await this.api<{ devices: { id: string; name: string }[] }>('GET', '/me/player/devices');
      const here = (r?.devices ?? []).some((d) => this.isThisDevice(d.name));
      if (here !== this.ctx.hub.s.integrations.spotifyDeviceHere) {
        this.ctx.hub.update((s) => {
          s.integrations.spotifyDeviceHere = here;
        });
      }
    } catch {
      /* ignore */
    }
  }

  /** Moves playback to this PC's Spotify app (Connect transfer). */
  async transferHere(): Promise<void> {
    const status = this.ctx.hub.s.integrations.spotify;
    if (status === 'mock') {
      this.mock.playing = true;
      await this.pollMock();
      return;
    }
    if (status !== 'connected') throw new Error('Spotify not connected');
    const r = await this.api<{ devices: { id: string; name: string }[] }>('GET', '/me/player/devices');
    const dev = (r?.devices ?? []).find((d) => this.isThisDevice(d.name));
    if (!dev) {
      await this.keepDesktopRunning();
      throw new Error('This PC is not visible in Spotify yet; is the Spotify app running and logged in?');
    }
    await this.apiJson('PUT', '/me/player', { device_ids: [dev.id], play: true });
    setTimeout(() => void this.poll().catch(() => undefined), 800);
  }

  private logRequests(): void {
    if (this.requests) log.info('Spotify web API requests in the last 15 min', { count: this.requests });
    this.requests = 0;
  }

  /** Every web API request passes here: none at all while Spotify holds us off (asking again can stretch the ban). */
  private gate(): void {
    const left = this.backoffUntil - Date.now();
    if (left > 0) throw new Error(`Rate limited for ${Math.ceil(left / 1000)}s more`);
    this.requests++;
  }

  private rateLimited(res: Response): Error {
    const wait = Number(res.headers.get('retry-after') ?? '5');
    this.backoffUntil = Date.now() + wait * 1000;
    try {
      fs.writeFileSync(RATE_LIMIT_FILE, JSON.stringify({ until: this.backoffUntil }));
    } catch {
      /* only matters across restarts */
    }
    if (wait > 60) log.warn('Spotify rate limit: showing what the desktop app plays meanwhile', { minutes: Math.round(wait / 60) });
    return new Error(`Rate limited for ${wait}s`);
  }

  private async apiJson(method: string, pathname: string, body: unknown): Promise<void> {
    this.gate();
    const res = await fetch(`https://api.spotify.com/v1${pathname}`, {
      method,
      headers: { Authorization: `Bearer ${await this.accessToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 429) throw this.rateLimited(res);
    if (!res.ok && res.status !== 204) throw new Error(`Spotify: HTTP ${res.status}`);
  }

  private setStatus(): void {
    const cfg = this.cfg();
    const sec = this.ctx.secrets.get().spotify;
    const status = cfg.mock ? 'mock' : !cfg.clientId ? 'unconfigured' : sec?.refreshToken ? 'connected' : 'disconnected';
    if (this.ctx.hub.s.integrations.spotify !== status) {
      this.ctx.hub.update((s) => {
        s.integrations.spotify = status;
      });
    }
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tick(), ms);
  }

  /**
   * Every second, but the web API only when needed: the desktop app's window title shows a new
   * track or a pause the moment it happens (free, local), so Spotify is asked when that title
   * changes, plus now and then for the position. Rate limits stay far away even in long sessions.
   */
  private async tick(): Promise<void> {
    const status = this.ctx.hub.s.integrations.spotify;
    let local: LocalState | null = null;
    try {
      if (status === 'mock') await this.pollMock();
      else if (status === 'connected') {
        local = this.localState();
        const key = local.playing ? `${local.artist} - ${local.title}` : local.open ? 'paused' : 'closed';
        const changed = key !== this.lastLocal;
        this.lastLocal = key;
        if (Date.now() < this.backoffUntil) this.applyLocal(local);
        else if (changed || Date.now() - this.lastApiAt > this.apiInterval(local)) {
          this.lastApiAt = Date.now();
          await this.poll();
        }
      }
    } catch (e) {
      log.warn('Spotify poll failed', { error: errMsg(e) });
      if (local) this.applyLocal(local);
    }
    this.schedule(status === 'connected' || status === 'mock' ? 1000 : 15_000);
  }

  /** How long the web API can wait. Track changes and pauses come from the window title; this is for the position (seeks, drift). */
  private apiInterval(local: LocalState): number {
    const s = this.ctx.hub.s;
    if (local.playing) return s.shell.screen === 'nowplaying' || s.nowPlaying.musicVideo.status === 'ready' ? 15_000 : 30_000;
    // Playing on another device (the phone, a speaker): the title here can't tell, so a bit more often.
    if (s.nowPlaying.playing && !s.nowPlaying.onThisDevice) return 10_000;
    return 30_000;
  }

  /** What the desktop app on this PC shows: "Artist - Song" while it plays, just "Spotify…" when paused. */
  private localState(): LocalState {
    const w = topLevelWindows().find((x) => x.exeName === 'spotify.exe');
    const m = w ? /^(.+?) - (.+)$/.exec(w.title) : null;
    return { open: !!w, playing: !!m, artist: m?.[1] ?? '', title: m?.[2] ?? '' };
  }

  /**
   * While Spotify's web API holds us off (rate limit) or can't be reached: what the desktop app
   * shows. No cover or position, but the TV keeps showing what's on.
   */
  private applyLocal(local: LocalState): void {
    const np = this.ctx.hub.s.nowPlaying;
    if (!local.playing) {
      if (np.source === 'spotify' && np.playing) {
        this.wasPlaying = false;
        this.ctx.hub.update((st) => {
          st.nowPlaying.playing = false;
        });
      }
      return;
    }
    const { artist, title } = local;
    if (np.source === 'spotify' && np.title === title && np.artist === artist) {
      if (!np.playing) {
        this.wasPlaying = true;
        this.ctx.hub.update((st) => {
          st.nowPlaying.playing = true;
          st.nowPlaying.sampledAt = Date.now();
        });
      }
      return;
    }
    this.lastItemId = null;
    this.applyNowPlaying(
      { source: 'spotify', playing: true, id: `${LOCAL_ID}${artist} - ${title}`, title, artist, album: '', year: '', artUrl: null, progressMs: 0, durationMs: 0, sampledAt: Date.now(), device: os.hostname(), onThisDevice: true },
      true,
    );
  }

  // ───── OAuth (PKCE) ─────

  loginUrl(): string {
    const cfg = this.cfg();
    if (!cfg.clientId) throw new Error('Set the Spotify client ID first (Advanced Settings → Integrations)');
    const verifier = crypto.randomBytes(48).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const state = crypto.randomBytes(12).toString('base64url');
    this.verifiers.set(state, { verifier, at: Date.now() });
    const q = new URLSearchParams({
      client_id: cfg.clientId,
      response_type: 'code',
      redirect_uri: cfg.redirectUri,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      scope: SCOPES,
      state,
    });
    return `https://accounts.spotify.com/authorize?${q}`;
  }

  async callback(code: string, state: string): Promise<void> {
    const v = this.verifiers.get(state);
    this.verifiers.delete(state);
    if (!v || Date.now() - v.at > 15 * 60_000) throw new Error('Login expired, try again');
    const cfg = this.cfg();
    const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri, client_id: cfg.clientId, code_verifier: v.verifier });
    const tok = await this.tokenRequest(body);
    await this.ctx.secrets.update((s) => {
      s.spotify = { accessToken: tok.access_token, refreshToken: tok.refresh_token ?? '', expiresAt: Date.now() + tok.expires_in * 1000 };
    });
    log.info('Spotify connected');
    this.setStatus();
    this.schedule(100);
    setTimeout(() => void this.refreshPicks(), 2000).unref();
  }

  async logout(): Promise<void> {
    await this.ctx.secrets.update((s) => {
      delete s.spotify;
    });
    this.setStatus();
    this.clearNowPlaying();
  }

  private async tokenRequest(body: URLSearchParams): Promise<{ access_token: string; refresh_token?: string; expires_in: number }> {
    const res = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Spotify token: HTTP ${res.status} ${await res.text()}`);
    return (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number };
  }

  private async accessToken(): Promise<string> {
    const sec = this.ctx.secrets.get().spotify;
    if (!sec) throw new Error('Spotify not connected');
    if (Date.now() < sec.expiresAt - 60_000) return sec.accessToken;
    const tok = await this.tokenRequest(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: sec.refreshToken, client_id: this.cfg().clientId }));
    await this.ctx.secrets.update((s) => {
      s.spotify = { accessToken: tok.access_token, refreshToken: tok.refresh_token ?? sec.refreshToken, expiresAt: Date.now() + tok.expires_in * 1000 };
    });
    return tok.access_token;
  }

  private async api<T>(method: string, pathname: string): Promise<T | null> {
    this.gate();
    const res = await fetch(`https://api.spotify.com/v1${pathname}`, {
      method,
      headers: { Authorization: `Bearer ${await this.accessToken()}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 204) return null;
    if (res.status === 429) throw this.rateLimited(res);
    if (res.status === 401) {
      await this.ctx.secrets.update((s) => {
        if (s.spotify) s.spotify.expiresAt = 0;
      });
      throw new Error('Token expired');
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (!text) return null;
    // Player commands (play, pause, next…) now answer 200 with a plain-text snapshot id, not JSON.
    try {
      return JSON.parse(text) as T;
    } catch {
      return null;
    }
  }

  // ───── Polling ─────

  private isThisDevice(name: string | undefined): boolean {
    if (!name) return false;
    const want = this.cfg().deviceName || os.hostname();
    return name.toLowerCase() === want.toLowerCase();
  }

  private async poll(): Promise<void> {
    const p = await this.api<SpPlayer>('GET', '/me/player?additional_types=episode');
    if (!p || !p.item) {
      // Spotify briefly answers "no player" around track and device changes; only a few in a row mean it stopped.
      if (this.ctx.hub.s.nowPlaying.source === 'spotify' && ++this.emptyPolls >= 3) this.clearNowPlaying();
      return;
    }
    this.emptyPolls = 0;
    const it = p.item;
    const images = it.album?.images ?? it.images ?? it.show?.images ?? [];
    const art = [...images].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url ?? null;
    const changed = it.id !== this.lastItemId;
    this.lastItemId = it.id;
    const base: Partial<NowPlaying> = {
      source: 'spotify',
      playing: p.is_playing,
      id: it.id,
      title: it.name,
      artist: it.artists?.map((a) => a.name).join(', ') ?? it.show?.publisher ?? '',
      album: it.album?.name ?? it.show?.name ?? '',
      year: it.album?.release_date?.slice(0, 4) ?? '',
      artUrl: art,
      progressMs: p.progress_ms ?? 0,
      durationMs: it.duration_ms,
      sampledAt: Date.now(),
      device: p.device?.name ?? null,
      onThisDevice: this.isThisDevice(p.device?.name),
    };
    this.applyNowPlaying(base, changed);
    if (changed && art) void this.ctx.art.paletteFromUrl(art).then((palette) => this.setPalette(it.id, palette)).catch(() => undefined);
    // The queue changes when you add songs mid-track too: refresh it now and then while Now Playing is open.
    const viewing = this.ctx.hub.s.shell.screen === 'nowplaying';
    if (changed || (viewing && Date.now() - this.lastQueueAt > 60_000)) this.refreshQueue(it.id);
  }

  /** Up to 20 queued tracks with small artwork, for the TV's queue panel. */
  private refreshQueue(trackId: string): void {
    this.lastQueueAt = Date.now();
    void this.api<{ queue: SpItem[] }>('GET', '/me/player/queue')
      .then((q) => {
        const upNext = (q?.queue ?? []).slice(0, 20).map((x) => {
          const images = x.album?.images ?? x.images ?? x.show?.images ?? [];
          // ~300 px: sharp at 4K for a 4rem thumbnail without pulling the 640 px cover.
          const thumb = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0)).find((i) => (i.width ?? 0) >= 128) ?? images[0];
          return { title: x.name, artist: x.artists?.map((a) => a.name).join(', ') ?? x.show?.name ?? '', artUrl: thumb?.url ?? null, durationMs: x.duration_ms };
        });
        this.ctx.hub.update((s) => {
          if (s.nowPlaying.id === trackId) s.nowPlaying.upNext = upNext;
        });
        // Fetch the next track's music video ahead, so it starts the moment the track does.
        const next = q?.queue?.[0];
        if (next?.id) this.ctx.musicVideo.prefetch(next.id, next.artists?.map((a) => a.name).join(', ') ?? '', next.name, next.duration_ms);
      })
      .catch(() => undefined);
  }

  private async pollMock(): Promise<void> {
    const m = this.mock;
    let t = MOCK_TRACKS[m.idx];
    let elapsed = m.playing ? Date.now() - m.startedAt : m.pausedAt - m.startedAt;
    if (elapsed >= t.dur) {
      m.idx = (m.idx + 1) % MOCK_TRACKS.length;
      m.startedAt = Date.now();
      elapsed = 0;
      t = MOCK_TRACKS[m.idx];
    }
    const id = `mock-${m.idx}`;
    const changed = id !== this.lastItemId;
    this.lastItemId = id;
    const art = await this.ctx.art.synthImage('mock', `album-${m.idx}`, t.colors, 640, 640);
    this.applyNowPlaying(
      {
        source: 'spotify',
        playing: m.playing,
        id,
        title: t.title,
        artist: t.artist,
        album: t.album,
        year: t.year,
        artUrl: art,
        progressMs: elapsed,
        durationMs: t.dur,
        sampledAt: Date.now(),
        device: os.hostname(),
        onThisDevice: true,
        palette: t.colors,
        upNext: [1, 2, 3].map((k) => MOCK_TRACKS[(m.idx + k) % MOCK_TRACKS.length]).map((x) => ({ title: x.title, artist: x.artist })),
      },
      changed,
    );
  }

  private applyNowPlaying(np: Partial<NowPlaying>, trackChanged: boolean): void {
    // mpv video playback owns Now Playing while it runs (a YouTube window, playing or paused, doesn't).
    if (this.ctx.hub.s.player.active && this.ctx.hub.s.player.source === 'mpv') return;
    if (np.playing && np.onThisDevice && !this.wasPlaying) this.ctx.tv.pauseYouTube('Spotify started playing on this TV');
    // The first poll after start only records state; auto-open needs a real transition.
    const startedHere = this.primed && !!np.playing && np.onThisDevice && !this.wasPlaying;
    this.primed = true;
    this.wasPlaying = !!np.playing;
    this.ctx.hub.update((s) => {
      const keep = s.nowPlaying.id === np.id ? { palette: s.nowPlaying.palette, upNext: s.nowPlaying.upNext } : { palette: [], upNext: [] };
      s.nowPlaying = { ...emptyNowPlaying(), ...keep, ...np, musicVideo: s.nowPlaying.musicVideo } as NowPlaying;
    });
    // A music video needs Spotify's track and position, which the window title doesn't give.
    if (trackChanged && np.id && !np.id.startsWith(LOCAL_ID)) this.ctx.musicVideo.onTrack(np.id, np.artist ?? '', np.title ?? '');
    const s = this.ctx.hub.s;
    if (startedHere && this.ctx.config.get().ui.nowPlayingAutoOpen && s.foreground.launcher && s.shell.screen === 'home' && s.panel.power !== 'off') {
      log.info('Playback started on this device, opening Now Playing');
      this.ctx.shell.send({ cmd: 'screen', screen: 'nowplaying' });
    }
  }

  private setPalette(id: string, palette: string[]): void {
    this.ctx.hub.update((s) => {
      if (s.nowPlaying.id === id) s.nowPlaying.palette = palette;
    });
  }

  private clearNowPlaying(): void {
    this.lastItemId = null;
    this.wasPlaying = false;
    this.ctx.hub.update((s) => {
      s.nowPlaying = { ...emptyNowPlaying(), musicVideo: { ...s.nowPlaying.musicVideo, status: 'off', streamUrl: null, videoId: null, offsetMs: 0, sync: 'none' } };
    });
  }

  // ───── Controls ─────

  async control(action: 'playpause' | 'play' | 'pause' | 'next' | 'prev' | 'seek', positionMs?: number): Promise<void> {
    const status = this.ctx.hub.s.integrations.spotify;
    const playing = this.ctx.hub.s.nowPlaying.playing;
    const resolved = action === 'playpause' ? (playing ? 'pause' : 'play') : action;
    if (resolved === 'play') this.ctx.tv.pauseYouTube('Spotify play');
    if (status === 'mock') {
      const m = this.mock;
      if (resolved === 'pause' && m.playing) {
        m.playing = false;
        m.pausedAt = Date.now();
      } else if (resolved === 'play' && !m.playing) {
        m.startedAt += Date.now() - m.pausedAt;
        m.playing = true;
      } else if (resolved === 'next' || resolved === 'prev') {
        m.idx = (m.idx + (resolved === 'next' ? 1 : MOCK_TRACKS.length - 1)) % MOCK_TRACKS.length;
        m.startedAt = Date.now();
        m.pausedAt = Date.now();
      } else if (resolved === 'seek' && positionMs !== undefined) {
        m.startedAt = Date.now() - positionMs;
        m.pausedAt = Date.now();
      }
      await this.pollMock();
      return;
    }
    if (status !== 'connected') throw new Error('Spotify not connected');
    // Rate-limited: the desktop app on this PC still takes the media keys (no seeking).
    if (Date.now() < this.backoffUntil && resolved !== 'seek') {
      tapKey(resolved === 'next' ? 'medianext' : resolved === 'prev' ? 'mediaprev' : 'mediaplaypause');
      setTimeout(() => this.applyLocal(this.localState()), 700);
      return;
    }
    const map = {
      play: ['PUT', '/me/player/play'],
      pause: ['PUT', '/me/player/pause'],
      next: ['POST', '/me/player/next'],
      prev: ['POST', '/me/player/previous'],
      seek: ['PUT', `/me/player/seek?position_ms=${Math.max(0, Math.round(positionMs ?? 0))}`],
    } as const;
    const [method, p] = map[resolved];
    await this.api(method, p);
    setTimeout(() => void this.poll().catch(() => undefined), 350);
  }
}
