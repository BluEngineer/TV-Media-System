// Finds external tools (mpv, ffmpeg, yt-dlp, scrcpy). Looks at the configured
// path, PATH (including the registry PATH, since winget updates it after our
// process may have started), WinGet links/packages and common install folders.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

let registryPath: string[] | null = null;

function regPath(): string[] {
  if (registryPath) return registryPath;
  const out: string[] = [];
  if (process.platform === 'win32') {
    for (const key of ['HKCU\\Environment', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment']) {
      try {
        const txt = execFileSync('reg', ['query', key, '/v', 'Path'], { encoding: 'utf8', windowsHide: true });
        const m = /Path\s+REG_(?:EXPAND_)?SZ\s+(.*)/i.exec(txt);
        if (m) out.push(...m[1].split(';'));
      } catch {
        /* key may not exist */
      }
    }
  }
  registryPath = out.map(expandEnv).filter(Boolean);
  return registryPath;
}

export function expandEnv(p: string): string {
  return p.replace(/%([^%]+)%/g, (_m, name: string) => {
    const hit = Object.keys(process.env).find((k) => k.toLowerCase() === name.toLowerCase());
    return hit ? (process.env[hit] ?? '') : `%${name}%`;
  });
}

function wingetPackages(exe: string): string[] {
  const root = path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Packages');
  if (!fs.existsSync(root)) return [];
  const hits: string[] = [];
  for (const pkg of fs.readdirSync(root)) {
    const dir = path.join(root, pkg);
    const direct = path.join(dir, exe);
    if (fs.existsSync(direct)) hits.push(direct);
    try {
      for (const sub of fs.readdirSync(dir)) {
        const nested = path.join(dir, sub, 'bin', exe);
        if (fs.existsSync(nested)) hits.push(nested);
        const nested2 = path.join(dir, sub, exe);
        if (fs.existsSync(nested2)) hits.push(nested2);
      }
    } catch {
      /* not a directory */
    }
  }
  return hits;
}

const COMMON: Record<string, string[]> = {
  'mpv.exe': ['C:\\Program Files\\MPV Player\\mpv.exe', 'C:\\Program Files\\mpv\\mpv.exe', '%LOCALAPPDATA%\\Programs\\mpv\\mpv.exe', 'C:\\Tools\\mpv\\mpv.exe'],
  'scrcpy.exe': ['C:\\Tools\\scrcpy\\scrcpy.exe', '%LOCALAPPDATA%\\Programs\\scrcpy\\scrcpy.exe'],
};

export function findTool(exe: string, configured?: string): string | null {
  if (configured) {
    const p = expandEnv(configured);
    if (fs.existsSync(p)) return p;
  }
  const pathDirs = [...(process.env.Path ?? process.env.PATH ?? '').split(path.delimiter), ...regPath()];
  pathDirs.push(path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Links'));
  for (const d of pathDirs) {
    if (!d) continue;
    const p = path.join(d, exe);
    if (fs.existsSync(p)) return p;
  }
  for (const c of COMMON[exe] ?? []) {
    const p = expandEnv(c);
    if (fs.existsSync(p)) return p;
  }
  return wingetPackages(exe)[0] ?? null;
}

/** Resolves an app command: absolute/env path, bare exe on PATH, or shell: URI. */
export function resolveCommand(command: string): string | null {
  if (command.startsWith('shell:')) return command;
  const expanded = expandEnv(command);
  if (path.isAbsolute(expanded)) return fs.existsSync(expanded) ? expanded : null;
  return findTool(expanded);
}
