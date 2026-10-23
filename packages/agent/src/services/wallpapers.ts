// Wallpaper library for ambient mode (§5.14): imported Wallpaper Engine video and
// web wallpapers, uploads, web URLs and photo folders. Files live in
// <data>/wallpapers/<id>/ and are served at /wallpapers/<id>/… for the TV.

import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { BUILTIN_WALLPAPERS, type Wallpaper } from '@tvos/shared';
import { dirs } from '../paths';
import { createLog, errMsg } from '../log';
import { writeJsonAtomic } from '../config/store';
import { findTool } from '../win/tools';

const log = createLog('wallpapers');
const WE_APP_ID = '431960';

interface Stored {
  id: string;
  name: string;
  kind: Wallpaper['kind'];
  /** File inside the wallpaper folder, or an external URL for web wallpapers. */
  file: string;
  thumb: string | null;
  source: Wallpaper['source'];
  folder?: { root: number; path: string } | null;
  addedAt: number;
}

export interface WeCandidate {
  path: string;
  workshopId: string;
  title: string;
  type: string;
  supported: boolean;
  imported: boolean;
}

/** Reads JSON that may start with a UTF-8 byte-order mark (common in Wallpaper Engine files). */
function readJson<T>(file: string): T {
  const text = fs.readFileSync(file, 'utf8');
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as T;
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'wallpaper';
}

export class WallpaperLibrary {
  private items = new Map<string, Stored>();
  private weRoots: string[] = [];

  load(): void {
    this.items.clear();
    if (!fs.existsSync(dirs.wallpapers)) return;
    for (const d of fs.readdirSync(dirs.wallpapers, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const meta = path.join(dirs.wallpapers, d.name, 'wallpaper.json');
      try {
        const s = readJson<Stored>(meta);
        this.items.set(s.id, s);
      } catch {
        /* not a wallpaper folder */
      }
    }
  }

  private toWallpaper(s: Stored): Wallpaper {
    const base = `/wallpapers/${encodeURIComponent(s.id)}/`;
    const external = /^https?:\/\//i.test(s.file);
    return {
      id: s.id,
      name: s.name,
      kind: s.kind,
      src: s.kind === 'photos' ? '' : external ? s.file : base + s.file.split('/').map(encodeURIComponent).join('/'),
      thumb: s.thumb ? base + s.thumb : null,
      source: s.source,
      folder: s.folder ?? null,
      addedAt: s.addedAt,
    };
  }

  private builtin(w: Wallpaper): Wallpaper {
    const thumb = path.join(dirs.wallpapers, '_builtin', `${w.src}.jpg`);
    return fs.existsSync(thumb) ? { ...w, thumb: `/wallpapers/_builtin/${w.src}.jpg` } : w;
  }

  /** Preview images for the built-in generative wallpapers (rendered once with sharp). */
  async ensureBuiltinThumbs(): Promise<void> {
    const dir = path.join(dirs.wallpapers, '_builtin');
    fs.mkdirSync(dir, { recursive: true });
    const svgs: Record<string, string> = {
      drift: `<rect width="640" height="360" fill="#07080c"/>
        <radialGradient id="a" cx="25%" cy="30%" r="55%"><stop offset="0" stop-color="#2a6c8c"/><stop offset="1" stop-color="#2a6c8c" stop-opacity="0"/></radialGradient>
        <radialGradient id="b" cx="80%" cy="62%" r="55%"><stop offset="0" stop-color="#6b2a62"/><stop offset="1" stop-color="#6b2a62" stop-opacity="0"/></radialGradient>
        <radialGradient id="c" cx="48%" cy="105%" r="45%"><stop offset="0" stop-color="#b8622f" stop-opacity=".7"/><stop offset="1" stop-color="#b8622f" stop-opacity="0"/></radialGradient>
        <rect width="640" height="360" fill="url(#a)"/><rect width="640" height="360" fill="url(#b)"/><rect width="640" height="360" fill="url(#c)"/>`,
      aurora: `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#020409"/><stop offset="1" stop-color="#0b1a1c"/></linearGradient>
        <rect width="640" height="360" fill="url(#s)"/>
        <radialGradient id="g" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#3ce6a0" stop-opacity=".55"/><stop offset="1" stop-color="#3ce6a0" stop-opacity="0"/></radialGradient>
        <radialGradient id="v" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#5a78ff" stop-opacity=".45"/><stop offset="1" stop-color="#5a78ff" stop-opacity="0"/></radialGradient>
        <ellipse cx="300" cy="90" rx="380" ry="80" fill="url(#g)"/><ellipse cx="360" cy="140" rx="360" ry="70" fill="url(#v)"/>`,
      dusk: `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0a0f26"/><stop offset=".4" stop-color="#2a2350"/><stop offset=".65" stop-color="#7b3f5a"/><stop offset=".85" stop-color="#e0794a"/><stop offset="1" stop-color="#f2b06b"/></linearGradient>
        <rect width="640" height="360" fill="url(#s)"/><circle cx="390" cy="235" r="34" fill="#ffd59a" opacity=".9"/>
        <ellipse cx="160" cy="370" rx="260" ry="90" fill="#120d1c"/><ellipse cx="500" cy="380" rx="240" ry="80" fill="#0d0a16"/>`,
      clock: `<rect width="640" height="360" fill="#06070a"/>
        <radialGradient id="a" cx="30%" cy="30%" r="60%"><stop offset="0" stop-color="#465aa0" stop-opacity=".5"/><stop offset="1" stop-color="#465aa0" stop-opacity="0"/></radialGradient>
        <rect width="640" height="360" fill="url(#a)"/>
        <text x="320" y="205" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="96" font-weight="600" fill="#eceef2" letter-spacing="-4">21:30</text>`,
    };
    for (const [name, body] of Object.entries(svgs)) {
      const out = path.join(dir, `${name}.jpg`);
      if (fs.existsSync(out)) continue;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><defs/>${body}</svg>`;
      await sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toFile(out).catch((e) => log.warn('Built-in thumb failed', { name, error: errMsg(e) }));
    }
  }

  all(): Wallpaper[] {
    return [...BUILTIN_WALLPAPERS.map((w) => this.builtin(w)), ...[...this.items.values()].sort((a, b) => b.addedAt - a.addedAt).map((s) => this.toWallpaper(s))];
  }

  get(id: string): Wallpaper | null {
    const b = BUILTIN_WALLPAPERS.find((w) => w.id === id);
    if (b) return this.builtin(b);
    const s = this.items.get(id);
    return s ? this.toWallpaper(s) : null;
  }

  private save(s: Stored): Wallpaper {
    fs.mkdirSync(path.join(dirs.wallpapers, s.id), { recursive: true });
    writeJsonAtomic(path.join(dirs.wallpapers, s.id, 'wallpaper.json'), s);
    this.items.set(s.id, s);
    return this.toWallpaper(s);
  }

  private uniqueId(prefix: string, name: string): string {
    let id = `${prefix}-${slug(name)}`;
    let n = 2;
    while (this.items.has(id) || fs.existsSync(path.join(dirs.wallpapers, id))) id = `${prefix}-${slug(name)}-${n++}`;
    return id;
  }

  remove(id: string): void {
    if (!this.items.has(id)) throw new Error('Unknown wallpaper');
    fs.rmSync(path.join(dirs.wallpapers, id), { recursive: true, force: true });
    this.items.delete(id);
  }

  rename(id: string, name: string): Wallpaper {
    const s = this.items.get(id);
    if (!s) throw new Error('Unknown wallpaper');
    return this.save({ ...s, name: name.trim().slice(0, 80) || s.name });
  }

  // ───── Thumbnails ─────

  private async thumbFromImage(dir: string, src: string | Buffer): Promise<string> {
    await sharp(src, { failOn: 'none', animated: false }).resize(640, 360, { fit: 'cover' }).jpeg({ quality: 80 }).toFile(path.join(dir, 'thumb.jpg'));
    return 'thumb.jpg';
  }

  private thumbFromVideo(dir: string, video: string): Promise<string | null> {
    const ffmpeg = findTool('ffmpeg.exe');
    if (!ffmpeg) return Promise.resolve(null);
    const out = path.join(dir, 'thumb.jpg');
    return new Promise((resolve) =>
      execFile(ffmpeg, ['-y', '-ss', '2', '-i', video, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', out], { timeout: 30_000, windowsHide: true }, () =>
        resolve(fs.existsSync(out) ? 'thumb.jpg' : null),
      ),
    );
  }

  // ───── Adding ─────

  async addUpload(name: string, filename: string, data: Buffer, mime: string): Promise<Wallpaper> {
    const ext = path.extname(filename).toLowerCase();
    const isVideo = mime.startsWith('video/') || ['.mp4', '.webm', '.mkv', '.mov', '.m4v'].includes(ext);
    const isImage = mime.startsWith('image/') || ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'].includes(ext);
    if (!isVideo && !isImage) throw new Error('Upload a video (mp4/webm) or an image');
    const id = this.uniqueId('up', name || filename);
    const dir = path.join(dirs.wallpapers, id);
    fs.mkdirSync(dir, { recursive: true });
    const file = `media${ext || (isVideo ? '.mp4' : '.jpg')}`;
    fs.writeFileSync(path.join(dir, file), data);
    const thumb = isVideo ? await this.thumbFromVideo(dir, path.join(dir, file)) : await this.thumbFromImage(dir, data);
    log.info('Wallpaper uploaded', { id, kind: isVideo ? 'video' : 'image' });
    return this.save({ id, name: (name || path.parse(filename).name).slice(0, 80), kind: isVideo ? 'video' : 'image', file, thumb, source: 'upload', addedAt: Date.now() });
  }

  addUrl(name: string, url: string): Wallpaper {
    const u = new URL(url.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http(s) URLs');
    const id = this.uniqueId('url', name || u.hostname);
    return this.save({ id, name: (name || u.hostname).slice(0, 80), kind: 'web', file: u.toString(), thumb: null, source: 'url', addedAt: Date.now() });
  }

  addFolder(name: string, root: number, folderPath: string): Wallpaper {
    const id = this.uniqueId('photos', name || folderPath || 'photos');
    return this.save({ id, name: (name || folderPath || 'Photos').slice(0, 80), kind: 'photos', file: '', thumb: null, source: 'folder', folder: { root, path: folderPath }, addedAt: Date.now() });
  }

  // ───── Wallpaper Engine import ─────

  /** Steam libraries that can hold Wallpaper Engine workshop items and local projects. */
  private steamLibraries(): string[] {
    const roots = new Set<string>();
    const candidates = ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam'];
    try {
      const out = execFileSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { encoding: 'utf8', windowsHide: true });
      const m = /SteamPath\s+REG_SZ\s+(.+)/i.exec(out);
      if (m) candidates.unshift(m[1].trim().replace(/\//g, '\\'));
    } catch {
      /* Steam not installed */
    }
    for (const c of candidates) {
      if (!fs.existsSync(c)) continue;
      roots.add(c);
      const vdf = path.join(c, 'steamapps', 'libraryfolders.vdf');
      if (fs.existsSync(vdf)) {
        for (const m of fs.readFileSync(vdf, 'utf8').matchAll(/"path"\s+"([^"]+)"/g)) roots.add(m[1].replace(/\\\\/g, '\\'));
      }
    }
    return [...roots];
  }

  /**
   * Finds Wallpaper Engine items in every Steam library, plus `extraDir` (a copied
   * workshop folder, or Wallpaper Engine installed somewhere unusual).
   */
  scanWallpaperEngine(extraDir = ''): WeCandidate[] {
    const out: WeCandidate[] = [];
    this.weRoots = [];
    const dirsToScan = this.steamLibraries().flatMap((lib) => [
      path.join(lib, 'steamapps', 'workshop', 'content', WE_APP_ID),
      path.join(lib, 'steamapps', 'common', 'wallpaper_engine', 'projects', 'myprojects'),
    ]);
    if (extraDir.trim()) dirsToScan.push(path.resolve(extraDir.trim()));
    for (const dir of dirsToScan) {
      if (!fs.existsSync(dir)) continue;
      this.weRoots.push(dir);
      for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!d.isDirectory()) continue;
        const folder = path.join(dir, d.name);
        try {
          const p = readJson<{ title?: string; type?: string; file?: string }>(path.join(folder, 'project.json'));
          const type = String(p.type ?? '').toLowerCase();
          out.push({
            path: folder,
            workshopId: d.name,
            title: p.title ?? d.name,
            type,
            supported: (type === 'video' || type === 'web') && !!p.file,
            imported: this.items.has(`we-${slug(d.name)}`),
          });
        } catch {
          /* not a wallpaper */
        }
      }
    }
    return out.sort((a, b) => Number(b.supported) - Number(a.supported) || a.title.localeCompare(b.title));
  }

  /** Absolute path of a candidate's preview image, only inside scanned Wallpaper Engine folders. */
  previewFile(folder: string): string | null {
    const resolved = path.resolve(folder);
    if (!this.weRoots.some((r) => resolved.startsWith(path.resolve(r) + path.sep))) return null;
    try {
      const p = readJson<{ preview?: string }>(path.join(resolved, 'project.json'));
      const f = p.preview ? path.join(resolved, p.preview) : null;
      return f && fs.existsSync(f) ? f : null;
    } catch {
      return null;
    }
  }

  async importWallpaperEngine(folders: string[], extraDir = ''): Promise<Wallpaper[]> {
    if (!this.weRoots.length) this.scanWallpaperEngine(extraDir);
    const done: Wallpaper[] = [];
    for (const folder of folders) {
      const resolved = path.resolve(folder);
      if (!this.weRoots.some((r) => resolved.startsWith(path.resolve(r) + path.sep))) throw new Error('Not a Wallpaper Engine folder');
      const p = readJson<{ title?: string; type?: string; file?: string; preview?: string }>(path.join(resolved, 'project.json'));
      const type = String(p.type ?? '').toLowerCase();
      if ((type !== 'video' && type !== 'web') || !p.file) {
        log.info('Skipping unsupported Wallpaper Engine item (scene/application)', { title: p.title, type });
        continue;
      }
      const id = `we-${slug(path.basename(resolved))}`;
      const dir = path.join(dirs.wallpapers, id);
      fs.rmSync(dir, { recursive: true, force: true });
      try {
        if (type === 'video') {
          fs.mkdirSync(dir, { recursive: true });
          fs.copyFileSync(path.join(resolved, p.file), path.join(dir, path.basename(p.file)));
        } else {
          // Web wallpapers need their whole folder (scripts, images).
          fs.cpSync(resolved, dir, { recursive: true });
        }
        let thumb: string | null = null;
        const preview = p.preview ? path.join(resolved, p.preview) : null;
        if (preview && fs.existsSync(preview)) thumb = await this.thumbFromImage(dir, preview).catch(() => null);
        if (!thumb && type === 'video') thumb = await this.thumbFromVideo(dir, path.join(dir, path.basename(p.file)));
        done.push(
          this.save({
            id,
            name: (p.title ?? path.basename(resolved)).slice(0, 80),
            kind: type === 'video' ? 'video' : 'web',
            file: type === 'video' ? path.basename(p.file) : p.file.replace(/\\/g, '/'),
            thumb,
            source: 'wallpaper-engine',
            addedAt: Date.now(),
          }),
        );
        log.info('Imported Wallpaper Engine wallpaper', { id, type });
      } catch (e) {
        log.warn('Wallpaper Engine import failed', { folder: resolved, error: errMsg(e) });
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    return done;
  }
}
