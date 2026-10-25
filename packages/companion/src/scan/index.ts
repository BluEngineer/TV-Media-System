// Scans every store on this PC. Overrides (for tests and a dry run on another PC):
// steamRoot, epicDir, gogEntries, battleNet; a store set to false is skipped.

import type { ScannedGame } from '@tvos/shared';
import { scanSteam, steamRoot } from './steam';
import { readGogRegistry, scanGog, type GogRegistryEntry } from './gog';
import { epicManifestDir, scanEpic } from './epic';
import { productDbPath, readUninstallEntries, scanBattleNet, type UninstallEntry } from './battlenet';
import fs from 'node:fs';

export interface ScanOptions {
  steamRoot?: string | false;
  epicDir?: string | false;
  gogEntries?: GogRegistryEntry[] | false;
  /** Battle.net's uninstall entries and product.db (path), instead of this PC's. */
  battleNet?: { entries: UninstallEntry[]; productDb?: string; launcher?: string | null } | false;
}

export interface ScanResult {
  games: ScannedGame[];
  errors: string[];
  scannedAt: number;
}

export async function scanAll(opts: ScanOptions = {}): Promise<ScanResult> {
  const games: ScannedGame[] = [];
  const errors: string[] = [];
  const add = (r: { games: ScannedGame[]; errors: string[] }, store: string) => {
    games.push(...r.games);
    errors.push(...r.errors.map((e) => `${store}: ${e}`));
  };
  const tasks: Promise<void>[] = [];
  if (opts.steamRoot !== false) {
    tasks.push(
      (async () => {
        const root = opts.steamRoot ?? (await steamRoot());
        if (root) add(scanSteam(root), 'Steam');
      })(),
    );
  }
  const gog = opts.gogEntries;
  if (gog !== false) {
    tasks.push((async () => add(scanGog(gog ?? (await readGogRegistry())), 'GOG'))());
  }
  if (opts.epicDir !== false) add(scanEpic(opts.epicDir ?? epicManifestDir()), 'Epic');
  const bnet = opts.battleNet;
  if (bnet !== false) {
    tasks.push(
      (async () => {
        const entries = bnet?.entries ?? (await readUninstallEntries());
        const dbFile = bnet?.productDb ?? productDbPath();
        const productDb = fs.existsSync(dbFile) ? fs.readFileSync(dbFile) : null;
        if (entries.length || productDb) add(scanBattleNet(entries, { productDb, launcher: bnet?.launcher }), 'Battle.net');
      })(),
    );
  }
  await Promise.all(tasks.map((t) => t.catch((e: Error) => void errors.push(e.message))));
  // One entry per game, however a store lists it twice.
  const unique = [...new Map(games.map((g) => [g.id, g])).values()];
  unique.sort((a, b) => a.name.localeCompare(b.name));
  return { games: unique, errors, scannedAt: Date.now() };
}
