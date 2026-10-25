// Steam: libraries from steamapps/libraryfolders.vdf, installed apps from each
// library's appmanifest_*.acf, type and exe from appcache/appinfo.vdf. Steam games
// start through Steam by default (steam://rungameid/…): most need it running for
// DRM, cloud saves and their launch options.

import fs from 'node:fs';
import path from 'node:path';
import type { ScannedGame } from '@tvos/shared';
import { parseVdf, str, sub } from './vdf';
import { readAppInfo, steamAppInfo, type SteamAppInfo } from './appinfo';
import { chooseExe } from './pick';
import { regValue } from './registry';

/** Redistributables, runtimes and Proton: never games. */
const NOT_GAMES = new Set([228980, 1070560, 1391110, 1628350, 1493710, 1826330, 1887720, 2180100, 2348590, 961940, 1054830, 1113280, 1245040, 1420170, 1580130, 2230260, 2805730]);
const NOT_GAME_NAME = /^(proton\b|steam linux runtime|steamworks common redistributables|steamvr\b)/i;

export async function steamRoot(): Promise<string | null> {
  const candidates = [
    await regValue('HKCU\\Software\\Valve\\Steam', 'SteamPath'),
    await regValue('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'),
    'C:\\Program Files (x86)\\Steam',
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(path.join(c, 'steamapps'))) return path.normalize(c);
  }
  return null;
}

export function steamLibraries(root: string): string[] {
  // Windows paths: the registry says "c:/program files (x86)/steam", libraryfolders.vdf
  // "C:\\Program Files (x86)\\Steam" for the same folder.
  const libs = new Map<string, string>();
  const add = (p: string) => {
    const n = path.normalize(p).replace(/[\\/]+$/, '');
    if (!libs.has(n.toLowerCase())) libs.set(n.toLowerCase(), n);
  };
  add(root);
  try {
    const vdf = parseVdf(fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8'));
    const folders = sub(vdf, 'libraryfolders') ?? vdf;
    for (const [key, v] of Object.entries(folders)) {
      if (!/^\d+$/.test(key)) continue;
      // New format: { "path": "D:\\SteamLibrary", … }; old: "1" "D:\\SteamLibrary".
      const p = typeof v === 'string' ? v : str(v, 'path');
      if (p) add(p);
    }
  } catch {
    /* no extra libraries */
  }
  return [...libs.values()];
}

export function scanSteam(root: string): { games: ScannedGame[]; errors: string[] } {
  const errors: string[] = [];
  const found: { appid: number; name: string; installDir: string }[] = [];
  for (const lib of steamLibraries(root)) {
    const apps = path.join(lib, 'steamapps');
    let files: string[];
    try {
      files = fs.readdirSync(apps).filter((f) => /^appmanifest_\d+\.acf$/i.test(f));
    } catch {
      errors.push(`Steam library not readable: ${lib}`);
      continue;
    }
    for (const f of files) {
      try {
        const st = sub(parseVdf(fs.readFileSync(path.join(apps, f), 'utf8')), 'appstate');
        const appid = Number(str(st, 'appid'));
        const name = str(st, 'name') ?? '';
        const dir = str(st, 'installdir');
        // StateFlags bit 4: fully installed (not queued, not half downloaded).
        if (!appid || !dir || (Number(str(st, 'stateflags') ?? 4) & 4) === 0) continue;
        if (NOT_GAMES.has(appid) || NOT_GAME_NAME.test(name)) continue;
        found.push({ appid, name, installDir: path.join(apps, 'common', dir) });
      } catch (e) {
        errors.push(`${f}: ${(e as Error).message}`);
      }
    }
  }

  let info = new Map<number, SteamAppInfo>();
  try {
    const raw = readAppInfo(fs.readFileSync(path.join(root, 'appcache', 'appinfo.vdf')), new Set(found.map((g) => g.appid)));
    info = new Map([...raw].map(([id, kv]) => [id, steamAppInfo(kv)]));
  } catch (e) {
    errors.push(`appinfo.vdf: ${(e as Error).message}`);
  }

  const games: ScannedGame[] = [];
  for (const g of found) {
    const ai = info.get(g.appid);
    // Known type: games only (Wallpaper Engine is an "application", SDKs are "tool").
    if (ai?.type && ai.type !== 'game') continue;
    const launches = ai?.launch ?? [];
    const { exe, candidates } = chooseExe(
      launches.map((l) => path.join(g.installDir, l.executable)),
      g.installDir,
    );
    const entry = launches.find((l) => exe && path.join(g.installDir, l.executable).toLowerCase() === exe.toLowerCase());
    games.push({
      id: `steam:${g.appid}`,
      store: 'steam',
      storeId: String(g.appid),
      name: g.name || ai?.name || `Steam app ${g.appid}`,
      installDir: g.installDir,
      exe,
      args: entry?.arguments ?? '',
      cwd: entry?.workingdir ? path.join(g.installDir, entry.workingdir) : exe ? path.dirname(exe) : null,
      candidates,
      uri: `steam://rungameid/${g.appid}`,
      defaultMode: 'uri',
      processNames: exe ? [path.basename(exe).toLowerCase()] : [],
    });
  }
  return { games, errors };
}
