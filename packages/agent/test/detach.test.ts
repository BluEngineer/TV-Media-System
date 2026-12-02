import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const win = process.platform === 'win32';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A child that writes `marker` after 2.5 s, if it is still alive then. */
function childScript(dir: string): string {
  const f = path.join(dir, 'child.mjs');
  fs.writeFileSync(f, "import fs from 'node:fs'; setTimeout(() => fs.writeFileSync(process.argv[2], 'alive'), 2500);");
  return f;
}

/** Starts a "parent" node process that launches the child (one way or the other), then is killed with its tree, like the supervisor kills the agent. */
async function killParentTree(mode: 'outside' | 'detached'): Promise<boolean> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-detach-'));
  const marker = path.join(dir, 'alive.txt');
  const detach = pathToFileURL(path.resolve('packages/agent/src/win/detach.ts')).href;
  const parent = path.join(dir, 'parent.mjs');
  fs.writeFileSync(
    parent,
    mode === 'outside'
      ? `const { spawnOutsideTree } = await import(${JSON.stringify(detach)}); spawnOutsideTree(process.execPath, [${JSON.stringify(childScript(dir))}, ${JSON.stringify(marker)}]); console.log('started'); setInterval(() => {}, 1000);`
      : `import { spawn } from 'node:child_process'; spawn(process.execPath, [${JSON.stringify(childScript(dir))}, ${JSON.stringify(marker)}], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); console.log('started'); setInterval(() => {}, 1000);`,
  );
  const p = spawn(process.execPath, ['--import', 'tsx', parent], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => (err += d));
  await new Promise<void>((resolve, reject) => {
    p.stdout.on('data', (d) => String(d).includes('started') && resolve());
    p.on('exit', (code) => reject(new Error(`parent exited (${code}) before starting the child: ${err.split('\n')[0]}`)));
    setTimeout(() => reject(new Error('parent did not start the child within 15 s')), 15_000).unref();
  });
  await sleep(500);
  spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  // The child writes 2.5 s after it starts; slow build machines get plenty of extra time.
  for (let i = 0; i < 16 && !fs.existsSync(marker); i++) await sleep(500);
  return fs.existsSync(marker);
}

test('why: a plain detached child dies when its parent is killed with /T', { skip: !win }, async () => {
  assert.equal(await killParentTree('detached'), false);
});

test('a process started outside the tree survives the supervisor killing the agent', { skip: !win }, async () => {
  assert.equal(await killParentTree('outside'), true);
});
