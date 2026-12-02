// Gets a new version ready next to the running one: download, checksum, unpack into
// <root>\versions\<N>, self-test. Only a version that passes all of it is offered.

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReleaseInfo } from './github';

const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

/** Streams `url` to `dest` and keeps it only when its SHA-256 matches. */
export async function downloadVerified(url: string, dest: string, sha256: string, onProgress?: (fraction: number) => void): Promise<void> {
  const part = `${dest}.part`;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const res = await fetch(url, { headers: { 'User-Agent': 'TV-OS-updater' } });
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(part);
  let done = 0;
  let lastReport = 0;
  try {
    for await (const chunk of Readable.fromWeb(res.body as import('node:stream/web').ReadableStream<Uint8Array>)) {
      const buf = chunk as Buffer;
      hash.update(buf);
      done += buf.length;
      if (!out.write(buf)) await new Promise((r) => out.once('drain', r));
      if (onProgress && total && Date.now() - lastReport > 500) {
        lastReport = Date.now();
        onProgress(Math.min(done / total, 0.99));
      }
    }
    await new Promise<void>((resolve, reject) => out.end((e?: Error | null) => (e ? reject(e) : resolve())));
  } catch (e) {
    out.destroy();
    fs.rmSync(part, { force: true });
    throw e;
  }
  if (hash.digest('hex') !== sha256.trim().toLowerCase()) {
    fs.rmSync(part, { force: true });
    throw new Error('Download damaged (checksum mismatch)');
  }
  fs.renameSync(part, dest);
  onProgress?.(1);
}

export function extractZip(zip: string, destDir: string): Promise<void> {
  fs.mkdirSync(destDir, { recursive: true });
  return new Promise((resolve, reject) => {
    const p = spawn(TAR, ['-xf', zip, '-C', destDir], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Unpacking failed (tar exit ${code}): ${err.trim()}`))));
  });
}

/** Runs the new version's own `agent.js --self-test` with its own Node, settings out of reach. */
export function selfTestVersion(dir: string): Promise<string[]> {
  return new Promise((resolve) => {
    const node = path.join(dir, 'node', 'node.exe');
    const p = spawn(node, [path.join(dir, 'packages', 'agent', 'dist', 'agent.js'), '--self-test'], {
      cwd: dir,
      windowsHide: true,
      env: { ...process.env, TVOS_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-selftest-')), TVOS_LOG_LEVEL: 'error' },
    });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => p.kill(), 60_000);
    p.on('error', (e) => resolve([`could not start: ${e.message}`]));
    p.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? [] : out.trim().split(/\r?\n/).filter(Boolean).concat(code === null ? ['timed out'] : []));
    });
  });
}

function sameDir(a: string, b: string): boolean {
  try {
    return fs.realpathSync(a).toLowerCase() === fs.realpathSync(b).toLowerCase();
  } catch {
    return false;
  }
}

/** Returns <root>\versions\<N>, downloaded, unpacked and self-tested (marker file ".ready"). */
export async function prepareVersion(
  installRoot: string,
  rel: ReleaseInfo,
  sha256: string,
  opts: { onProgress?: (fraction: number) => void; selfTest?: (dir: string) => Promise<string[]> } = {},
): Promise<string> {
  const final = path.join(installRoot, 'versions', String(rel.version));
  if (sameDir(final, path.join(installRoot, 'current'))) throw new Error(`Version ${rel.version} is the one running`);
  if (fs.existsSync(path.join(final, '.ready'))) return final;

  const zip = path.join(installRoot, 'downloads', rel.zipName);
  await downloadVerified(rel.zipUrl, zip, sha256, opts.onProgress);

  const staging = `${final}.staging`;
  fs.rmSync(staging, { recursive: true, force: true });
  try {
    await extractZip(zip, staging);
    const inner = path.join(staging, `TVOS-${rel.version}`);
    const unpacked = fs.existsSync(path.join(inner, 'version.json')) ? inner : staging;
    fs.rmSync(final, { recursive: true, force: true }); // a leftover from an attempt that never got ready
    fs.renameSync(unpacked, final);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }

  const problems = await (opts.selfTest ?? selfTestVersion)(final);
  if (problems.length) {
    fs.rmSync(final, { recursive: true, force: true });
    throw new Error(`Version ${rel.version} failed its self-test: ${problems.join('; ')}`);
  }
  fs.writeFileSync(path.join(final, '.ready'), new Date().toISOString());
  fs.rmSync(zip, { force: true });
  return final;
}
