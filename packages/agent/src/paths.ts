import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEV = process.env.TVOS_DEV === '1';

/** Repository root (works from src/ under tsx and from dist/ when bundled: both are 3 levels deep). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const DATA_DIR = process.env.TVOS_DATA_DIR
  ? path.resolve(process.env.TVOS_DATA_DIR)
  : DEV
    ? path.join(REPO_ROOT, '.data')
    : path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'TVOS');

export const dirs = {
  data: DATA_DIR,
  logs: path.join(DATA_DIR, 'logs'),
  backups: path.join(DATA_DIR, 'backups'),
  art: path.join(DATA_DIR, 'art-cache'),
  thumbs: path.join(DATA_DIR, 'thumb-cache'),
  drops: path.join(DATA_DIR, 'drops'),
  fakeNas: path.join(DATA_DIR, 'fake-nas'),
  wallpapers: path.join(DATA_DIR, 'wallpapers'),
  musicVideos: path.join(DATA_DIR, 'music-videos'),
  mpvWatchLater: path.join(DATA_DIR, 'mpv-watch-later'),
  /** Update bookkeeping shared with the applier and the watchdog service (pending.json, history.jsonl). */
  update: path.join(DATA_DIR, 'update'),
  web: {
    tv: path.join(REPO_ROOT, 'packages', 'shell', 'dist', 'tv'),
    phone: path.join(REPO_ROOT, 'packages', 'phone', 'dist'),
    admin: path.join(REPO_ROOT, 'packages', 'admin', 'dist'),
    /** The gaming PC's companion and its installer, served at /companion/. */
    companion: path.join(REPO_ROOT, 'packages', 'companion', 'dist'),
  },
  helperSrc: path.join(REPO_ROOT, 'packages', 'agent', 'helper', 'TvosHelper.cs'),
  helperExe: path.join(REPO_ROOT, 'packages', 'agent', 'bin', 'tvos-helper.exe'),
};

export function ensureDirs(): void {
  for (const d of [dirs.data, dirs.logs, dirs.backups, dirs.art, dirs.thumbs, dirs.drops, dirs.mpvWatchLater, dirs.wallpapers, dirs.update]) {
    fs.mkdirSync(d, { recursive: true });
  }
}

/** Shell token file: the Electron shell reads it to authenticate as the TV. */
export const SHELL_TOKEN_FILE = path.join(DATA_DIR, 'shell.token');
