// Photos and videos from the NAS (§5.13): browse SMB/UNC folders, generate and
// cache thumbnails (sharp for images, ffmpeg for video frames), serve
// screen-sized images. In dev a fake NAS folder with sample content is created.

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { Ctx } from '../ctx';
import { DEV, dirs } from '../paths';
import { createLog, errMsg } from '../log';
import { findTool } from '../win/tools';

const log = createLog('media');

export type MediaKind = 'photos' | 'videos';
const IMAGE = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.avif']);
const VIDEO = new Set(['.mp4', '.mkv', '.mov', '.avi', '.webm', '.m4v', '.ts', '.m2ts', '.wmv']);

export interface MediaEntry {
  name: string;
  path: string;
  kind: 'folder' | 'image' | 'video';
  size?: number;
  mtime?: number;
  cover?: string | null;
}

export class MediaService {
  constructor(private ctx: Ctx) {}

  async start(): Promise<void> {
    if (DEV) await this.ensureFakeNas().catch((e) => log.warn('Fake NAS setup failed', { error: errMsg(e) }));
    this.ctx.hub.update((s) => {
      s.integrations.mpv = findTool('mpv.exe', this.ctx.config.get().integrations.mpv.path) ? 'ok' : 'missing';
    });
  }

  roots(kind: MediaKind): { name: string; path: string }[] {
    const cfg = this.ctx.config.get().media;
    const list = kind === 'photos' ? cfg.photoRoots : cfg.videoRoots;
    if (list.length || !DEV) return list;
    return [{ name: kind === 'photos' ? 'Sample photos' : 'Sample videos', path: path.join(dirs.fakeNas, kind === 'photos' ? 'Photos' : 'Videos') }];
  }

  /** Resolves root + relative path, refusing anything outside the root. */
  resolve(kind: MediaKind, root: number, rel: string): string {
    const r = this.roots(kind)[root];
    if (!r) throw new Error('Unknown media root');
    const full = path.resolve(r.path, rel || '.');
    const base = path.resolve(r.path);
    if (full !== base && !full.startsWith(base + path.sep)) throw new Error('Path outside media root');
    return full;
  }

  async list(kind: MediaKind, root: number, rel: string): Promise<{ path: string; entries: MediaEntry[] }> {
    const dir = this.resolve(kind, root, rel);
    const dirents = await fs.promises.readdir(dir, { withFileTypes: true });
    const entries: MediaEntry[] = [];
    for (const d of dirents) {
      if (d.name.startsWith('.') || d.name.startsWith('@') || d.name === '#recycle') continue;
      const relPath = path.posix.join(rel.replace(/\\/g, '/'), d.name);
      if (d.isDirectory()) {
        entries.push({ name: d.name, path: relPath, kind: 'folder', cover: await this.folderCover(kind, root, relPath) });
        continue;
      }
      const ext = path.extname(d.name).toLowerCase();
      const k = IMAGE.has(ext) ? 'image' : VIDEO.has(ext) ? 'video' : null;
      // Photo albums may contain phone videos (played with mpv); video roots list videos only.
      if (!k || (kind === 'videos' && k === 'image')) continue;
      const st = await fs.promises.stat(path.join(dir, d.name)).catch(() => null);
      entries.push({ name: d.name, path: relPath, kind: k, size: st?.size, mtime: st?.mtimeMs });
    }
    entries.sort((a, b) => (a.kind === 'folder' ? 0 : 1) - (b.kind === 'folder' ? 0 : 1) || a.name.localeCompare(b.name, undefined, { numeric: true }));
    return { path: rel, entries };
  }

  private async folderCover(kind: MediaKind, root: number, rel: string): Promise<string | null> {
    try {
      const dir = this.resolve(kind, root, rel);
      const first = (await fs.promises.readdir(dir)).sort().find((n) => (kind === 'photos' ? IMAGE : VIDEO).has(path.extname(n).toLowerCase()));
      return first ? path.posix.join(rel, first) : null;
    } catch {
      return null;
    }
  }

  private cacheFile(full: string, mtime: number, w: number): string {
    const h = crypto.createHash('sha1').update(`${full}|${mtime}|${w}`).digest('hex');
    return path.join(dirs.thumbs, h.slice(0, 2), `${h}.jpg`);
  }

  /** Thumbnail (or screen-sized image when w is large) as a cached JPEG path. */
  async thumb(kind: MediaKind, root: number, rel: string, w: number): Promise<string> {
    const full = this.resolve(kind, root, rel);
    const st = await fs.promises.stat(full);
    const width = Math.max(64, Math.min(3840, Math.round(w)));
    const out = this.cacheFile(full, st.mtimeMs, width);
    if (fs.existsSync(out)) return out;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const ext = path.extname(full).toLowerCase();
    if (VIDEO.has(ext)) {
      const ffmpeg = findTool('ffmpeg.exe', this.ctx.config.get().integrations.ffmpeg.path);
      if (!ffmpeg) throw new Error('ffmpeg not found');
      await new Promise<void>((resolve, reject) =>
        execFile(ffmpeg, ['-y', '-ss', '5', '-i', full, '-frames:v', '1', '-vf', `scale=${width}:-2`, '-q:v', '4', out], { timeout: 30_000, windowsHide: true }, (err) =>
          err && !fs.existsSync(out) ? reject(err) : resolve(),
        ),
      );
      if (!fs.existsSync(out)) throw new Error('No frame extracted');
      return out;
    }
    const height = Math.round((width * 9) / 16);
    await sharp(full, { failOn: 'none' })
      .rotate()
      .resize(width, width >= 1280 ? height : undefined, { fit: width >= 1280 ? 'inside' : 'cover', withoutEnlargement: true })
      .jpeg({ quality: width >= 1280 ? 86 : 78, mozjpeg: true })
      .toFile(out);
    return out;
  }

  async playVideo(kind: MediaKind, root: number, rel: string): Promise<void> {
    const full = this.resolve(kind, root, rel);
    await this.ctx.mpv.play(full, path.basename(full));
  }

  /** Dev: a fake NAS with generated photos (and a test video if ffmpeg exists). */
  private async ensureFakeNas(): Promise<void> {
    const photos = path.join(dirs.fakeNas, 'Photos');
    const albums: Record<string, string[][]> = {
      'Iceland 2025': [['#0f2c3f', '#5fa3a8', '#e8e4d8'], ['#1b2433', '#8db0c9', '#f2efe6'], ['#2c3e2f', '#88a86b', '#d9e1c5'], ['#3d2b4f', '#c97b84', '#f5d0a9']],
      Family: [['#5a3a22', '#e0a96d', '#f7e7ce'], ['#2a3b5a', '#7aa0d4', '#f0f4fa'], ['#47302a', '#d48a6a', '#fbe3d0']],
      Garden: [['#203a1f', '#7fb069', '#f4e285'], ['#2b4022', '#a3c46b', '#fff3b0'], ['#16301f', '#4f9d69', '#e9f5db']],
    };
    let made = 0;
    for (const [album, list] of Object.entries(albums)) {
      const dir = path.join(photos, album);
      fs.mkdirSync(dir, { recursive: true });
      for (const [i, [a, b, c]] of list.entries()) {
        const file = path.join(dir, `IMG_${1000 + i}.jpg`);
        if (fs.existsSync(file)) continue;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1600">
          <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}"/><stop offset="0.55" stop-color="${b}"/><stop offset="1" stop-color="${a}"/></linearGradient></defs>
          <rect width="2400" height="1600" fill="url(#sky)"/>
          <circle cx="${600 + i * 420}" cy="${420 + i * 40}" r="150" fill="${c}" fill-opacity="0.85"/>
          <path d="M0 1150 L ${400 + i * 90} ${760 + i * 30} L 1100 1100 L ${1600 - i * 80} ${700 + i * 50} L 2400 1120 L 2400 1600 L 0 1600 Z" fill="${a}" fill-opacity="0.92"/>
          <path d="M0 1350 C 600 1250, 1300 1450, 2400 1300 L 2400 1600 L 0 1600 Z" fill="#000" fill-opacity="0.25"/>
        </svg>`;
        await sharp(Buffer.from(svg)).jpeg({ quality: 88 }).toFile(file);
        made++;
      }
    }
    const videos = path.join(dirs.fakeNas, 'Videos');
    fs.mkdirSync(videos, { recursive: true });
    const sample = path.join(videos, 'Test pattern.mp4');
    const ffmpeg = findTool('ffmpeg.exe', this.ctx.config.get().integrations.ffmpeg.path);
    if (ffmpeg && !fs.existsSync(sample)) {
      await new Promise<void>((resolve) =>
        execFile(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', sample], { timeout: 120_000, windowsHide: true }, () => resolve()),
      );
    }
    if (made) log.info('Fake NAS created', { dir: dirs.fakeNas, photos: made });
  }
}
