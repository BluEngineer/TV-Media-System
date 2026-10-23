// MDC client: one persistent TCP connection, a strict request/response queue
// (MDC can't be pipelined), timeouts, reconnect with backoff and coalescing of
// rapid "set" writes so a dragged slider only sends its latest value.

import { EventEmitter } from 'node:events';
import net from 'node:net';
import tls from 'node:tls';
import { encodeFrame, FrameParser, hex, toResponse } from './frame';

export interface MdcClientOptions {
  host: string;
  port?: number;
  displayId?: number;
  timeoutMs?: number;
  /** Newer Samsung firmwares wrap MDC in TLS and require a PIN ("secured protocol"). Experimental. */
  tls?: boolean;
  pin?: string;
  log?: (level: 'debug' | 'info' | 'warn' | 'error', msg: string, data?: Record<string, unknown>) => void;
}

export type MdcErrorCode = 'timeout' | 'nak' | 'offline' | 'closed' | 'auth';

export class MdcError extends Error {
  constructor(
    public code: MdcErrorCode,
    message: string,
    public nakCode?: number,
  ) {
    super(message);
    this.name = 'MdcError';
  }
}

interface Job {
  cmd: number;
  data: number[];
  subcmd?: number;
  coalesceKey?: string;
  timeoutMs?: number;
  resolvers: { resolve: (v: number[]) => void; reject: (e: Error) => void }[];
}

export interface RequestOptions {
  subcmd?: number;
  /** Replace a queued (not yet sent) write with the same key instead of queueing another. */
  coalesce?: boolean;
  /** Overrides the client's timeout for this request (the PH55 confirms an input switch only after ~5.5 s). */
  timeoutMs?: number;
}

export class MdcClient extends EventEmitter {
  readonly host: string;
  readonly port: number;
  displayId: number;
  private timeoutMs: number;
  private opts: MdcClientOptions;
  private socket: net.Socket | null = null;
  private parser = new FrameParser();
  private queue: Job[] = [];
  private inflight: { job: Job; timer: NodeJS.Timeout } | null = null;
  private connected = false;
  private stopped = true;
  private backoff = 1000;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private consecutiveTimeouts = 0;

  constructor(opts: MdcClientOptions) {
    super();
    this.opts = opts;
    this.host = opts.host;
    this.port = opts.port ?? 1515;
    this.displayId = opts.displayId ?? 0;
    this.timeoutMs = opts.timeoutMs ?? 2500;
  }

  get online(): boolean {
    return this.connected;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.teardown(new MdcError('closed', 'MDC client stopped'));
  }

  /** Read a value. Resolves with the response values (after rcmd, and after subcmd if any). */
  get(cmd: number, opts: RequestOptions = {}): Promise<number[]> {
    return this.request(cmd, [], opts);
  }

  set(cmd: number, data: number[], opts: RequestOptions = {}): Promise<number[]> {
    return this.request(cmd, data, opts);
  }

  request(cmd: number, data: number[], opts: RequestOptions = {}): Promise<number[]> {
    if (!this.connected) return Promise.reject(new MdcError('offline', `MDC offline (${this.host}:${this.port})`));
    return new Promise((resolve, reject) => {
      const coalesceKey = opts.coalesce && data.length ? `${cmd}:${opts.subcmd ?? ''}` : undefined;
      if (coalesceKey) {
        const queued = this.queue.find((j) => j.coalesceKey === coalesceKey);
        if (queued) {
          queued.data = data;
          queued.resolvers.push({ resolve, reject });
          return;
        }
      }
      this.queue.push({ cmd, data, subcmd: opts.subcmd, coalesceKey, timeoutMs: opts.timeoutMs, resolvers: [{ resolve, reject }] });
      this.pump();
    });
  }

  private log(level: 'debug' | 'info' | 'warn' | 'error', msg: string, data?: Record<string, unknown>): void {
    this.opts.log?.(level, msg, data);
  }

  private connect(): void {
    if (this.stopped) return;
    this.parser.reset();
    const onConnected = (sock: net.Socket) => {
      this.socket = sock;
      sock.setNoDelay(true);
      sock.setKeepAlive(true, 10_000);
      this.connected = true;
      this.backoff = 1000;
      this.consecutiveTimeouts = 0;
      this.log('info', 'MDC connected', { host: this.host, port: this.port });
      sock.on('data', (chunk: Buffer) => this.onData(chunk));
      this.emit('online');
      this.pump();
    };

    const sock: net.Socket = this.opts.tls
      ? tls.connect({ host: this.host, port: this.port, rejectUnauthorized: false })
      : net.connect({ host: this.host, port: this.port });
    sock.setTimeout(5000);
    sock.once('timeout', () => sock.destroy(new Error('connect timeout')));
    sock.on('error', (err) => this.log('debug', 'MDC socket error', { error: err.message }));
    sock.once('close', () => {
      const wasOnline = this.connected;
      this.socket = null;
      this.teardown(new MdcError('closed', 'MDC connection closed'));
      if (wasOnline) this.emit('offline');
      this.scheduleReconnect();
    });
    sock.once(this.opts.tls ? 'secureConnect' : 'connect', () => {
      sock.setTimeout(0);
      if (this.opts.tls) this.handshakePin(sock).then(() => onConnected(sock), (err) => sock.destroy(err));
      else onConnected(sock);
    });
  }

  private handshakePin(sock: net.Socket): Promise<void> {
    return new Promise((resolve, reject) => {
      let stage = 0;
      let buf = '';
      const timer = setTimeout(() => reject(new MdcError('auth', 'MDC TLS handshake timeout')), 5000);
      const onData = (chunk: Buffer) => {
        buf += chunk.toString('latin1');
        if (stage === 0 && buf.includes('MDCSTART<<TLS>>')) {
          stage = 1;
          buf = '';
          sock.write(String(this.opts.pin ?? '0000'));
        } else if (stage === 1 && buf.includes('MDCAUTH<<')) {
          clearTimeout(timer);
          sock.off('data', onData);
          if (buf.includes('PASS')) resolve();
          else reject(new MdcError('auth', 'MDC PIN rejected'));
        }
      };
      sock.on('data', onData);
    });
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const delay = this.backoff;
    this.backoff = Math.min(this.backoff * 2, 15_000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private teardown(err: Error): void {
    this.connected = false;
    if (this.inflight) {
      clearTimeout(this.inflight.timer);
      for (const r of this.inflight.job.resolvers) r.reject(err);
      this.inflight = null;
    }
    for (const job of this.queue.splice(0)) for (const r of job.resolvers) r.reject(err);
    if (this.socket) {
      this.socket.removeAllListeners('data');
      this.socket.destroy();
      this.socket = null;
    }
  }

  private pump(): void {
    if (this.inflight || !this.connected || !this.socket) return;
    const job = this.queue.shift();
    if (!job) return;
    const payload = job.subcmd !== undefined ? [job.subcmd, ...job.data] : job.data;
    const frame = encodeFrame(job.cmd, this.displayId, payload);
    const timer = setTimeout(() => this.onTimeout(), job.timeoutMs ?? this.timeoutMs);
    this.inflight = { job, timer };
    this.emit('traffic', 'tx', frame);
    this.log('debug', 'MDC tx', { frame: hex(frame) });
    this.socket.write(frame);
  }

  private onTimeout(): void {
    const cur = this.inflight;
    if (!cur) return;
    this.inflight = null;
    this.consecutiveTimeouts++;
    const err = new MdcError('timeout', `MDC timeout for cmd 0x${cur.job.cmd.toString(16)}`);
    for (const r of cur.job.resolvers) r.reject(err);
    if (this.consecutiveTimeouts >= 3) {
      this.log('warn', 'MDC: 3 timeouts in a row, reconnecting');
      this.socket?.destroy();
      return;
    }
    this.pump();
  }

  private onData(chunk: Buffer): void {
    this.emit('traffic', 'rx', chunk);
    for (const frame of this.parser.push(chunk)) {
      const res = toResponse(frame);
      const cur = this.inflight;
      if (!res || !cur) {
        this.log('debug', 'MDC unexpected frame', { cmd: frame.cmd, data: hex(frame.data) });
        continue;
      }
      if (res.rcmd !== cur.job.cmd) {
        this.log('debug', 'MDC response for other command', { expected: cur.job.cmd, got: res.rcmd });
        continue;
      }
      clearTimeout(cur.timer);
      this.inflight = null;
      this.consecutiveTimeouts = 0;
      let values = res.values;
      if (cur.job.subcmd !== undefined && values[0] === cur.job.subcmd) values = values.slice(1);
      if (res.ack) {
        for (const r of cur.job.resolvers) r.resolve(values);
      } else {
        const code = values[0] ?? -1;
        const err = new MdcError('nak', `MDC NAK for cmd 0x${cur.job.cmd.toString(16)} (error ${code})`, code);
        for (const r of cur.job.resolvers) r.reject(err);
      }
      this.pump();
    }
  }
}

/** Decodes an ASCII string response (serial number, model name, software version). */
export function asciiValue(values: number[]): string {
  return String.fromCharCode(...values.filter((b) => b >= 0x20 && b < 0x7f)).trim();
}
