// TV OS companion for the gaming PC. Runs in the signed-in user's session (a logon
// task starts it hidden), so games start as normal desktop apps.
//
//   node tvos-companion.mjs --pair 123456 --tv http://192.168.2.72:8420 [--name "Gaming laptop"]
//   node tvos-companion.mjs                 run (what the logon task does)
//   node tvos-companion.mjs --scan          print what it finds, then exit
//
// Options for trying it out: --data <dir> (config + log, default %LOCALAPPDATA%\TVOS Companion),
// --steam <dir> / --epic <dir> / --gog <file.json> instead of this PC's stores, --no-steam,
// --no-gog, --no-epic, --no-battlenet.

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Companion, VERSION } from './connection';
import { scanAll, type ScanOptions } from './scan/index';
import { launchGame, quitProcess } from './launch';
import { listProcesses } from './running';
import { listDir } from './browse';
import { nicsFor } from './net';
import { focusWhenOpen } from './focus';
import { createLogger } from './log';
import type { GogRegistryEntry } from './scan/gog';

/** A second copy exits: one companion per PC (the port is only a lock, nothing listens on it). */
const LOCK_PORT = 8429;

interface Config {
  tv: string;
  token: string;
  name: string;
}

function args(): Map<string, string | true> {
  const out = new Map<string, string | true>();
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (!a[i].startsWith('--')) continue;
    const next = a[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      out.set(a[i].slice(2), next);
      i++;
    } else out.set(a[i].slice(2), true);
  }
  return out;
}

const opt = args();
const str = (k: string) => (typeof opt.get(k) === 'string' ? (opt.get(k) as string) : undefined);
const dataDir = path.resolve(str('data') ?? path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'TVOS Companion'));
const configFile = path.join(dataDir, 'companion.json');
fs.mkdirSync(dataDir, { recursive: true });
const log = createLogger(opt.has('scan') ? null : path.join(dataDir, 'companion.log'), opt.has('quiet'));

function scanOptions(): ScanOptions {
  const o: ScanOptions = {};
  if (opt.has('no-steam')) o.steamRoot = false;
  else if (str('steam')) o.steamRoot = str('steam');
  if (opt.has('no-epic')) o.epicDir = false;
  else if (str('epic')) o.epicDir = str('epic');
  if (opt.has('no-battlenet')) o.battleNet = false;
  if (opt.has('no-gog')) o.gogEntries = false;
  else if (str('gog')) o.gogEntries = JSON.parse(fs.readFileSync(str('gog')!, 'utf8')) as GogRegistryEntry[];
  return o;
}

function readConfig(): Config | null {
  try {
    const c = JSON.parse(fs.readFileSync(configFile, 'utf8')) as Config;
    return c.tv && c.token ? c : null;
  } catch {
    return null;
  }
}

async function pair(code: string, tv: string, name: string): Promise<void> {
  const base = tv.replace(/\/+$/, '');
  const res = await fetch(`${base}/api/companion/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, name, hostname: os.hostname() }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { token?: string; tvName?: string; error?: string };
  if (!res.ok || !body.token) throw new Error(body.error ?? `HTTP ${res.status}`);
  fs.writeFileSync(configFile, JSON.stringify({ tv: base, token: body.token, name } satisfies Config, null, 2));
  log.info(`Paired with ${body.tvName ?? 'the TV'} at ${base}`);
}

function lock(): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(LOCK_PORT, '127.0.0.1', () => resolve(true));
  });
}

async function main(): Promise<void> {
  if (opt.has('version')) {
    console.log(VERSION);
    return;
  }
  if (opt.has('scan')) {
    const r = await scanAll(scanOptions());
    console.log(JSON.stringify(r, null, 2));
    return;
  }
  const code = str('pair');
  if (code) {
    const tv = str('tv') ?? readConfig()?.tv;
    if (!tv) throw new Error('Give the TV address too: --tv http://<TV PC>:8420');
    await pair(code, tv, str('name') ?? readConfig()?.name ?? os.hostname());
    if (!opt.has('run')) return;
  }
  const cfg = readConfig();
  if (!cfg) {
    // Exit code 3 tells start-companion.vbs not to keep restarting it.
    log.error(`Not paired yet. On the TV: Advanced Settings → Gaming → Pair the gaming PC, then run this with --pair <code> --tv <address>. (config: ${configFile})`);
    process.exit(3);
  }
  if (!(await lock())) {
    log.info('The companion is already running on this PC; this copy exits');
    return;
  }
  log.info('TV OS companion starting', { version: VERSION, tv: cfg.tv, name: cfg.name, pid: process.pid });
  const scanOpts = scanOptions();
  const companion = new Companion({
    tv: cfg.tv,
    token: cfg.token,
    name: cfg.name,
    deps: {
      scan: () => scanAll(scanOpts),
      launch: launchGame,
      focus: focusWhenOpen,
      quit: quitProcess,
      processes: listProcesses,
      browse: listDir,
      nics: () => nicsFor(cfg.tv),
      log,
    },
    // Useless without a pairing: exit (code 3 stops start-companion.vbs) and free the
    // single-instance lock for a freshly installed copy.
    onUnpaired: () => {
      companion.stop();
      process.exit(3);
    },
  });
  companion.start();
  const stop = () => {
    companion.stop();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

process.on('unhandledRejection', (e) => log.error('Unhandled rejection', { error: String(e) }));
main().catch((e: Error) => {
  log.error(e.message);
  process.exit(1);
});
