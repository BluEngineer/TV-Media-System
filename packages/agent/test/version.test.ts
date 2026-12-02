import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TVOS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-version-'));
process.env.TVOS_LOG_LEVEL = 'error';

const { readVersion } = await import('../src/version');

const DEV = { version: null, label: 'dev', commit: null, date: null, packaged: false };

test('no version.json: development copy', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-v-'));
  assert.deepEqual(readVersion(dir), DEV);
});

test('a package: number, label, commit and date from version.json', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-v-'));
  fs.writeFileSync(path.join(dir, 'version.json'), JSON.stringify({ version: 24, commit: 'abc', date: '2026-12-02T00:00:00Z', packaged: true }));
  assert.deepEqual(readVersion(dir), { version: 24, label: '24', commit: 'abc', date: '2026-12-02T00:00:00Z', packaged: true });
});

test('a broken version.json counts as a development copy', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-v-'));
  fs.writeFileSync(path.join(dir, 'version.json'), '{ not json');
  assert.deepEqual(readVersion(dir), DEV);
});
