// Supervisor (§5.17): runs in the interactive user session (started at logon by a
// scheduled task), keeps the agent and the Electron shell alive, restarts them on
// crash or hang, and writes a heartbeat file the Windows service watches.
//
//   node packages/watchdog/dist/supervisor.js [--windowed] [--no-shell]

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA_DIR = process.env.TVOS_DATA_DIR ?? path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'TVOS');
const LOG_DIR = path.join(DATA_DIR, 'logs');
const HEARTBEAT = path.join(DATA_DIR, 'supervisor.heartbeat');
/** Written by "Stop TV" (scripts/tv.mjs): stop now, and the watchdog service leaves us alone. */
const STOP_FLAG = path.join(DATA_DIR, 'stopped');
const PORT = Number(process.env.TVOS_PORT ?? 8420);
const WINDOWED = process.argv.includes('--windowed');
const NO_SHELL = process.argv.includes('--no-shell');

fs.mkdirSync(LOG_DIR, { recursive: true });

function log(msg: string, data?: Record<string, unknown>): void {
  const line = `${new Date().toISOString()} [supervisor] ${msg}${data ? ' ' + JSON.stringify(data) : ''}`;
  console.log(line);
  try {
    fs.appendFileSync(path.join(LOG_DIR, `supervisor-${new Date().toISOString().slice(0, 10)}.log`), line + '\n');
  } catch {
    /* ignore */
  }
}

interface Managed {
  name: string;
  cmd: string;
  args: string[];
  proc: ChildProcess | null;
  restarts: number[];
  startedAt: number;
}

const agent: Managed = {
  name: 'agent',
  cmd: process.execPath,
  args: [path.join(ROOT, 'packages', 'agent', 'dist', 'agent.js')],
  proc: null,
  restarts: [],
  startedAt: 0,
};

const electronExe = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const shell: Managed = {
  name: 'shell',
  cmd: electronExe,
  args: [path.join(ROOT, 'packages', 'shell'), ...(WINDOWED ? [] : ['--fullscreen'])],
  proc: null,
  restarts: [],
  startedAt: 0,
};

let stopping = false;

function start(m: Managed): void {
  if (stopping) return;
  m.startedAt = Date.now();
  const proc = spawn(m.cmd, m.args, {
    cwd: ROOT,
    env: { ...process.env, TVOS_DATA_DIR: DATA_DIR },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: m.name === 'agent',
  });
  m.proc = proc;
  log(`${m.name} started`, { pid: proc.pid });
  const out = fs.createWriteStream(path.join(LOG_DIR, `${m.name}-stdout.log`), { flags: 'a' });
  proc.stdout?.pipe(out);
  proc.stderr?.pipe(out);
  proc.on('exit', (code, signal) => {
    m.proc = null;
    if (stopping) return;
    log(`${m.name} exited`, { code, signal });
    scheduleRestart(m);
  });
  proc.on('error', (e) => log(`${m.name} failed to start`, { error: e.message }));
}

/** Backoff: 1 s, then longer if it keeps crashing (5 restarts in 2 minutes → 30 s). */
function scheduleRestart(m: Managed): void {
  const now = Date.now();
  m.restarts = m.restarts.filter((t) => now - t < 120_000);
  m.restarts.push(now);
  const delay = m.restarts.length > 5 ? 30_000 : 1000 * m.restarts.length;
  setTimeout(() => start(m), delay);
}

function kill(m: Managed, reason: string): void {
  if (!m.proc?.pid) return;
  log(`killing ${m.name}`, { reason });
  // Kill the whole tree (Electron has helper processes).
  spawn('taskkill', ['/PID', String(m.proc.pid), '/T', '/F'], { stdio: 'ignore' });
}

let agentFailures = 0;

async function healthCheck(): Promise<void> {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(5000) });
    const h = (await res.json()) as { ok: boolean; shellConnected: boolean; shellLastSeen: number | null };
    agentFailures = 0;
    // Shell hung: agent healthy but the shell hasn't reported for 60 s (after a grace period).
    if (!NO_SHELL && shell.proc && Date.now() - shell.startedAt > 90_000) {
      const silent = !h.shellLastSeen || Date.now() - h.shellLastSeen > 60_000;
      if (silent) kill(shell, 'no heartbeat from the TV shell for 60 s');
    }
  } catch (e) {
    if (Date.now() - agent.startedAt < 30_000) return; // still booting
    agentFailures++;
    log('agent health check failed', { failures: agentFailures, error: (e as Error).message });
    if (agentFailures >= 3) {
      agentFailures = 0;
      kill(agent, 'not answering /api/health');
    }
  }
}

function heartbeat(): void {
  try {
    fs.writeFileSync(HEARTBEAT, String(Date.now()));
  } catch {
    /* ignore */
  }
}

function stopAll(): void {
  stopping = true;
  log('stopping');
  kill(shell, 'supervisor stopping');
  kill(agent, 'supervisor stopping');
  setTimeout(() => process.exit(0), 1500);
}

log('supervisor starting', { root: ROOT, data: DATA_DIR, windowed: WINDOWED });
// Started again (sign-in or "Start TV"): an earlier stop no longer applies.
fs.rmSync(STOP_FLAG, { force: true });
setInterval(() => {
  if (!stopping && fs.existsSync(STOP_FLAG)) stopAll();
}, 2000);
if (!fs.existsSync(agent.args[0])) {
  log('agent build missing; run "npm run build" first', { expected: agent.args[0] });
  process.exit(1);
}
start(agent);
if (!NO_SHELL) setTimeout(() => start(shell), 1500); // the shell waits for the agent itself, too
heartbeat();
setInterval(heartbeat, 10_000);
setInterval(() => void healthCheck(), 15_000);
process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);
