// Folder browser for "Add a game by hand" in Advanced Settings: drives, folders and
// executables on the laptop.

import fs from 'node:fs';
import path from 'node:path';
import type { BrowseEntry } from '@tvos/shared';

const HIDDEN = /^(\$recycle\.bin|system volume information|\$windows\.~\w+|config\.msi|recovery|pagefile\.sys|hiberfil\.sys|swapfile\.sys)$/i;

export function listDir(dir: string): BrowseEntry[] {
  if (!dir.trim()) {
    const drives: BrowseEntry[] = [];
    for (let c = 67; c <= 90; c++) {
      const root = `${String.fromCharCode(c)}:\\`;
      if (fs.existsSync(root)) drives.push({ name: root, path: root, kind: 'drive' });
    }
    return drives;
  }
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const out: BrowseEntry[] = [];
  for (const e of entries) {
    if (HIDDEN.test(e.name) || e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push({ name: e.name, path: full, kind: 'dir' });
    else if (e.isFile() && /\.exe$/i.test(e.name)) {
      let size: number | undefined;
      try {
        size = fs.statSync(full).size;
      } catch {
        /* no size */
      }
      out.push({ name: e.name, path: full, kind: 'exe', size });
    }
    if (out.length >= 800) break;
  }
  return out.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1));
}
