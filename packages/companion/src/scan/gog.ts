// GOG: HKLM\SOFTWARE\WOW6432Node\GOG.com\Games\<id> (name, exe, folder; DLC entries
// name their base game in dependsOn), plus goggame-<id>.info in the install folder,
// whose playTasks list the real game next to Galaxy's primary task, which can be a
// launcher. Cyberpunk 2077: primary = REDprelauncher.exe ("launcher"), hidden "game"
// task = bin\x64\Cyberpunk2077.exe.

import fs from 'node:fs';
import path from 'node:path';
import type { ScannedGame } from '@tvos/shared';
import { chooseExe } from './pick';
import { powershellJson } from './registry';

export interface GogRegistryEntry {
  key: string;
  gameName?: string | null;
  gameID?: string | null;
  exe?: string | null;
  path?: string | null;
  workingDir?: string | null;
  launchParam?: string | null;
  dependsOn?: string | null;
}

interface PlayTask {
  category?: string;
  isPrimary?: boolean;
  isHidden?: boolean;
  path?: string;
  arguments?: string;
  workingDir?: string;
  type?: string;
}

export async function readGogRegistry(): Promise<GogRegistryEntry[]> {
  const script = `$k = 'HKLM:\\SOFTWARE\\WOW6432Node\\GOG.com\\Games'; if (-not (Test-Path $k)) { '[]'; exit }
ConvertTo-Json -Compress -InputObject @(Get-ChildItem $k | ForEach-Object { $p = Get-ItemProperty $_.PSPath; [pscustomobject]@{ key = $_.PSChildName; gameName = $p.gameName; gameID = $p.gameID; exe = $p.exe; path = $p.path; workingDir = $p.workingDir; launchParam = $p.launchParam; dependsOn = $p.dependsOn } })`;
  return (await powershellJson<GogRegistryEntry[]>(script)) ?? [];
}

function readPlayTasks(installDir: string, id: string): PlayTask[] {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(installDir, `goggame-${id}.info`), 'utf8').replace(/^﻿/, '')) as { playTasks?: PlayTask[] };
    return (info.playTasks ?? []).filter((t) => t.path && (!t.type || t.type === 'FileTask'));
  } catch {
    return [];
  }
}

export function scanGog(entries: GogRegistryEntry[]): { games: ScannedGame[]; errors: string[] } {
  const games: ScannedGame[] = [];
  for (const e of entries) {
    const id = String(e.gameID || e.key || '').trim();
    if (!id || (e.dependsOn && String(e.dependsOn).trim())) continue; // DLC
    const installDir = String(e.path ?? '').trim() || (e.exe ? path.dirname(e.exe) : '');
    if (!installDir || !fs.existsSync(installDir)) continue;
    const tasks = readPlayTasks(installDir, id);
    // Real game tasks first (primary before hidden), then the rest, then the registry's exe.
    const rank = (t: PlayTask) => (t.category === 'game' ? 0 : t.category === 'launcher' ? 2 : 1) * 2 + (t.isPrimary ? 0 : 1);
    const ordered = [...tasks].sort((a, b) => rank(a) - rank(b));
    const preferred = [...ordered.map((t) => path.join(installDir, t.path!)), ...(e.exe ? [e.exe] : [])];
    const { exe, candidates } = chooseExe(preferred, installDir);
    const task = ordered.find((t) => exe && path.join(installDir, t.path!).toLowerCase() === exe.toLowerCase());
    const fromRegistry = !task && exe && e.exe && path.normalize(e.exe).toLowerCase() === exe.toLowerCase();
    games.push({
      id: `gog:${id}`,
      store: 'gog',
      storeId: id,
      name: String(e.gameName ?? '').trim() || `GOG game ${id}`,
      installDir,
      exe,
      args: task?.arguments ?? (fromRegistry ? String(e.launchParam ?? '').trim() : ''),
      cwd: task?.workingDir ? path.join(installDir, task.workingDir) : fromRegistry && e.workingDir ? String(e.workingDir) : exe ? path.dirname(exe) : null,
      candidates,
      uri: null,
      defaultMode: 'exe',
      processNames: exe ? [path.basename(exe).toLowerCase()] : [],
    });
  }
  return { games, errors: [] };
}
