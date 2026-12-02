// The applier: switches an installed TV to the version in <data>\update\pending.json and
// goes back to the previous one when the new one doesn't come up. The agent starts it
// detached, from the version that is running now (known to work on this PC):
//
//   node packages/watchdog/dist/apply-update.js --root C:\TVOS --data C:\ProgramData\TVOS

import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PendingUpdate, UpdateResult } from '@tvos/shared';
import { appendHistory, clearPending, readPending, removeOtherVersions, switchCurrent, versionDir } from './layout';

/** How long a new version gets to show its TV screen before the switch is undone. */
export const TRIAL_MS = 180_000;

export interface ApplyOps {
  stopTvos(): Promise<void>;
  switchTo(v: number): void;
  syncService(v: number): Promise<void>;
  allowFirewall(v: number): void;
  startTvos(): void;
  waitHealthy(timeoutMs: number): Promise<boolean>;
  restoreSettings(backupId: string | null): void;
  record(r: UpdateResult): void;
  cleanup(keep: number[]): void;
  ensureDeps(): void;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function applyUpdate(p: PendingUpdate, ops: ApplyOps, now: () => number = Date.now): Promise<UpdateResult> {
  let error: string;
  try {
    await ops.stopTvos();
    ops.switchTo(p.to);
    await ops.syncService(p.to);
    ops.allowFirewall(p.to);
    ops.startTvos();
    if (await ops.waitHealthy(TRIAL_MS)) {
      const ok: UpdateResult = { from: p.from, to: p.to, ok: true, at: now() };
      ops.record(ok);
      ops.cleanup([p.to, p.from]);
      ops.ensureDeps();
      return ok;
    }
    error = `Version ${p.to} did not start within ${TRIAL_MS / 60_000} minutes`;
  } catch (e) {
    error = msg(e);
  }
  // Back to the version that worked. Each step is tried even when an earlier one fails.
  const back: string[] = [];
  const attempt = async (fn: () => unknown) => {
    try {
      await fn();
    } catch (e) {
      back.push(msg(e));
    }
  };
  await attempt(() => ops.stopTvos());
  await attempt(() => ops.switchTo(p.from));
  await attempt(() => ops.syncService(p.from));
  await attempt(() => ops.restoreSettings(p.backupId));
  await attempt(() => ops.startTvos());
  const failed: UpdateResult = { from: p.from, to: p.to, ok: false, at: now(), error: back.length ? `${error} (going back: ${back.join('; ')})` : error };
  ops.record(failed);
  return failed;
}

// ── The real steps on an installed TV ────────────────────────────────────────

const PORT = Number(process.env.TVOS_PORT ?? 8420);
const TASK = '\\TVOS\\Supervisor';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function health(): Promise<{ ok: boolean; shellConnected: boolean } | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok ? ((await res.json()) as { ok: boolean; shellConnected: boolean }) : null;
  } catch {
    return null;
  }
}

function sha256(file: string): string | null {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}

/** Processes of TV OS: anything started from under the install root (versions\<N> or the current link). */
export function ownedProcessPattern(root: string): string {
  return `${root.replace(/[\\/]+$/, '')}\\*`;
}

function run(cmd: string, args: string[]): number {
  return spawnSync(cmd, args, { windowsHide: true, stdio: 'ignore' }).status ?? -1;
}

export function realOps(root: string, dataDir: string, log: (line: string) => void): ApplyOps {
  const stopFlag = path.join(dataDir, 'stopped');
  const service = 'TvosWatchdog';
  return {
    async stopTvos() {
      log('stopping TV OS');
      fs.writeFileSync(stopFlag, new Date().toISOString());
      for (let i = 0; i < 30 && (await health()); i++) await sleep(1000);
      // Anything of TV OS still running (not this applier itself).
      const pattern = ownedProcessPattern(root).replace(/'/g, "''");
      spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '${pattern}' -and $_.ProcessId -ne ${process.pid} } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`], { windowsHide: true, stdio: 'ignore' });
      if (await health()) throw new Error('TV OS did not stop');
    },
    switchTo(v) {
      log(`switching to version ${v}`);
      switchCurrent(root, v);
    },
    async syncService(v) {
      const src = path.join(versionDir(root, v), 'packages', 'watchdog', 'bin', 'TvosWatchdog.exe');
      const dst = path.join(root, 'service', 'TvosWatchdog.exe');
      if (!fs.existsSync(src) || sha256(src) === sha256(dst)) return;
      log('updating the watchdog service');
      run('sc.exe', ['stop', service]);
      for (let i = 0; i < 20; i++) {
        const q = spawnSync('sc.exe', ['query', service], { encoding: 'utf8', windowsHide: true });
        if (/STOPPED/.test(q.stdout ?? '')) break;
        await sleep(1000);
      }
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      run('sc.exe', ['start', service]);
    },
    allowFirewall(v) {
      const name = `TV OS node ${v}`;
      if (run('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${name}`]) === 0) return;
      const program = path.join(versionDir(root, v), 'node', 'node.exe');
      run('netsh', ['advfirewall', 'firewall', 'add', 'rule', `name=${name}`, 'dir=in', 'action=allow', `program=${program}`, 'enable=yes', 'profile=any']);
    },
    startTvos() {
      log('starting TV OS');
      fs.rmSync(stopFlag, { force: true });
      if (run('schtasks', ['/Run', '/TN', TASK]) !== 0) throw new Error('Could not start the TV OS task');
    },
    async waitHealthy(timeoutMs) {
      const until = Date.now() + timeoutMs;
      while (Date.now() < until) {
        const h = await health();
        if (h?.ok && h.shellConnected) return true;
        await sleep(2000);
      }
      return false;
    },
    restoreSettings(backupId) {
      if (!backupId) return;
      const dir = path.join(dataDir, 'backups', backupId);
      for (const f of fs.readdirSync(dir)) {
        if (f.endsWith('.json') && f !== 'backup.json') fs.copyFileSync(path.join(dir, f), path.join(dataDir, f));
      }
      log(`settings restored from ${backupId}`);
    },
    record(r) {
      log(r.ok ? `version ${r.to} is running` : `update failed: ${r.error}`);
      appendHistory(dataDir, r);
      clearPending(dataDir);
    },
    cleanup(keep) {
      removeOtherVersions(root, keep);
    },
    ensureDeps() {
      const script = path.join(root, 'current', 'scripts', 'ensure-deps.ps1');
      if (!fs.existsSync(script)) return;
      spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Quiet'], { detached: true, windowsHide: true, stdio: 'ignore' }).unref();
    },
  };
}

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

async function cli(): Promise<void> {
  const root = arg('--root');
  const data = arg('--data');
  // Started without a console of its own (outside the agent's process tree): log to a file too.
  const logFile = data ? path.join(data, 'logs', 'apply-update.log') : null;
  const log = (line: string) => {
    const text = `${new Date().toISOString()} [apply-update] ${line}`;
    console.log(text);
    try {
      if (logFile) {
        fs.mkdirSync(path.dirname(logFile), { recursive: true });
        fs.appendFileSync(logFile, text + '\n');
      }
    } catch {
      /* logging must never stop an update */
    }
  };
  if (!root || !data) {
    log('usage: apply-update.js --root <install root> --data <data dir>');
    process.exit(2);
  }
  const pending = readPending(data);
  if (!pending) {
    log('nothing to apply');
    return;
  }
  log(`updating from version ${pending.from} to ${pending.to}`);
  const r = await applyUpdate(pending, realOps(root, data, log));
  process.exit(r.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void cli();
