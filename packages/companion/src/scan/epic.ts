// Epic Games: one JSON manifest per install in
// %ProgramData%\Epic\EpicGamesLauncher\Data\Manifests\*.item (LaunchExecutable is
// relative to InstallLocation). DLC manifests name their base game in MainGameAppName.
// Games that need the Epic launcher for sign-in can be switched to the store link.

import fs from 'node:fs';
import path from 'node:path';
import type { ScannedGame } from '@tvos/shared';
import { chooseExe } from './pick';

interface EpicManifest {
  DisplayName?: string;
  InstallLocation?: string;
  LaunchExecutable?: string;
  LaunchCommand?: string;
  AppName?: string;
  CatalogNamespace?: string;
  CatalogItemId?: string;
  MainGameAppName?: string;
  bIsIncompleteInstall?: boolean;
  AppCategories?: string[];
}

export function epicManifestDir(): string {
  return path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
}

export function scanEpic(dir: string): { games: ScannedGame[]; errors: string[] } {
  const games: ScannedGame[] = [];
  const errors: string[] = [];
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.item'));
  } catch {
    return { games, errors };
  }
  for (const f of files) {
    let m: EpicManifest;
    try {
      m = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, ''));
    } catch (e) {
      errors.push(`${f}: ${(e as Error).message}`);
      continue;
    }
    const app = m.AppName ?? '';
    if (!app || !m.InstallLocation || m.bIsIncompleteInstall) continue;
    if (m.MainGameAppName && m.MainGameAppName !== app) continue; // DLC
    if (m.AppCategories?.length && !m.AppCategories.some((c) => c.toLowerCase() === 'games')) continue; // Unreal Engine & co.
    if (!fs.existsSync(m.InstallLocation)) continue;
    const declared = m.LaunchExecutable ? path.join(m.InstallLocation, m.LaunchExecutable) : '';
    const { exe, candidates } = chooseExe([declared], m.InstallLocation);
    const own = !!exe && !!declared && path.normalize(declared).toLowerCase() === exe.toLowerCase();
    const ids = [m.CatalogNamespace, m.CatalogItemId, app].filter(Boolean).join(':');
    games.push({
      id: `epic:${app}`,
      store: 'epic',
      storeId: app,
      name: m.DisplayName?.trim() || app,
      installDir: m.InstallLocation,
      exe,
      args: own ? (m.LaunchCommand ?? '').trim() : '',
      cwd: exe ? path.dirname(exe) : null,
      candidates,
      uri: `com.epicgames.launcher://apps/${encodeURIComponent(ids)}?action=launch&silent=true`,
      defaultMode: 'exe',
      processNames: exe ? [path.basename(exe).toLowerCase()] : [],
    });
  }
  return { games, errors };
}
