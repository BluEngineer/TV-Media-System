// `agent.js --self-test`: proves a (new) version can start before it is offered or switched
// to. It loads the native modules and checks that every built part is there, without
// opening ports or touching settings. Used by the release packager and by the updater.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Built files every copy needs (relative to the version's root folder). */
export const REQUIRED_FILES = [
  'packages/shell/dist/tv/index.html',
  'packages/shell/dist/main.cjs',
  'packages/phone/dist/index.html',
  'packages/admin/dist/index.html',
  'packages/companion/dist/tvos-companion.mjs',
  'packages/watchdog/dist/supervisor.js',
  'packages/watchdog/dist/apply-update.js',
];

/** Only a release package carries these ready-made. */
export const PACKAGED_FILES = ['packages/agent/bin/tvos-helper.exe', 'packages/watchdog/bin/TvosWatchdog.exe', 'node_modules/electron/dist/electron.exe'];

export async function runSelfTest(root: string, opts: { packaged: boolean }): Promise<string[]> {
  const problems: string[] = [];
  for (const mod of ['koffi', 'sharp']) {
    try {
      await import(mod);
    } catch (e) {
      problems.push(`${mod} does not load: ${(e as Error).message.split('\n')[0]}`);
    }
  }
  const files = opts.packaged ? [...REQUIRED_FILES, ...PACKAGED_FILES] : REQUIRED_FILES;
  for (const f of files) {
    if (!fs.existsSync(path.join(root, f))) problems.push(`${f} missing`);
  }
  const electron = path.join(root, 'node_modules/electron/dist/electron.exe');
  if (opts.packaged && fs.existsSync(electron)) {
    const r = spawnSync(electron, ['--version'], { timeout: 30_000, windowsHide: true, encoding: 'utf8' });
    if (r.status !== 0) problems.push(`electron.exe --version failed (exit ${r.status ?? r.error?.message})`);
  }
  return problems;
}
