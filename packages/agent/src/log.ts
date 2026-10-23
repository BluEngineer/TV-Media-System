// Structured logging per module: JSON lines in logs/agent-YYYY-MM-DD.log, a ring
// buffer that Advanced Settings reads, and readable console output.

import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { dirs } from './paths';

export type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface LogEntry {
  seq: number;
  t: number;
  level: Level;
  mod: string;
  msg: string;
  data?: Record<string, unknown>;
}

class LogSink extends EventEmitter {
  ring: LogEntry[] = [];
  private seq = 0;
  private stream: fs.WriteStream | null = null;
  private streamDay = '';
  threshold: Level = (process.env.TVOS_LOG_LEVEL as Level) || 'info';

  write(level: Level, mod: string, msg: string, data?: Record<string, unknown>): void {
    if (ORDER[level] < ORDER[this.threshold]) return;
    const entry: LogEntry = { seq: ++this.seq, t: Date.now(), level, mod, msg, data };
    this.ring.push(entry);
    if (this.ring.length > 3000) this.ring.splice(0, this.ring.length - 3000);
    this.emit('entry', entry);
    this.toFile(entry);
    const time = new Date(entry.t).toTimeString().slice(0, 8);
    const extra = data && Object.keys(data).length ? ' ' + safeJson(data) : '';
    const line = `${time} ${level.toUpperCase().padEnd(5)} [${mod}] ${msg}${extra}`;
    if (level === 'error') console.error(line);
    else console.log(line);
  }

  private toFile(entry: LogEntry): void {
    try {
      const day = new Date(entry.t).toISOString().slice(0, 10);
      if (day !== this.streamDay) {
        this.stream?.end();
        fs.mkdirSync(dirs.logs, { recursive: true });
        this.stream = fs.createWriteStream(path.join(dirs.logs, `agent-${day}.log`), { flags: 'a' });
        this.streamDay = day;
        this.prune();
      }
      this.stream?.write(safeJson(entry) + '\n');
    } catch {
      // logging must never crash the agent
    }
  }

  private prune(): void {
    try {
      const files = fs.readdirSync(dirs.logs).filter((f) => f.endsWith('.log')).sort();
      for (const f of files.slice(0, Math.max(0, files.length - 14))) fs.rmSync(path.join(dirs.logs, f), { force: true });
    } catch {
      /* ignore */
    }
  }
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v, (_k, val) => (val instanceof Error ? { message: val.message, stack: val.stack } : val));
  } catch {
    return '"[unserialisable]"';
  }
}

export const logSink = new LogSink();

export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
}

export function createLog(mod: string): Logger {
  return {
    debug: (m, d) => logSink.write('debug', mod, m, d),
    info: (m, d) => logSink.write('info', mod, m, d),
    warn: (m, d) => logSink.write('warn', mod, m, d),
    error: (m, d) => logSink.write('error', mod, m, d),
  };
}

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
