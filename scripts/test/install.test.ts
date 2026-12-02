// The installer and its helpers (PowerShell): they parse, the dependency list is complete,
// and -LayoutOnly lays out C:\TVOS correctly (fresh, and over an old git install).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const win = process.platform === 'win32';
const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));

function ps(args: string[]): { status: number | null; out: string } {
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { encoding: 'utf8', windowsHide: true });
  return { status: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') };
}

test('every PowerShell script parses', { skip: !win }, () => {
  for (const f of fs.readdirSync(SCRIPTS).filter((n) => n.endsWith('.ps1'))) {
    const file = path.join(SCRIPTS, f).replace(/'/g, "''");
    const r = ps(['-Command', `$e = $null; [System.Management.Automation.Language.Parser]::ParseFile('${file}', [ref]$null, [ref]$e) | Out-Null; $e.Count`]);
    assert.equal(r.out.trim(), '0', `${f}: ${r.out}`);
  }
});

test('the dependency list: every program, no Steam', () => {
  const deps = JSON.parse(fs.readFileSync(path.join(SCRIPTS, 'deps.json'), 'utf8')) as { id: string; name: string; check: string[]; winget?: string; url?: string; user?: boolean }[];
  for (const d of deps) {
    assert.ok(d.id && d.name && Array.isArray(d.check) && d.check.length, `incomplete: ${JSON.stringify(d)}`);
    assert.ok(d.winget || d.url, `${d.id}: no winget id or url`);
  }
  const ids = deps.map((d) => d.id).sort();
  assert.deepEqual(ids, ['ffmpeg', 'firefox', 'moonlight', 'mpv', 'scrcpy', 'spotify', 'stremio', 'tailscale', 'teamviewer', 'ytdlp']);
  assert.equal(deps.find((d) => d.id === 'spotify')?.user, true, 'Spotify refuses to install with admin rights');
  assert.ok(!deps.some((d) => /steam|wallpaper/i.test(`${d.id} ${d.name} ${d.winget}`)));
});

/** A minimal release package: version.json, the installer, the service exe. */
function fakePackage(version: number): string {
  const pkg = path.join(tmp('tvos-pkg-'), `TVOS-${version}`);
  fs.mkdirSync(path.join(pkg, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(pkg, 'packages', 'watchdog', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(pkg, 'version.json'), JSON.stringify({ version, commit: 'c', date: 'd', packaged: true }));
  fs.copyFileSync(path.join(SCRIPTS, 'install.ps1'), path.join(pkg, 'scripts', 'install.ps1'));
  fs.copyFileSync(path.join(SCRIPTS, 'pre-github-commits.txt'), path.join(pkg, 'scripts', 'pre-github-commits.txt'));
  fs.writeFileSync(path.join(pkg, 'packages', 'watchdog', 'bin', 'TvosWatchdog.exe'), '');
  return pkg;
}

function layoutOnly(pkg: string, root: string, data: string) {
  return ps(['-File', path.join(pkg, 'scripts', 'install.ps1'), '-LayoutOnly', '-Root', root, '-DataDir', data]);
}

test('a fresh install: versions\\<N>, the current link, the service, the data folder', { skip: !win }, () => {
  const base = tmp('tvos-inst-');
  const root = path.join(base, 'TVOS');
  const data = path.join(base, 'data');
  const r = layoutOnly(fakePackage(7), root, data);
  assert.equal(r.status, 0, r.out);
  assert.ok(fs.existsSync(path.join(root, 'versions', '7', 'version.json')));
  assert.ok(fs.lstatSync(path.join(root, 'current')).isSymbolicLink(), 'current is a link');
  assert.equal(path.basename(fs.readlinkSync(path.join(root, 'current')).replace(/[\\/]+$/, '')), '7');
  assert.ok(fs.existsSync(path.join(root, 'service', 'TvosWatchdog.exe')));
  assert.ok(fs.existsSync(data));
});

test('over an old git install: the old folder is kept aside, the settings are untouched', { skip: !win }, () => {
  const base = tmp('tvos-inst-');
  const root = path.join(base, 'TVOS');
  const data = path.join(base, 'data');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  fs.writeFileSync(path.join(root, 'old.txt'), 'old code');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'config.json'), '{"name":"Living room"}');
  const r = layoutOnly(fakePackage(8), root, data);
  assert.equal(r.status, 0, r.out);
  assert.equal(fs.readFileSync(path.join(`${root}-old-git`, 'old.txt'), 'utf8'), 'old code');
  assert.equal(fs.readFileSync(path.join(data, 'config.json'), 'utf8'), '{"name":"Living room"}');
  assert.ok(fs.existsSync(path.join(root, 'versions', '8', 'version.json')));
});

test('a second version next to the first: the link moves, the first stays', { skip: !win }, () => {
  const base = tmp('tvos-inst-');
  const root = path.join(base, 'TVOS');
  const data = path.join(base, 'data');
  assert.equal(layoutOnly(fakePackage(8), root, data).status, 0);
  const r = layoutOnly(fakePackage(9), root, data);
  assert.equal(r.status, 0, r.out);
  assert.equal(path.basename(fs.readlinkSync(path.join(root, 'current')).replace(/[\\/]+$/, '')), '9');
  assert.ok(fs.existsSync(path.join(root, 'versions', '8', 'version.json')));
  assert.ok(!fs.existsSync(`${root}-old-git`));
});
