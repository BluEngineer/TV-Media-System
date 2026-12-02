// The installed layout: <root>\versions\<N> (one folder per version), <root>\current (a
// junction to the running one), and the update bookkeeping in <data>\update.

import fs from 'node:fs';
import path from 'node:path';
import type { PendingUpdate, UpdateResult } from '@tvos/shared';

export function versionDir(root: string, v: number): string {
  return path.join(root, 'versions', String(v));
}

/** The version the `current` link points at, or null (no link yet). */
export function currentVersion(root: string): number | null {
  try {
    const name = path.basename(fs.readlinkSync(path.join(root, 'current')).replace(/[\\/]+$/, ''));
    return /^\d+$/.test(name) ? Number(name) : null;
  } catch {
    return null;
  }
}

/** Points `current` at versions\<v>. Only ever removes the link itself, never a real folder. */
export function switchCurrent(root: string, v: number): void {
  const target = versionDir(root, v);
  if (!fs.existsSync(target)) throw new Error(`Version ${v} is not on this PC`);
  const link = path.join(root, 'current');
  let st: fs.Stats | null = null;
  try {
    st = fs.lstatSync(link);
  } catch {
    /* no link yet */
  }
  if (st) {
    if (!st.isSymbolicLink()) throw new Error(`${link} is a real folder, not a link; refusing to touch it`);
    fs.rmdirSync(link); // removes the junction only
  }
  fs.symlinkSync(target, link, 'junction');
}

/** Deletes version folders other than `keep` (and never the one `current` points at). */
export function removeOtherVersions(root: string, keep: number[]): void {
  const dir = path.join(root, 'versions');
  const running = currentVersion(root);
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    const v = Number(name);
    if (keep.includes(v) || v === running) continue;
    fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  }
}

const pendingPath = (dataDir: string) => path.join(dataDir, 'update', 'pending.json');

export function readPending(dataDir: string): PendingUpdate | null {
  try {
    return JSON.parse(fs.readFileSync(pendingPath(dataDir), 'utf8')) as PendingUpdate;
  } catch {
    return null;
  }
}

export function clearPending(dataDir: string): void {
  fs.rmSync(pendingPath(dataDir), { force: true });
}

/** One JSON line per attempt; the agent shows them in Advanced Settings → Updates. */
export function appendHistory(dataDir: string, r: UpdateResult): void {
  fs.mkdirSync(path.join(dataDir, 'update'), { recursive: true });
  fs.appendFileSync(path.join(dataDir, 'update', 'history.jsonl'), JSON.stringify(r) + '\n');
}
