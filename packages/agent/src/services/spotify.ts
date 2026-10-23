// Spotify Now Playing (§5.12). The official desktop app is the Connect target;
// we read playback through the Web API (OAuth PKCE) and control it. A mock mode
// feeds fake tracks so the viewer can be built without an account.

import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { emptyNowPlaying, type NowPlaying } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';

const log = createLog('spotify');
const SCOPES = 'user-read-playback-state user-read-currently-playing user-modify-playback-state';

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
  private backoffUntil = 0;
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
    this.devicesTimer = setInterval(() => void this.refreshDevices(), 30_000);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.keeper) clearInterval(this.keeper);
    if (this.devicesTimer) clearInterval(this.devicesTimer);
  }

  private keeper: NodeJS.Timeout | null = null;
  private devicesTimer: NodeJS.Timeout | null = null;

  private processRunning(image: string): Promise<boolean> {
    return new Promise((resolve) =>
      execFile('tasklist', ['/FI', `IMAGENAME eq ${image}`, '/NH', '/FO', 'CSV'], { windowsHide: true, timeout: 8000 }, (err, out) =>
        resolve(!err && out.toLowerCase().includes(image.toLowerCase())),
      ),
    );
  }

  private async keepDesktopRunning(): Promise<void> {
    if (!this.cfg().keepDesktopRunning || process.platform !== 'win32') return;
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

  private async apiJson(method: string, pathname: string, body: unknown): Promise<void> {
    const res = await fetch(`https://api.spotify.com/v1${pathname}`, {
      method,
      headers: { Authorization: `Bearer ${await this.accessToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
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

  private async tick(): Promise<void> {
    const status = this.ctx.hub.s.integrations.spotify;
    try {
      if (status === 'mock') await this.pollMock();
      else if (status === 'connected' && Date.now() > this.backoffUntil) await this.poll();
    } catch (e) {
      log.warn('Spotify poll failed', { error: errMsg(e) });
    }
    const np = this.ctx.hub.s.nowPlaying;
    const viewing = this.ctx.hub.s.shell.screen === 'nowplaying';
    this.schedule(viewing ? 1000 : np.playing ? 3000 : 8000);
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
    const res = await fetch(`https://api.spotify.com/v1${pathname}`, {
      method,
      headers: { Authorization: `Bearer ${await this.accessToken()}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 204) return null;
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after') ?? '5');
      this.backoffUntil = Date.now() + wait * 1000;
      throw new Error(`Rate limited for ${wait}s`);
    }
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
    if (changed || (viewing && Date.now() - this.lastQueueAt > 15_000)) this.refreshQueue(it.id);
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
    if (trackChanged && np.id) this.ctx.musicVideo.onTrack(np.id, np.artist ?? '', np.title ?? '');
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
