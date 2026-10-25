// Music-video clip cache (§5.12). Clips are downloaded to disk with yt-dlp and the TV plays
// them from the agent, even while they are still downloading. The TV never talks to YouTube
// itself: no expiring links, no streams cut mid-song (YouTube did that whenever this PC also
// downloaded from it), seeks are instant, replays are free. Oldest clips go past the size cap.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createLog, errMsg } from '../log';

const log = createLog('clips');

export interface Clip {
  videoId: string;
  /** Final file name, e.g. "qRAJowgHqxA.webm"; served at /musicvideo/<file>. */
  file: string;
  ext: string;
  itag: string;
  /** Expected total size; the real one once complete. */
  size: number;
  durationMs: number | null;
  complete: boolean;
  failed: string | null;
  /** Where the bytes are right now: the ".dl" file while downloading, the final file after. */
  path: string;
  /** Settles when the download ends (complete or failed). */
  done: Promise<void>;
  /** Stops the download (while it runs). */
  stop?: () => void;
}

interface Sidecar {
  ext: string;
  itag: string;
  size: number;
  durationMs: number | null;
}

const MIME: Record<string, string> = { webm: 'video/webm', mp4: 'video/mp4' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class VideoCache {
  private clips = new Map<string, Clip>();
  /** Downloads asked for but not yet past yt-dlp's format lookup (so a second ask joins, not repeats). */
  private starting = new Map<string, Promise<Clip>>();

  constructor(
    private dir: string,
    private maxBytes: () => number,
  ) {
    fs.mkdirSync(dir, { recursive: true });
    // Leftovers of downloads cut short by a restart. One can still be locked by the yt-dlp of the
    // previous run (a dev restart doesn't end it): leave it for next time rather than fail to start.
    for (const f of fs.readdirSync(dir)) {
      if (!f.includes('.dl.')) continue;
      try {
        fs.rmSync(path.join(dir, f), { force: true });
      } catch {
        /* still being written */
      }
    }
  }

  /** A finished clip on disk (from an earlier run), or the one downloading now. */
  get(videoId: string): Clip | null {
    const live = this.clips.get(videoId);
    if (live && !live.failed) return live;
    const side = path.join(this.dir, `${videoId}.json`);
    if (!fs.existsSync(side)) return null;
    try {
      const s = JSON.parse(fs.readFileSync(side, 'utf8')) as Sidecar;
      const file = `${videoId}.${s.ext}`;
      const full = path.join(this.dir, file);
      if (!fs.existsSync(full)) return null;
      const clip: Clip = { videoId, file, ext: s.ext, itag: s.itag, size: fs.statSync(full).size, durationMs: s.durationMs, complete: true, failed: null, path: full, done: Promise.resolve() };
      this.clips.set(videoId, clip);
      return clip;
    } catch {
      return null;
    }
  }

  byFile(file: string): Clip | null {
    const id = file.split('.')[0];
    const clip = this.get(id);
    return clip && clip.file === file ? clip : null;
  }

  /** Starts (or joins) the download; resolves once the first bytes are on disk, so playback can begin. */
  async ensure(videoId: string, ytdlp: string, format: string): Promise<Clip> {
    let clip = this.get(videoId);
    if (!clip) {
      let pending = this.starting.get(videoId);
      if (!pending) {
        pending = this.download(videoId, ytdlp, format).finally(() => this.starting.delete(videoId));
        this.starting.set(videoId, pending);
      }
      clip = await pending;
    }
    await this.firstBytes(clip);
    return clip;
  }

  /** Forgets a clip the TV could not play, so the next ensure() downloads it again. */
  drop(videoId: string): void {
    this.clips.get(videoId)?.stop?.();
    this.clips.delete(videoId);
    for (const f of fs.readdirSync(this.dir)) {
      if (!f.startsWith(`${videoId}.`)) continue;
      try {
        fs.rmSync(path.join(this.dir, f), { force: true });
      } catch {
        /* still locked by the stopping download; removed at the next start */
      }
    }
  }

  private download(videoId: string, ytdlp: string, format: string): Promise<Clip> {
    return new Promise((resolve, reject) => {
      const tmpl = path.join(this.dir, `${videoId}.dl.%(ext)s`);
      // before_dl prints the format facts before any byte is written; --no-part writes straight to
      // the ".dl" file so it can be served while it grows.
      const p = spawn(
        ytdlp,
        ['--no-warnings', '--no-part', '--no-continue', '-f', format, '-o', tmpl, '--print', 'before_dl:%(ext)s|%(filesize,filesize_approx)s|%(duration)s|%(format_id)s', '--no-simulate', `https://www.youtube.com/watch?v=${videoId}`],
        { windowsHide: true },
      );
      let out = '';
      let err = '';
      let clip: Clip | null = null;
      let finish: () => void = () => undefined;
      const done = new Promise<void>((r) => (finish = r));
      p.stdout.on('data', (d: Buffer) => {
        out += d.toString();
        if (clip || !out.includes('\n')) return;
        const [ext, size, dur, itag] = out.split('\n')[0].trim().split('|');
        clip = {
          videoId,
          file: `${videoId}.${ext}`,
          ext,
          itag,
          size: Number(size) || 0,
          durationMs: Number(dur) > 0 ? Math.round(Number(dur) * 1000) : null,
          complete: false,
          failed: null,
          path: path.join(this.dir, `${videoId}.dl.${ext}`),
          done,
          stop: () => p.kill(),
        };
        this.clips.set(videoId, clip);
        log.info('Downloading music video', { videoId, itag, mb: Math.round(clip.size / 1e6) });
        resolve(clip);
      });
      p.stderr.on('data', (d: Buffer) => (err += d.toString()));
      p.on('error', (e) => reject(e));
      p.on('close', (code) => {
        const c = clip as Clip | null;
        if (!c) {
          reject(new Error(`yt-dlp: ${err.trim().split('\n').slice(-1)[0] || `exit ${code}`}`));
          return;
        }
        if (code === 0 && fs.existsSync(c.path)) {
          const final = path.join(this.dir, c.file);
          try {
            fs.renameSync(c.path, final);
            c.path = final;
            c.size = fs.statSync(final).size;
            c.complete = true;
            fs.writeFileSync(path.join(this.dir, `${videoId}.json`), JSON.stringify({ ext: c.ext, itag: c.itag, size: c.size, durationMs: c.durationMs } satisfies Sidecar));
            log.info('Music video downloaded', { videoId, mb: Math.round(c.size / 1e6) });
            this.evict(videoId);
          } catch (e) {
            c.failed = errMsg(e);
          }
        } else {
          c.failed = err.trim().split('\n').slice(-1)[0] || `yt-dlp exit ${code}`;
          log.warn('Music video download failed', { videoId, error: c.failed });
          this.clips.delete(videoId);
        }
        finish();
      });
    });
  }

  /** Waits until ~1 MB is on disk (or the download ended), so the TV's first request finds data. */
  private async firstBytes(clip: Clip): Promise<void> {
    const until = Date.now() + 30_000;
    while (!clip.complete && !clip.failed && Date.now() < until) {
      if (fs.existsSync(clip.path) && fs.statSync(clip.path).size >= Math.min(1_000_000, clip.size || 1_000_000)) return;
      await sleep(150);
    }
    if (clip.failed) throw new Error(clip.failed);
  }

  /** Serves a clip with Range support; bytes not downloaded yet are waited for. */
  serve(clip: Clip, range: string | undefined, reply: import('fastify').FastifyReply): unknown {
    const total = clip.complete ? clip.size : clip.size || Number.MAX_SAFE_INTEGER;
    const m = /bytes=(\d+)-(\d*)/.exec(range ?? '');
    const start = m ? Number(m[1]) : 0;
    const end = m && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
    if (start >= total) return reply.code(416).header('Content-Range', `bytes */${total}`).send();
    try {
      fs.utimesSync(clip.path, new Date(), new Date()); // recency for eviction
    } catch {
      /* still downloading on another handle: fine */
    }
    reply.code(m ? 206 : 200).header('Accept-Ranges', 'bytes').header('Content-Type', MIME[clip.ext] ?? 'application/octet-stream').header('Cache-Control', 'no-store');
    if (clip.size) reply.header('Content-Length', String(end - start + 1));
    if (m && clip.size) reply.header('Content-Range', `bytes ${start}-${end}/${total}`);
    return reply.send(Readable.from(readGrowing(clip, start, end)));
  }

  /** Keeps the folder under the size cap by deleting the least recently played clips. */
  private evict(keep: string): void {
    const max = this.maxBytes();
    const files = fs
      .readdirSync(this.dir)
      .filter((f) => !f.endsWith('.json') && !f.includes('.dl.'))
      .map((f) => {
        const st = fs.statSync(path.join(this.dir, f));
        return { f, id: f.split('.')[0], size: st.size, at: st.mtimeMs };
      })
      .sort((a, b) => a.at - b.at);
    let total = files.reduce((n, x) => n + x.size, 0);
    for (const x of files) {
      if (total <= max) break;
      if (x.id === keep || this.clips.get(x.id)?.complete === false) continue;
      this.drop(x.id);
      total -= x.size;
      log.info('Removed an old music video from the cache', { videoId: x.id });
    }
  }
}

/** Reads [start, end] of a file that may still be growing; waits for bytes, gives up after 60 s without any. */
async function* readGrowing(clip: Clip, start: number, end: number): AsyncGenerator<Buffer> {
  const fh = await fs.promises.open(clip.path, 'r');
  let pos = start;
  let idleSince = Date.now();
  try {
    while (pos <= end) {
      const { size } = await fh.stat();
      if (size > pos) {
        const len = Math.min(512 * 1024, end - pos + 1, size - pos);
        const buf = Buffer.allocUnsafe(len);
        const { bytesRead } = await fh.read(buf, 0, len, pos);
        if (!bytesRead) break;
        pos += bytesRead;
        idleSince = Date.now();
        yield buf.subarray(0, bytesRead);
      } else if (clip.complete || clip.failed || Date.now() - idleSince > 60_000) {
        break;
      } else {
        await sleep(150);
      }
    }
  } finally {
    await fh.close();
  }
}
