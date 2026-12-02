import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendHistory, clearPending, currentVersion, readPending, removeOtherVersions, switchCurrent, versionDir } from '../src/layout';

const win = process.platform === 'win32';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-layout-'));

function twoVersions(): string {
  const root = tmp();
  fs.mkdirSync(versionDir(root, 1), { recursive: true });
  fs.mkdirSync(versionDir(root, 2), { recursive: true });
  fs.writeFileSync(path.join(versionDir(root, 1), 'a.txt'), 'one');
  fs.writeFileSync(path.join(versionDir(root, 2), 'b.txt'), 'two');
  return root;
}

test('switching the current link never empties the old version', { skip: !win }, () => {
  const root = twoVersions();
  assert.equal(currentVersion(root), null);
  switchCurrent(root, 1);
  assert.equal(currentVersion(root), 1);
  switchCurrent(root, 2);
  assert.equal(currentVersion(root), 2);
  assert.equal(fs.readFileSync(path.join(root, 'current', 'b.txt'), 'utf8'), 'two');
  assert.equal(fs.readFileSync(path.join(versionDir(root, 1), 'a.txt'), 'utf8'), 'one');
});

test('old versions are removed, the kept ones and the current target stay', { skip: !win }, () => {
  const root = twoVersions();
  fs.mkdirSync(versionDir(root, 3), { recursive: true });
  switchCurrent(root, 3);
  removeOtherVersions(root, [2, 3]);
  assert.deepEqual(fs.readdirSync(path.join(root, 'versions')).sort(), ['2', '3']);
  assert.equal(currentVersion(root), 3);
});

test('history: one JSON line per result', () => {
  const data = tmp();
  appendHistory(data, { from: 1, to: 2, ok: true, at: 5 });
  appendHistory(data, { from: 2, to: 3, ok: false, at: 6, error: 'did not start' });
  const lines = fs.readFileSync(path.join(data, 'update', 'history.jsonl'), 'utf8').trim().split('\n');
  assert.deepEqual(lines.map((l) => JSON.parse(l)), [
    { from: 1, to: 2, ok: true, at: 5 },
    { from: 2, to: 3, ok: false, at: 6, error: 'did not start' },
  ]);
});

test('pending update: read back, cleared, absent is null', () => {
  const data = tmp();
  assert.equal(readPending(data), null);
  const p = { root: 'C:\TVOS', from: 23, to: 24, startedAt: 1, backupId: null, commits: [] };
  fs.mkdirSync(path.join(data, 'update'), { recursive: true });
  fs.writeFileSync(path.join(data, 'update', 'pending.json'), JSON.stringify(p));
  assert.deepEqual(readPending(data), p);
  clearPending(data);
  assert.equal(readPending(data), null);
});
