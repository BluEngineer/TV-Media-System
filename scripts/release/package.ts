// Builds the release package a TV installs from: one folder and a zip of it, with the code
// (built), its own Node, Electron, the native modules, the installer and the scripts.
//
//   npm run build
//   npm run package -- --version <N> [--smoke]
//
// Output in release/: TVOS-<N>.zip, TVOS-<N>.zip.sha256, release.json, notes.md.
// It self-tests the package with the package's own Node and stops on any problem. --smoke
// (used on GitHub) also starts the packaged agent once and checks that its pages answer;
// not done by default, because on a TV PC that would start a second TV OS.

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectModules, commitsSince, previousTag, pruneKoffi } from './lib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const version = Number(arg('--version') ?? '0');
if (!Number.isInteger(version) || version < 0) throw new Error('--version must be a whole number');
const smoke = process.argv.includes('--smoke');

const name = `TVOS-${version}`;
const out = path.join(ROOT, 'release');
// Assembled outside the project: inside it, Node would quietly borrow anything missing from
// the project's own node_modules, and the self-test would pass where a TV would fail.
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-release-'));
const stage = path.join(work, name);
const zip = path.join(out, `${name}.zip`);
const TAR = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');

const say = (s: string) => console.log(`[package] ${s}`);

function copy(rel: string, to = rel): void {
  const src = path.join(ROOT, rel);
  if (!fs.existsSync(src)) throw new Error(`${rel} is missing; run "npm run build" first`);
  fs.cpSync(src, path.join(stage, to), { recursive: true, dereference: true });
}

// ── Assemble ────────────────────────────────────────────────────────────────
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
say(`assembling ${name}`);

for (const rel of [
  'packages/agent/dist',
  'packages/agent/bin/tvos-helper.exe',
  'packages/shell/dist',
  'packages/shell/package.json',
  'packages/shell/icon.ico',
  'packages/phone/dist',
  'packages/admin/dist',
  'packages/companion/dist',
  'packages/watchdog/dist',
  'packages/watchdog/bin/TvosWatchdog.exe',
  'Install TV OS.cmd',
  'Start TV.cmd',
  'Stop TV.cmd',
]) copy(rel);
for (const f of ['tv.mjs', 'install.ps1', 'ensure-deps.ps1', 'uninstall.ps1', 'deps.json', 'setup-mdc-nic.ps1', 'make-shortcuts.ps1', 'pre-github-commits.txt', 'export-transport.ps1', 'import-transport.ps1']) {
  copy(`scripts/${f}`);
}
if (fs.existsSync(path.join(ROOT, 'docs/INSTALL.md'))) copy('docs/INSTALL.md', 'INSTALL.md');

// Its own Node: the TV needs no Node install, and every TV runs the same one.
fs.mkdirSync(path.join(stage, 'node'), { recursive: true });
fs.copyFileSync(process.execPath, path.join(stage, 'node', 'node.exe'));

// Native modules (everything else is bundled by esbuild), and Electron itself. Electron's own
// dependencies only download Electron at install time, so they stay behind.
const nm = path.join(ROOT, 'node_modules');
for (const rel of [...collectModules(['koffi', 'sharp'], nm), 'electron']) {
  fs.cpSync(path.join(nm, rel), path.join(stage, 'node_modules', rel), { recursive: true, dereference: true });
}
pruneKoffi(path.join(stage, 'node_modules', 'koffi'));
if (!fs.existsSync(path.join(stage, 'node_modules/electron/dist/electron.exe'))) throw new Error('Electron is not downloaded (node node_modules/electron/install.js)');

const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
const date = new Date().toISOString();
fs.writeFileSync(path.join(stage, 'version.json'), JSON.stringify({ version, commit, date, packaged: true }, null, 2));

// ── Prove it starts ─────────────────────────────────────────────────────────
const node = path.join(stage, 'node', 'node.exe');
const agent = path.join(stage, 'packages', 'agent', 'dist', 'agent.js');
const tmpData = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-pkg-'));
const st = spawnSync(node, [agent, '--self-test'], { cwd: stage, encoding: 'utf8', env: { ...process.env, TVOS_DATA_DIR: tmpData(), TVOS_LOG_LEVEL: 'error' } });
process.stdout.write(st.stdout ?? '');
if (st.status !== 0) {
  console.error(st.stderr);
  throw new Error('The package failed its self-test');
}

async function smokeStart(): Promise<void> {
  const port = 8499;
  say(`smoke test: starting the packaged agent on port ${port}`);
  const p = spawn(node, [agent], { cwd: stage, env: { ...process.env, TVOS_DATA_DIR: tmpData(), TVOS_PORT: String(port), TVOS_LOG_LEVEL: 'warn' }, stdio: 'inherit' });
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      up = await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false);
    }
    if (!up) throw new Error('The packaged agent did not answer within 60 s');
    for (const page of ['/', '/tv/', '/admin/', '/companion/install.ps1']) {
      const r = await fetch(`http://127.0.0.1:${port}${page}`);
      if (!r.ok) throw new Error(`${page} answered ${r.status}`);
    }
    say('smoke test ok: health, phone, TV, settings and companion pages answer');
  } finally {
    p.kill();
  }
}
if (smoke) await smokeStart();

// ── Zip, checksum, release notes ────────────────────────────────────────────
say('zipping');
fs.mkdirSync(out, { recursive: true });
const z = spawnSync(TAR, ['-a', '-c', '-f', zip, '-C', work, name], { encoding: 'utf8' });
if (z.status !== 0) throw new Error(`zip failed: ${z.stderr}`);
fs.rmSync(work, { recursive: true, force: true });
const sha256 = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
const size = fs.statSync(zip).size;
fs.writeFileSync(`${zip}.sha256`, `${sha256}  ${name}.zip\n`);

const commits = commitsSince(previousTag());
fs.writeFileSync(path.join(out, 'release.json'), JSON.stringify({ version, commit, date, zip: `${name}.zip`, size, sha256, commits }, null, 2));
const notes = commits.map((c) => `- **${c.subject}**${c.body ? '\n' + c.body.split('\n').map((l) => `  ${l}`).join('\n') : ''}`).join('\n');
fs.writeFileSync(path.join(out, 'notes.md'), `${notes || '- First release'}\n`);
say(`${name}.zip: ${(size / 1024 / 1024).toFixed(0)} MB, ${commits.length} commit(s) in the notes`);
