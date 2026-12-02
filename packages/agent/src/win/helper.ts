// Wrapper around tvos-helper.exe (C#): audio endpoints, HID gamepads, DPAPI.
// Compiles the helper with the built-in .NET Framework csc.exe on first use.

import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { dirs } from '../paths';
import { VERSION_INFO } from '../version';
import { createLog, errMsg } from '../log';

const log = createLog('helper');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';

export function ensureHelperBuilt(): boolean {
  if (process.platform !== 'win32') return false;
  const exe = dirs.helperExe;
  // A release package brings the helper built on GitHub; never compile into an installed version.
  if (VERSION_INFO.packaged) return fs.existsSync(exe);
  const srcTime = fs.existsSync(dirs.helperSrc) ? fs.statSync(dirs.helperSrc).mtimeMs : 0;
  if (fs.existsSync(exe) && fs.statSync(exe).mtimeMs >= srcTime) return true;
  if (!fs.existsSync(CSC)) {
    log.error('csc.exe not found; audio switching, DualSense and secret encryption are unavailable', { csc: CSC });
    return fs.existsSync(exe);
  }
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  const r = spawnSync(CSC, ['/nologo', '/target:exe', '/optimize+', '/platform:x64', `/out:${exe}`, '/r:System.Web.Extensions.dll', '/r:System.Security.dll', dirs.helperSrc], { encoding: 'utf8' });
  if (r.status !== 0) {
    log.error('Helper compile failed', { output: (r.stdout || '') + (r.stderr || '') });
    return fs.existsSync(exe);
  }
  log.info('Helper compiled', { exe });
  return true;
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export class Helper extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private stopping = false;
  private restarts = 0;
  ready = false;

  start(): boolean {
    if (!ensureHelperBuilt()) return false;
    this.spawn();
    return true;
  }

  private spawn(): void {
    const proc = spawn(dirs.helperExe, [], { windowsHide: true });
    this.proc = proc;
    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => this.onLine(line));
    proc.stderr.on('data', (d) => log.warn('helper stderr', { text: String(d).trim() }));
    proc.on('exit', (code) => {
      this.ready = false;
      this.proc = null;
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error('helper exited'));
      }
      this.pending.clear();
      if (this.stopping) return;
      this.restarts++;
      const delay = Math.min(30_000, 1000 * this.restarts);
      log.warn('Helper exited, restarting', { code, delay });
      setTimeout(() => this.spawn(), delay);
    });
    proc.on('error', (e) => log.error('Helper failed to start', { error: errMsg(e) }));
  }

  stop(): void {
    this.stopping = true;
    this.proc?.stdin.end();
    this.proc?.kill();
  }

  private onLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line);
    } catch {
      log.warn('Helper sent non-JSON', { line });
      return;
    }
    if (typeof msg.event === 'string') {
      if (msg.event === 'ready') {
        this.ready = true;
        this.restarts = 0;
        this.emit('ready');
      } else if (msg.event === 'log') log.info(String(msg.msg));
      else this.emit(msg.event, msg);
      return;
    }
    const id = Number(msg.id);
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.data);
    else p.reject(new Error(String(msg.error ?? 'helper error')));
  }

  call<T = unknown>(cmd: string, args: Record<string, unknown> = {}, timeoutMs = 5000): Promise<T> {
    const proc = this.proc;
    if (!proc) return Promise.reject(new Error('helper not running'));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`helper timeout (${cmd})`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      proc.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n');
    });
  }

  /** Resolves once the helper has announced itself (or false after the timeout). */
  waitReady(timeoutMs = 5000): Promise<boolean> {
    if (this.ready) return Promise.resolve(true);
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), timeoutMs);
      this.once('ready', () => {
        clearTimeout(t);
        resolve(true);
      });
    });
  }
}

export const helper = new Helper();
