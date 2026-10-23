// Music video background (§5.12): find the track's official video on YouTube,
// resolve a muted, highest-quality, never-AV1 stream with yt-dlp, cache it, and
// allow manual correction. yt-dlp is kept updated (it breaks when YouTube changes).

import { execFile } from 'node:child_process';
import type { Ctx } from '../ctx';
import { YTDLP_FORMAT, YTDLP_FORMAT_V1 } from '../config/schema';
import { createLog, errMsg } from '../log';
import { findTool } from '../win/tools';

const log = createLog('musicvideo');

function run(exe: string, args: string[], timeoutMs = 45_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(exe, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim().split('\n').slice(-1)[0]));
      else resolve(stdout.trim());
    });
  });
}

export function youtubeId(url: string): string | null {
  const m = /(?:youtu\.be\/|v=|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})/.exec(url);
  return m ? m[1] : /^[A-Za-z0-9_-]{11}$/.test(url) ? url : null;
}

export class MusicVideoService {
  private streams = new Map<string, { url: string; expires: number }>();
  private current: string | null = null;

  constructor(private ctx: Ctx) {}

  start(): void {
    if (this.ctx.config.get().integrations.ytdlp.format === YTDLP_FORMAT_V1) {
      this.ctx.config.update((c) => {
        c.integrations.ytdlp.format = YTDLP_FORMAT;
      });
    }
    this.ctx.hub.update((s) => {
      s.nowPlaying.musicVideo.enabled = this.ctx.config.get().ui.musicVideoDefault;
      s.integrations.ytdlp = this.exe() ? 'ok' : 'missing';
    });
    void this.maybeUpdate();
    setInterval(() => void this.maybeUpdate(), 6 * 3600_000).unref();
  }

  exe(): string | null {
    return findTool('yt-dlp.exe', this.ctx.config.get().integrations.ytdlp.path);
  }

  private async maybeUpdate(): Promise<void> {
    const cfg = this.ctx.config.get().integrations.ytdlp;
    const exe = this.exe();
    if (!exe || !cfg.autoUpdate) return;
    if (cfg.lastUpdate && Date.now() - cfg.lastUpdate < 3 * 86_400_000) return;
    this.ctx.hub.update((s) => {
      s.integrations.ytdlp = 'updating';
    });
    try {
      const out = await run(exe, ['-U'], 120_000);
      log.info('yt-dlp update check', { result: out.split('\n').slice(-1)[0] });
      this.ctx.config.update((c) => {
        c.integrations.ytdlp.lastUpdate = Date.now();
      });
      this.ctx.hub.update((s) => {
        s.integrations.ytdlp = 'ok';
      });
    } catch (e) {
      // winget-managed copies can't self-update; winget upgrades them instead.
      log.info('yt-dlp self-update not possible (update with: winget upgrade yt-dlp.yt-dlp)', { error: errMsg(e) });
      this.ctx.config.update((c) => {
        c.integrations.ytdlp.lastUpdate = Date.now();
      });
      this.ctx.hub.update((s) => {
        s.integrations.ytdlp = 'ok';
      });
    }
  }

  setEnabled(enabled: boolean): void {
    this.ctx.hub.update((s) => {
      s.nowPlaying.musicVideo.enabled = enabled;
      if (!enabled) s.nowPlaying.musicVideo = { enabled, status: 'off', streamUrl: null, videoId: null };
    });
    const np = this.ctx.hub.s.nowPlaying;
    if (enabled && np.id) this.onTrack(np.id, np.artist, np.title);
  }

  onTrack(trackId: string, artist: string, title: string): void {
    this.current = trackId;
    if (!this.ctx.hub.s.nowPlaying.musicVideo.enabled) return;
    void this.resolve(trackId, artist, title);
  }

  private set(trackId: string, patch: Partial<{ status: 'searching' | 'ready' | 'unavailable' | 'error'; streamUrl: string | null; videoId: string | null }>): void {
    if (this.current !== trackId) return;
    this.ctx.hub.update((s) => {
      Object.assign(s.nowPlaying.musicVideo, patch);
    });
  }

  private async resolve(trackId: string, artist: string, title: string): Promise<void> {
    const exe = this.exe();
    if (!exe) {
      this.set(trackId, { status: 'unavailable', streamUrl: null, videoId: null });
      return;
    }
    this.set(trackId, { status: 'searching', streamUrl: null });
    try {
      let videoId = this.ctx.musicVideos.get()[trackId]?.videoId ?? null;
      if (!videoId && !(trackId in this.ctx.musicVideos.get())) {
        const q = `ytsearch1:${artist} - ${title} official video`;
        videoId = (await run(exe, ['--flat-playlist', '--print', 'id', '--no-warnings', q])).split('\n')[0] || null;
        this.ctx.musicVideos.update((c) => {
          c[trackId] = { videoId, manual: false, at: Date.now() };
        });
      }
      if (!videoId) {
        this.set(trackId, { status: 'unavailable', videoId: null });
        return;
      }
      const url = await this.stream(videoId);
      this.set(trackId, { status: 'ready', streamUrl: url, videoId });
    } catch (e) {
      log.warn('Music video lookup failed', { trackId, error: errMsg(e) });
      this.set(trackId, { status: 'error', streamUrl: null });
    }
  }

  /** Video-only stream URL (it plays muted): highest quality up to 2160p, never AV1 (no hardware decode on UHD 630). */
  private async stream(videoId: string): Promise<string> {
    const hit = this.streams.get(videoId);
    if (hit && hit.expires > Date.now() + 10 * 60_000) return hit.url;
    const exe = this.exe()!;
    const fmt = this.ctx.config.get().integrations.ytdlp.format;
    const url = (await run(exe, ['-f', fmt, '--get-url', '--no-warnings', `https://www.youtube.com/watch?v=${videoId}`])).split('\n')[0];
    const exp = Number(new URL(url).searchParams.get('expire') ?? 0) * 1000;
    this.streams.set(videoId, { url, expires: exp || Date.now() + 3 * 3600_000 });
    return url;
  }

  /** Manual correction from the phone or Advanced Settings: a YouTube URL for the current track. */
  async override(url: string): Promise<void> {
    const np = this.ctx.hub.s.nowPlaying;
    if (!np.id) throw new Error('Nothing is playing');
    const videoId = youtubeId(url);
    if (!videoId) throw new Error('Not a YouTube link');
    this.ctx.musicVideos.update((c) => {
      c[np.id!] = { videoId, manual: true, at: Date.now() };
    });
    this.current = np.id;
    if (np.musicVideo.enabled) await this.resolve(np.id, np.artist, np.title);
  }
}
