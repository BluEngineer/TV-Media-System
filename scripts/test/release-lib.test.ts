import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectModules, pruneKoffi } from '../release/lib';

function pkg(dir: string, name: string, deps: Record<string, string> = {}, optional: Record<string, string> = {}) {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  fs.writeFileSync(path.join(dir, name, 'package.json'), JSON.stringify({ name, dependencies: deps, optionalDependencies: optional }));
}

test('runtime modules: dependencies and the optional ones that are installed', () => {
  const nm = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-nm-'));
  pkg(nm, 'a', { b: '1' });
  pkg(nm, 'b', {}, { c: '1', d: '1' }); // d is optional and not installed (another platform)
  pkg(nm, 'c');
  pkg(nm, 'unrelated');
  assert.deepEqual(collectModules(['a'], nm), ['a', 'b', 'c']);
});

test('runtime modules: scoped packages and nested copies', () => {
  const nm = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-nm-'));
  pkg(nm, 'sharp', { '@img/colour': '1', semver: '2' }, { '@img/sharp-win32-x64': '1' });
  pkg(nm, '@img/colour');
  pkg(nm, '@img/sharp-win32-x64');
  pkg(nm, 'semver'); // a different version at the top...
  pkg(path.join(nm, 'sharp', 'node_modules'), 'semver'); // ...and sharp's own copy, which wins
  assert.deepEqual(collectModules(['sharp'], nm), ['@img/colour', '@img/sharp-win32-x64', 'sharp', 'sharp/node_modules/semver']);
});

test('a missing root module is an error', () => {
  const nm = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-nm-'));
  assert.throws(() => collectModules(['koffi'], nm), /koffi/);
});

test('koffi keeps only the Windows x64 build', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-koffi-'));
  for (const p of ['win32_x64', 'linux_x64', 'darwin_arm64', 'win32_ia32']) {
    fs.mkdirSync(path.join(dir, 'build', 'koffi', p), { recursive: true });
    fs.writeFileSync(path.join(dir, 'build', 'koffi', p, 'koffi.node'), 'x');
  }
  pruneKoffi(dir);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'build', 'koffi')), ['win32_x64']);
});
