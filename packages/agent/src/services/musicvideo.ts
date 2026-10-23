// Music video background (§5.12): find the track's official video on YouTube and
// download it (video only, up to 1080p, never AV1) into the clip cache; the TV plays it
// from the agent while it downloads. The next queued track is fetched ahead. Manual
// correction is possible. yt-dlp is kept updated (it breaks when YouTube changes).
// Sync: the TV plays the video at song time + offsetMs. The offset starts as a guess
// from the lengths, then gets matched against the album audio alongside the download;
// a manual nudge from the TV or phone wins and is remembered per track.

import { execFile } from 'node:child_process';
import type { MusicVideoSync, NowPlaying } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { YTDLP_FORMAT, YTDLP_FORMATS_OLD } from '../config/schema';
import { createLog, errMsg } from '../log';
import { dirs } from '../paths';
import { findTool } from '../win/tools';
import { align, decodeYoutubeAudio, onsetEnvelope } from './audioalign';
import { VideoCache, type Clip } from './videocache';

const log = createLog('musicvideo');

function run(exe: string, args: string[], timeoutMs = 45_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(exe, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim().split('\n').slice(-1)[0]));
      else resolve(stdout.trim());
    });
  });
}

let loads = 0;
/** Where the TV plays a clip from. A fresh `n` per load makes the TV reload even the same clip after a retry. */
function clipUrl(clip: Clip): string {
  return `/musicvideo/${clip.file}?itag=${clip.itag}&n=${++loads}`;
}

export function youtubeId(url: string): string | null {
  const m = /(?:youtu\.be\/|v=|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})/.exec(url);
  return m ? m[1] : /^[A-Za-z0-9_-]{11}$/.test(url) ? url : null;
}

export class MusicVideoService {
  readonly cache = new VideoCache(dirs.musicVideos, () => Math.max(1, this.ctx.config.get().integrations.ytdlp.cacheGb) * 1e9);
  private current: string | null = null;
  private prefetching = false;
  private aligning = new Set<string>();
  /** track|video pairs matched (or attempted) in this session, so retries never download again. */
  private alignAttempted = new Set<string>();
  /** YouTube formats (itags) the TV failed to decode, per video. */
  private badFormats = new Map<string, Set<string>>();

  constructor(private ctx: Ctx) {}

  start(): void {
    if (YTDLP_FORMATS_OLD.includes(this.ctx.config.get().integrations.ytdlp.format)) {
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
      const videoId = await this.lookup(exe, trackId, artist, title);
      if (!videoId) {
        this.set(trackId, { status: 'unavailable', videoId: null });
        return;
      }
      const songMs = this.ctx.hub.s.nowPlaying.durationMs;
      // The album-audio match (first play only) runs alongside the download: the TV plays the local
      // clip, so this PC talking to YouTube no longer disturbs it. The offset snaps in when it lands.
      if (this.needsAlign(trackId, videoId)) void this.autoAlign(trackId, videoId, artist, title, songMs);
      const clip = await this.cache.ensure(videoId, exe, this.formatFor(videoId));
      if (this.current !== trackId) return;
      const sync = this.startingSync(trackId, videoId, clip.durationMs);
      this.set(trackId, { status: 'ready', streamUrl: clipUrl(clip), videoId, ...sync });
    } catch (e) {
      log.warn('Music video lookup failed', { trackId, error: errMsg(e) });
      this.set(trackId, { status: 'error', streamUrl: null });
    }
  }

  /** The YouTube video for a Spotify track: saved, or the first search hit (saved too, even "none"). */
  private async lookup(exe: string, trackId: string, artist: string, title: string): Promise<string | null> {
    const saved = this.ctx.musicVideos.get();
    if (trackId in saved) return saved[trackId].videoId;
    const q = `ytsearch1:${artist} - ${title} official video`;
    const videoId = (await run(exe, ['--flat-playlist', '--print', 'id', '--no-warnings', q])).split('\n')[0] || null;
    this.ctx.musicVideos.update((c) => {
      c[trackId] = { videoId, manual: false, at: Date.now() };
    });
    return videoId;
  }

  /** The format string, minus formats the TV failed to decode for this video (yt-dlp ignores `!=` on ids; the regex form works). */
  private formatFor(videoId: string): string {
    const format = this.ctx.config.get().integrations.ytdlp.format;
    const bad = [...(this.badFormats.get(videoId) ?? [])];
    return bad.length ? format.split('/').map((f) => f + bad.map((i) => `[format_id!~='^${i}$']`).join('')).join('/') : format;
  }

  /** Fetches the next queued track's clip (and its sync) while this one plays, so it starts right away. */
  prefetch(trackId: string, artist: string, title: string, songMs: number): void {
    const exe = this.exe();
    if (!exe || this.prefetching || trackId === this.current || !this.ctx.hub.s.nowPlaying.musicVideo.enabled) return;
    this.prefetching = true;
    void (async () => {
      try {
        const videoId = await this.lookup(exe, trackId, artist, title);
        if (!videoId) return;
        await this.cache.ensure(videoId, exe, this.formatFor(videoId));
        if (this.needsAlign(trackId, videoId)) await this.autoAlign(trackId, videoId, artist, title, songMs);
      } catch (e) {
        log.info('Music video prefetch failed', { trackId, error: errMsg(e) });
      } finally {
        this.prefetching = false;
      }
    })();
  }

  /** The offset to start with: the saved one for this video, else a guess that extra video length is intro. */
  private startingSync(trackId: string, videoId: string, videoMs: number | null): { offsetMs: number; sync: MusicVideoSync } {
    const hit = this.ctx.musicVideos.get()[trackId];
    if (hit?.videoId === videoId && hit.sync && hit.offsetMs !== undefined && hit.sync !== 'length') return { offsetMs: hit.offsetMs, sync: hit.sync };
    const extra = videoMs ? videoMs - this.ctx.hub.s.nowPlaying.durationMs : 0;
    return extra > 1500 && extra < 60_000 ? { offsetMs: extra, sync: 'length' } : { offsetMs: 0, sync: 'none' };
  }

  /** ~10 s: match the video's soundtrack against the album version of the song (songMs long). */
  private async autoAlign(trackId: string, videoId: string, artist: string, title: string, songMs: number): Promise<void> {
    const ytdlp = this.exe();
    const ffmpeg = this.ffmpeg();
    if (!ytdlp || !ffmpeg || this.aligning.has(trackId) || !this.needsAlign(trackId, videoId)) return;
    this.aligning.add(trackId);
    this.alignAttempted.add(`${trackId}|${videoId}`);
    try {
      const refId = await this.findAlbumAudio(ytdlp, artist, title, songMs, videoId);
      if (!refId) {
        log.info('Music video sync: no album-version audio found', { trackId });
        this.markTried(trackId, videoId);
        return;
      }
      const [vid, ref] = await Promise.all([decodeYoutubeAudio(ytdlp, ffmpeg, videoId, 210, 60_000), decodeYoutubeAudio(ytdlp, ffmpeg, refId, 90, 60_000)]);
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

  /** True until the album-audio match has been tried for this video: saved, or attempted in this session. */
  private needsAlign(trackId: string, videoId: string): boolean {
    const saved = this.ctx.musicVideos.get()[trackId];
    if (saved?.videoId === videoId && (saved.alignTried || saved.sync === 'audio' || saved.sync === 'manual')) return false;
    return !this.alignAttempted.has(`${trackId}|${videoId}`);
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
   * The TV couldn't play the clip. A decode/format error (code 3/4) means a bad download or a format
   * the TV can't decode: the clip is dropped and downloaded again without that format (per video, in
   * memory only). Anything else just reloads the same clip.
   */
  async retry(itag?: string, code?: number): Promise<void> {
    const np = this.ctx.hub.s.nowPlaying;
    const videoId = np.musicVideo.videoId;
    if (!np.id || !videoId || !np.musicVideo.enabled) return;
    if (code === 3 || code === 4) {
      if (itag && /^\d+$/.test(itag)) {
        const bad = this.badFormats.get(videoId) ?? new Set<string>();
        bad.add(itag);
        this.badFormats.set(videoId, bad);
      }
      this.cache.drop(videoId);
    }
    log.info('Music video: the TV could not play the clip, trying again', { trackId: np.id, videoId, itag, code });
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
