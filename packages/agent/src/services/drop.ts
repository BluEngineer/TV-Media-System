// Drop to TV (§5.18): photos, videos and links shared from a phone (Web Share
// Target or the phone app's upload button) appear on the TV.

import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../ctx';
import { dirs } from '../paths';
import { createLog } from '../log';
import { youtubeId } from './musicvideo';

const log = createLog('drop');
const IMAGE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
const VIDEO = /\.(mp4|mkv|mov|webm|m4v|avi|3gp)$/i;

export class DropService {
  constructor(private ctx: Ctx) {}

  start(): void {
    this.cleanup();
    setInterval(() => this.cleanup(), 6 * 3600_000).unref();
  }

  /** Stores an uploaded file and shows/plays it. */
  async file(name: string, data: Buffer, mime: string): Promise<string> {
    const safe = path.basename(name).replace(/[^\w.\- ]+/g, '_').slice(-80) || 'drop';
    const file = path.join(dirs.drops, `${Date.now()}-${safe}`);
    await fs.promises.writeFile(file, data);
    const url = `/drops/${encodeURIComponent(path.basename(file))}`;
    if (mime.startsWith('image/') || IMAGE.test(safe)) {
      this.ctx.shell.send({ cmd: 'showPhoto', url, title: safe });
      this.ctx.tv.focusLauncher();
    } else if (mime.startsWith('video/') || VIDEO.test(safe)) {
      await this.ctx.mpv.play(file, safe);
    } else {
      throw new Error('Only photos, videos and links can be dropped');
    }
    log.info('Dropped file', { name: safe, mime });
    return url;
  }

  /** A shared link or text: YouTube → YouTube TV, anything else → browser. */
  link(textOrUrl: string): string {
    const m = /(https?:\/\/[^\s]+)/i.exec(textOrUrl);
    if (!m) throw new Error('No link found');
    const url = m[1];
    const yt = /youtu\.?be/i.test(url) ? youtubeId(url) : null;
    const cfg = this.ctx.config.get().integrations.youtube;
    if (yt) {
      this.ctx.shell.send({ cmd: 'openWindow', kind: 'youtube', url: `${cfg.url}#/watch?v=${yt}`, appId: 'youtube', userAgent: cfg.userAgent });
      log.info('Dropped YouTube link', { id: yt });
      return 'youtube';
    }
    this.ctx.shell.send({ cmd: 'openWindow', kind: 'browser', url, appId: 'browser', toolbar: true });
    log.info('Dropped link', { url });
    return 'browser';
  }

  private cleanup(): void {
    try {
      for (const f of fs.readdirSync(dirs.drops)) {
        const p = path.join(dirs.drops, f);
        if (Date.now() - fs.statSync(p).mtimeMs > 7 * 86_400_000) fs.rmSync(p, { force: true });
      }
    } catch {
      /* ignore */
    }
  }
}
