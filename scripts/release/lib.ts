// Helpers for the release packager (scripts/release/package.ts).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseCommitMessage, type UpdateCommit } from '@tvos/shared';

interface PkgJson {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

/**
 * The installed folders (relative to `nodeModules`) that `names` need at runtime: each one,
 * its dependencies, and the optional dependencies that are installed (the Windows builds).
 * A dependency is looked up the way Node does: the package's own node_modules first.
 */
export function collectModules(names: string[], nodeModules: string): string[] {
  const found = new Set<string>();
  const visit = (name: string, fromDir: string | null, optional: boolean): void => {
    const candidates: string[] = [];
    // Node's lookup: <dir>/node_modules/<name>, walking up to the top node_modules.
    for (let dir = fromDir; dir && dir.startsWith(nodeModules); dir = path.dirname(dir)) {
      candidates.push(path.join(dir, 'node_modules', name));
    }
    candidates.push(path.join(nodeModules, name));
    const hit = candidates.find((c) => fs.existsSync(path.join(c, 'package.json')));
    if (!hit) {
      if (optional) return;
      throw new Error(`Module ${name} is not installed (needed at runtime)`);
    }
    const rel = path.relative(nodeModules, hit).split(path.sep).join('/');
    if (found.has(rel)) return;
    found.add(rel);
    const pj = JSON.parse(fs.readFileSync(path.join(hit, 'package.json'), 'utf8')) as PkgJson;
    for (const d of Object.keys(pj.dependencies ?? {})) visit(d, hit, false);
    for (const d of Object.keys(pj.optionalDependencies ?? {})) visit(d, hit, true);
  };
  for (const n of names) visit(n, null, false);
  return [...found].sort();
}

/** Older koffi versions carry every platform's build in build/koffi/<platform>: keep Windows x64. */
export function pruneKoffi(dir: string): void {
  const builds = path.join(dir, 'build', 'koffi');
  if (!fs.existsSync(builds)) return;
  for (const p of fs.readdirSync(builds)) {
    if (p !== 'win32_x64') fs.rmSync(path.join(builds, p), { recursive: true, force: true });
  }
}

function git(args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

/** The newest v<N> release tag reachable from HEAD, or null for the first release. */
export function previousTag(): string | null {
  try {
    return git(['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', 'HEAD']) || null;
  } catch {
    return null;
  }
}

/** Commits after `ref` (newest first); without a ref only HEAD. */
export function commitsSince(ref: string | null): UpdateCommit[] {
  const range = ref ? [`${ref}..HEAD`] : ['-1', 'HEAD'];
  const out = git(['log', '--no-merges', '--format=%H%x1f%aI%x1f%B%x1e', ...range]);
  return out
    .split('\x1e')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [sha, date, msg] = r.split('\x1f');
      return { sha, date, ...parseCommitMessage(msg) };
    });
}
