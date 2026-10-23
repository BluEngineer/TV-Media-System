// Start / stop / status for TV OS without typing commands: "Start TV.cmd" and
// "Stop TV.cmd" in the project folder (and the desktop shortcuts) call this.
//
//   node scripts/tv.mjs start|stop|restart|status
//
// On the media PC (autostart task \TVOS\Supervisor installed) it drives the
// supervisor: start runs the task, stop writes the "stopped" flag, which makes the
// supervisor shut everything down and keeps the watchdog service from restarting it
// until the next start or sign-in.
// Anywhere else (this development PC) it runs the dev setup (scripts/dev.mjs) hidden
// in the background, with the same .data folder as dev.cmd, so phones stay paired.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.TVOS_PORT ?? 8420);
const TASK = '\\TVOS\\Supervisor';
const installed = spawnSync('schtasks', ['/Query', '/TN', TASK], { stdio: 'ignore', windowsHide: true }).status === 0;
const DATA_DIR = installed ? (process.env.TVOS_DATA_DIR ?? path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'TVOS')) : path.join(ROOT, '.data');
const STOP_FLAG = path.join(DATA_DIR, 'stopped');
const DEV_PID = path.join(DATA_DIR, 'dev.pid');

const say = (text) => console.log(`  ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function running() {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitFor(up, seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    if ((await running()) === up) return true;
    await sleep(500);
  }
  return false;
}

/** The dev runner's PID, only if that process still is the dev runner (PIDs get reused). */
function devPid() {
  let pid;
  try {
    pid = Number(fs.readFileSync(DEV_PID, 'utf8').trim());
  } catch {
    return null;
  }
  if (!pid) return null;
  const q = spawnSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], { encoding: 'utf8', windowsHide: true });
  return /dev\.mjs/.test(q.stdout ?? '') ? pid : null;
}

/** Electron windows started from this project (dev mode), in case one outlived its parent. */
function killStrayElectron() {
  const exe = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe').replace(/'/g, "''");
  spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.ExecutablePath -eq '${exe}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`], { stdio: 'ignore', windowsHide: true });
}

async function start() {
  if (await running()) {
    say('TV OS is already running.');
    return true;
  }
  if (installed) {
    fs.rmSync(STOP_FLAG, { force: true });
    const r = spawnSync('schtasks', ['/Run', '/TN', TASK], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) {
      say(`Could not start the autostart task: ${(r.stderr || r.stdout).trim()}`);
      return false;
    }
    say('Starting TV OS…');
    if (await waitFor(true, 60)) {
      say('TV OS is running.');
      return true;
    }
    say('TV OS did not answer within a minute. Logs: ' + path.join(DATA_DIR, 'logs'));
    return false;
  }
  // Development PC: the dev setup, hidden, logging to a file.
  fs.mkdirSync(path.join(DATA_DIR, 'logs'), { recursive: true });
  const logFile = path.join(DATA_DIR, 'logs', 'dev-console.log');
  const out = fs.openSync(logFile, 'a');
  const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'dev.mjs')], {
    cwd: ROOT,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', out, out],
    env: { ...process.env, FORCE_COLOR: '0' },
  });
  child.unref();
  say('Starting TV OS (development mode, sample data)…');
  if (await waitFor(true, 120)) {
    say('TV OS is running. The TV window opens in a few seconds.');
    return true;
  }
  say(`TV OS did not come up within two minutes. Log: ${logFile}`);
  return false;
}

async function stop() {
  if (installed) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STOP_FLAG, new Date().toISOString());
    say('Stopping TV OS…');
    if (await waitFor(false, 20)) {
      say('TV OS is stopped. It stays off until you start it again or sign in again.');
      return true;
    }
    say('TV OS is still answering. If it keeps running, restart the PC.');
    return false;
  }
  const pid = devPid();
  if (pid) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  fs.rmSync(DEV_PID, { force: true });
  killStrayElectron();
  if (await waitFor(false, 10)) {
    say('TV OS is stopped.');
    return true;
  }
  say(`Something still answers on port ${PORT}: probably an agent started some other way. Close that window or restart the PC.`);
  return false;
}

async function status() {
  const up = await running();
  say(`TV OS is ${up ? 'running' : 'stopped'} (${installed ? 'media PC setup' : 'development mode'}).`);
  return true;
}

const cmd = process.argv[2] ?? 'status';
const actions = { start, stop, status, restart: async () => (await stop()) && start() };
if (!(cmd in actions)) {
  console.log('Usage: node scripts/tv.mjs start|stop|restart|status');
  process.exit(2);
}
process.exit((await actions[cmd]()) ? 0 : 1);
