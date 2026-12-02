// Rotating config backups (§7): a daily snapshot plus one on every Save in
// Advanced Settings; export/import of the whole config as one JSON bundle.

import fs from 'node:fs';
import path from 'node:path';
import { dirs } from '../paths';
import { createLog } from '../log';
import type { JsonStore } from './store';
import { writeJsonAtomic } from './store';

const log = createLog('backups');
const KEEP = 14;
const KEEP_MANUAL = 30;

export interface BackupInfo {
  id: string;
  at: number;
  label: string;
  files: string[];
}

export interface ExportBundle {
  kind: 'tvos-config';
  version: 1;
  exportedAt: number;
  files: Record<string, unknown>;
}

export class Backups {
  constructor(private stores: JsonStore<unknown>[]) {}

  list(): BackupInfo[] {
    if (!fs.existsSync(dirs.backups)) return [];
    return fs
      .readdirSync(dirs.backups, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const metaFile = path.join(dirs.backups, d.name, 'backup.json');
        let meta = { at: 0, label: 'unknown' };
        try {
          meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        } catch {
          /* old or partial backup */
        }
        const files = fs.readdirSync(path.join(dirs.backups, d.name)).filter((f) => f !== 'backup.json');
        return { id: d.name, at: meta.at, label: meta.label, files };
      })
      .sort((a, b) => b.at - a.at);
  }

  create(label: 'daily' | 'save' | 'manual' | 'pre-restore' | 'pre-import' | 'pre-update'): BackupInfo {
    const at = Date.now();
    const stamp = new Date(at).toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const id = `${stamp}_${label}`;
    const dir = path.join(dirs.backups, id);
    fs.mkdirSync(dir, { recursive: true });
    for (const s of this.stores) {
      if (fs.existsSync(s.file)) fs.copyFileSync(s.file, path.join(dir, s.name));
    }
    writeJsonAtomic(path.join(dir, 'backup.json'), { at, label });
    this.prune();
    log.info('Backup created', { id });
    return { id, at, label, files: this.stores.map((s) => s.name) };
  }

  /** Makes the daily backup if the newest daily one is older than 20 hours. */
  ensureDaily(): void {
    const newest = this.list().find((b) => b.label === 'daily');
    if (!newest || Date.now() - newest.at > 20 * 3600_000) this.create('daily');
  }

  private prune(): void {
    const all = this.list();
    const daily = all.filter((b) => b.label === 'daily');
    const other = all.filter((b) => b.label !== 'daily');
    for (const b of [...daily.slice(KEEP), ...other.slice(KEEP_MANUAL)]) {
      fs.rmSync(path.join(dirs.backups, b.id), { recursive: true, force: true });
    }
  }

  restore(id: string): void {
    const dir = path.join(dirs.backups, path.basename(id));
    if (!fs.existsSync(dir)) throw new Error('Backup not found');
    this.create('pre-restore');
    for (const s of this.stores) {
      const src = path.join(dir, s.name);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, s.file);
        s.reload();
      }
    }
    log.info('Backup restored', { id });
  }

  exportBundle(): ExportBundle {
    const files: Record<string, unknown> = {};
    for (const s of this.stores) files[s.name] = s.get();
    return { kind: 'tvos-config', version: 1, exportedAt: Date.now(), files };
  }

  importBundle(bundle: ExportBundle): string[] {
    if (bundle?.kind !== 'tvos-config' || typeof bundle.files !== 'object') throw new Error('Not a TV OS config export');
    this.create('pre-import');
    const done: string[] = [];
    for (const s of this.stores) {
      if (s.name in bundle.files) {
        writeJsonAtomic(s.file, bundle.files[s.name]);
        s.reload();
        done.push(s.name);
      }
    }
    log.info('Config imported', { files: done });
    return done;
  }
}
