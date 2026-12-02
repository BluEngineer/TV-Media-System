// Which TV OS this is: a release package carries version.json at its root (written by
// scripts/release/package.ts); a development copy has none and is "dev".

import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './paths';

export interface VersionInfo {
  /** Release number (GitHub release v<N>); null in a development copy. */
  version: number | null;
  /** What people see: "24", or "dev". */
  label: string;
  commit: string | null;
  date: string | null;
  /** Installed from a release package (updates are on). */
  packaged: boolean;
}

const DEV: VersionInfo = { version: null, label: 'dev', commit: null, date: null, packaged: false };

export function readVersion(root: string): VersionInfo {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8')) as Partial<VersionInfo>;
    if (typeof raw.version !== 'number' || !Number.isInteger(raw.version)) return { ...DEV };
    return {
      version: raw.version,
      label: String(raw.version),
      commit: typeof raw.commit === 'string' ? raw.commit : null,
      date: typeof raw.date === 'string' ? raw.date : null,
      packaged: raw.packaged === true,
    };
  } catch {
    return { ...DEV };
  }
}

export const VERSION_INFO: VersionInfo = readVersion(REPO_ROOT);

/**
 * Where an installed TV OS lives (C:\TVOS): a package runs from <root>\versions\<N>, so two
 * folders up from the real folder. TV OS is started through the <root>\current link, so the
 * link is resolved first (two folders up from "current" would be C:\). Null in a development copy.
 */
export function installRootFor(versionDir: string, packaged: boolean): string | null {
  if (!packaged) return null;
  let real = versionDir;
  try {
    real = fs.realpathSync(versionDir);
  } catch {
    /* keep the path as given */
  }
  return path.resolve(real, '..', '..');
}

/** Lives here, not in paths.ts, to keep imports one-way. */
export const INSTALL_ROOT: string | null = installRootFor(REPO_ROOT, VERSION_INFO.packaged);
