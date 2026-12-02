import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

process.env.TVOS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-update-prep-'));
process.env.TVOS_LOG_LEVEL = 'error';

const { downloadVerified, extractZip, prepareVersion } = await import('../src/services/update/prepare');

const win = process.platform === 'win32';
const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const sha = (buf: Buffer) => crypto.createHash('sha256').update(buf).digest('hex');

async function serveFile(buf: Buffer): Promise<{ url: string; close: () => void }> {
  const server = http.createServer((_req, res) => res.writeHead(200, { 'content-length': buf.length }).end(buf));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/f`, close: () => server.close() };
}

/** A release zip like the packager makes: TVOS-<n>/version.json inside. */
function makeZip(n: number): Buffer {
  const dir = tmp('tvos-zipsrc-');
  fs.mkdirSync(path.join(dir, `TVOS-${n}`));
  fs.writeFileSync(path.join(dir, `TVOS-${n}`, 'version.json'), JSON.stringify({ version: n, packaged: true }));
  const zip = path.join(tmp('tvos-zip-'), `TVOS-${n}.zip`);
  // Windows' own bsdtar (System32), as the release packager uses; Git's GNU tar can't make zips.
  const r = spawnSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-c', '-f', zip, '-C', dir, `TVOS-${n}`]);
  assert.equal(r.status, 0, String(r.stderr));
  return fs.readFileSync(zip);
}

test('download: kept when the checksum matches', async () => {
  const body = Buffer.from('hello TV');
  const srv = await serveFile(body);
  try {
    const dest = path.join(tmp('tvos-dl-'), 'x.zip');
    const seen: number[] = [];
    await downloadVerified(srv.url, dest, sha(body), (f) => seen.push(f));
    assert.equal(fs.readFileSync(dest, 'utf8'), 'hello TV');
    assert.equal(seen[seen.length - 1], 1);
  } finally {
    srv.close();
  }
});

test('download: a damaged file is thrown away', async () => {
  const srv = await serveFile(Buffer.from('hello TV'));
  try {
    const dir = tmp('tvos-dl-');
    await assert.rejects(downloadVerified(srv.url, path.join(dir, 'x.zip'), 'f'.repeat(64)), /checksum/);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    srv.close();
  }
});

test('extract: a zip made with tar.exe round-trips', { skip: !win }, async () => {
  const zip = path.join(tmp('tvos-x-'), 'a.zip');
  fs.writeFileSync(zip, makeZip(5));
  const out = tmp('tvos-out-');
  await extractZip(zip, out);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'TVOS-5', 'version.json'), 'utf8')).version, 5);
});

const release = (n: number, url: string) => ({ version: n, tag: `v${n}`, publishedAt: 'x', zipUrl: url, zipName: `TVOS-${n}.zip`, sizeBytes: 0, shaUrl: '', manifestUrl: null });

test('prepare: download, unpack into versions/<n>, self-test, marked ready', { skip: !win }, async () => {
  const zip = makeZip(7);
  const srv = await serveFile(zip);
  try {
    const root = tmp('tvos-root-');
    const dir = await prepareVersion(root, release(7, srv.url), sha(zip), { selfTest: async () => [] });
    assert.equal(dir, path.join(root, 'versions', '7'));
    assert.ok(fs.existsSync(path.join(dir, 'version.json')));
    assert.ok(fs.existsSync(path.join(dir, '.ready')));
    assert.ok(!fs.existsSync(path.join(root, 'versions', '7.staging')));
  } finally {
    srv.close();
  }
});

test('prepare: a version that fails its self-test is removed', { skip: !win }, async () => {
  const zip = makeZip(8);
  const srv = await serveFile(zip);
  try {
    const root = tmp('tvos-root-');
    await assert.rejects(prepareVersion(root, release(8, srv.url), sha(zip), { selfTest: async () => ['koffi does not load'] }), /self-test/);
    assert.ok(!fs.existsSync(path.join(root, 'versions', '8')));
  } finally {
    srv.close();
  }
});

test('prepare: never touches the version that is running', { skip: !win }, async () => {
  const root = tmp('tvos-root-');
  fs.mkdirSync(path.join(root, 'versions', '9'), { recursive: true });
  fs.writeFileSync(path.join(root, 'versions', '9', 'keep.txt'), 'running');
  fs.symlinkSync(path.join(root, 'versions', '9'), path.join(root, 'current'), 'junction');
  await assert.rejects(prepareVersion(root, release(9, 'http://127.0.0.1:1/x'), 'x', { selfTest: async () => [] }), /running/);
  assert.ok(fs.existsSync(path.join(root, 'versions', '9', 'keep.txt')));
});
