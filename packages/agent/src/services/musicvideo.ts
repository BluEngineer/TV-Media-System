// Music video background (§5.12): find the track's official video on YouTube,
// resolve a muted, highest-quality, never-AV1 stream with yt-dlp, cache it, and
// allow manual correction. yt-dlp is kept updated (it breaks when YouTube changes).
// Sync: the TV plays the video at song time + offsetMs. The offset starts as a guess
// from the lengths, then gets matched against the album audio in the background;
// a manual nudge from the TV or phone wins and is remembered per track.

import { execFile } from 'node:child_process';
import type { MusicVideoSync, NowPlaying } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { YTDLP_FORMAT, YTDLP_FORMAT_V1 } from '../config/schema';
import { createLog, errMsg } from '../log';
import { findTool } from '../win/tools';
import { align, decodeYoutubeAudio, onsetEnvelope } from './audioalign';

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
  private streams = new Map<string, { url: string; expires: number; durationMs: number | null }>();
  private current: string | null = null;
  private aligning = new Set<string>();
  /** YouTube formats (itags) the TV failed to decode, per video. */
  private badFormats = new Map<string, Set<string>>();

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

  private ffmpeg(): string | null {
    return findTool('ffmpeg.exe', this.ctx.config.get().integrations.ffmpeg.path);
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
    // Remembered: a restart of TV OS keeps the music video the way you left it.
    if (this.ctx.config.get().ui.musicVideoDefault !== enabled) {
      this.ctx.config.update((c) => {
        c.ui.musicVideoDefault = enabled;
      });
    }
    this.ctx.hub.update((s) => {
      s.nowPlaying.musicVideo.enabled = enabled;
      if (!enabled) s.nowPlaying.musicVideo = { enabled, status: 'off', streamUrl: null, videoId: null, offsetMs: 0, sync: 'none' };
    });
    const np = this.ctx.hub.s.nowPlaying;
    if (enabled && np.id) this.onTrack(np.id, np.artist, np.title);
  }

  onTrack(trackId: string, artist: string, title: string): void {
    this.current = trackId;
    if (!this.ctx.hub.s.nowPlaying.musicVideo.enabled) return;
    void this.resolve(trackId, artist, title);
  }

  private set(trackId: string, patch: Partial<NowPlaying['musicVideo']>): void {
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
    this.set(trackId, { status: 'searching', streamUrl: null, offsetMs: 0, sync: 'none' });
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
      const { url, durationMs } = await this.stream(videoId);
      const sync = this.startingSync(trackId, videoId, durationMs);
      this.set(trackId, { status: 'ready', streamUrl: url, videoId, ...sync });
      const saved = this.ctx.musicVideos.get()[trackId];
      if ((sync.sync === 'length' || sync.sync === 'none') && !(saved?.videoId === videoId && saved.alignTried)) {
        // Wait until the TV has the video going: downloading the same video's audio while the TV opens
        // its stream looked like the moment YouTube hands the TV unplayable data.
        setTimeout(() => {
          if (this.current === trackId) void this.autoAlign(trackId, videoId, artist, title);
        }, 12_000).unref();
      }
    } catch (e) {
      log.warn('Music video lookup failed', { trackId, error: errMsg(e) });
      this.set(trackId, { status: 'error', streamUrl: null });
    }
  }

  /** Video-only stream URL (it plays muted): highest quality up to 2160p, never AV1 (no hardware decode on UHD 630). */
  private async stream(videoId: string): Promise<{ url: string; durationMs: number | null }> {
    const hit = this.streams.get(videoId);
    if (hit && hit.expires > Date.now() + 10 * 60_000) return hit;
    const exe = this.exe()!;
    const format = this.ctx.config.get().integrations.ytdlp.format;
    // Formats the TV failed to play for this video are excluded from every alternative of the format string.
    const bad = [...(this.badFormats.get(videoId) ?? [])];
    const fmt = bad.length ? format.split('/').map((f) => f + bad.map((i) => `[format_id!=${i}]`).join('')).join('/') : format;
    const [dur, url] = (await run(exe, ['-f', fmt, '--print', 'duration', '--print', 'urls', '--no-warnings', `https://www.youtube.com/watch?v=${videoId}`])).split('\n');
    const exp = Number(new URL(url).searchParams.get('expire') ?? 0) * 1000;
    const durationMs = Number(dur) > 0 ? Math.round(Number(dur) * 1000) : null;
    const entry = { url, expires: exp || Date.now() + 3 * 3600_000, durationMs };
    this.streams.set(videoId, entry);
    return entry;
  }

  /** The offset to start with: the saved one for this video, else a guess that extra video length is intro. */
  private startingSync(trackId: string, videoId: string, videoMs: number | null): { offsetMs: number; sync: MusicVideoSync } {
    const hit = this.ctx.musicVideos.get()[trackId];
    if (hit?.videoId === videoId && hit.sync && hit.offsetMs !== undefined && hit.sync !== 'length') return { offsetMs: hit.offsetMs, sync: hit.sync };
    const extra = videoMs ? videoMs - this.ctx.hub.s.nowPlaying.durationMs : 0;
    return extra > 1500 && extra < 60_000 ? { offsetMs: extra, sync: 'length' } : { offsetMs: 0, sync: 'none' };
  }

  /** Background (~10 s): match the video's soundtrack against the album version of the song. */
  private async autoAlign(trackId: string, videoId: string, artist: string, title: string): Promise<void> {
    const ytdlp = this.exe();
    const ffmpeg = this.ffmpeg();
    if (!ytdlp || !ffmpeg || this.aligning.has(trackId)) return;
    this.aligning.add(trackId);
    const songMs = this.ctx.hub.s.nowPlaying.durationMs;
    try {
      const refId = await this.findAlbumAudio(ytdlp, artist, title, songMs, videoId);
      if (!refId) {
        log.info('Music video sync: no album-version audio found', { trackId });
        this.markTried(trackId, videoId);
        return;
      }
      const [vid, ref] = await Promise.all([decodeYoutubeAudio(ytdlp, ffmpeg, videoId, 210), decodeYoutubeAudio(ytdlp, ffmpeg, refId, 90)]);
      const a = align(onsetEnvelope(ref), onsetEnvelope(vid));
      if (!a || a.score < 0.45 || a.margin < 0.04) {
        log.info('Music video sync: no confident match, keeping the estimate', { trackId, refId, score: a?.score, margin: a?.margin });
        this.markTried(trackId, videoId);
        return;
      }
      const saved = this.ctx.musicVideos.get()[trackId];
      if (saved?.videoId !== videoId || saved.sync === 'manual') return; // changed meanwhile
      this.ctx.musicVideos.update((c) => {
        c[trackId] = { ...c[trackId], offsetMs: a.offsetMs, sync: 'audio', alignTried: true };
      });
      if (this.ctx.hub.s.nowPlaying.musicVideo.videoId === videoId) this.set(trackId, { offsetMs: a.offsetMs, sync: 'audio' });
      log.info('Music video synced to the album audio', { trackId, offsetMs: a.offsetMs, score: Number(a.score.toFixed(2)) });
    } catch (e) {
      log.warn('Music video sync failed', { trackId, error: errMsg(e) });
    } finally {
      this.aligning.delete(trackId);
    }
  }

  /** A match without a usable result isn't repeated for this video (a download error is, next time). */
  private markTried(trackId: string, videoId: string): void {
    this.ctx.musicVideos.update((c) => {
      if (c[trackId]?.videoId === videoId) c[trackId] = { ...c[trackId], alignTried: true };
    });
  }

  /** The album version on YouTube: same length as the Spotify track, preferring "Artist - Topic" uploads, then "audio". */
  private async findAlbumAudio(exe: string, artist: string, title: string, songMs: number, videoId: string): Promise<string | null> {
    const out = await run(exe, ['--flat-playlist', '--no-warnings', '--print', '%(id)s|%(duration)s|%(channel)s|%(title)s', `ytsearch8:${artist} - ${title} audio`]);
    const rank = (r: { channel: string; title: string }) => (r.channel.endsWith(' - Topic') ? 0 : /audio/i.test(r.title) ? 1 : 2);
    return (
      out
        .split('\n')
        .map((line) => {
          const [id, dur, channel = '', ...rest] = line.split('|');
          return { id, ms: Number(dur) * 1000, channel, title: rest.join('|') };
        })
        .filter((r) => r.id && r.id !== videoId && Math.abs(r.ms - songMs) <= 3000)
        .sort((a, b) => rank(a) - rank(b))[0]?.id ?? null
    );
  }

  /**
   * The TV couldn't play the stream: fetch a fresh link. After a format error (code 3/4) the next
   * try for this video skips that YouTube format, so another one (e.g. H.264) gets a chance. Kept
   * per video and in memory only: a TV page in a bad state rejects every format, and learning
   * from that would block good formats for good.
   */
  async retry(itag?: string, code?: number): Promise<void> {
    const np = this.ctx.hub.s.nowPlaying;
    const videoId = np.musicVideo.videoId;
    if (!np.id || !videoId || !np.musicVideo.enabled) return;
    if (itag && /^\d+$/.test(itag) && (code === 3 || code === 4)) {
      const bad = this.badFormats.get(videoId) ?? new Set<string>();
      bad.add(itag);
      this.badFormats.set(videoId, bad);
    }
    log.info('Music video: the TV could not play the stream, fetching a fresh link', { trackId: np.id, videoId, itag, code });
    this.streams.delete(videoId);
    this.current = np.id;
    await this.resolve(np.id, np.artist, np.title);
  }

  /** Manual fine-tuning from the TV or phone; remembered for this track and wins over the automatic match. */
  nudge(deltaMs: number): void {
    const np = this.ctx.hub.s.nowPlaying;
    const mv = np.musicVideo;
    if (!np.id || !mv.videoId) throw new Error('No music video playing');
    const id = np.id;
    const offsetMs = Math.round(mv.offsetMs + deltaMs);
    this.ctx.musicVideos.update((c) => {
      c[id] = { ...(c[id] ?? { videoId: mv.videoId, manual: false, at: Date.now() }), offsetMs, sync: 'manual' };
    });
    this.ctx.hub.update((s) => {
      s.nowPlaying.musicVideo.offsetMs = offsetMs;
      s.nowPlaying.musicVideo.sync = 'manual';
    });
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
