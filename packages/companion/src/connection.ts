// The link to the TV agent: an outgoing WebSocket (no firewall rule needed on this PC),
// reconnecting with back-off. On connect it introduces itself, sends the scanned
// library and keeps the agent posted on which games run; the agent asks it to rescan,
// launch, quit or list a folder.

import os from 'node:os';
import type { BrowseEntry, CompanionCommand, CompanionMessage, CompanionNic, LaptopDisplay, LaunchSpec, RunningGame } from '@tvos/shared';
import type { ScanResult } from './scan/index';
import type { Launched } from './launch';
import type { Proc } from './running';
import { matchRunning } from './running';
import type { Logger } from './log';

export const VERSION = '0.1.0';

export interface CompanionDeps {
  scan(): Promise<ScanResult>;
  launch(spec: LaunchSpec, display: LaptopDisplay): Promise<Launched>;
  focus(processNames: string[]): void;
  quit(pid: number): Promise<void>;
  processes(): Promise<Proc[]>;
  browse(path: string): BrowseEntry[];
  nics(): Promise<CompanionNic[]>;
  log: Logger;
}

export interface CompanionOptions {
  tv: string;
  token: string;
  name: string;
  deps: CompanionDeps;
  /** How often the running games are checked while connected. */
  runningMs?: number;
  rescanMs?: number;
  /** The TV doesn't know this pairing (unpaired, or another PC paired since). Default: try again in 5 minutes. */
  onUnpaired?: () => void;
}

/** Close code the agent uses for an unknown token: pair again. */
export const CLOSE_UNPAIRED = 4401;
/** Another companion took over with the same token. */
export const CLOSE_REPLACED = 4409;

export class Companion {
  private ws: WebSocket | null = null;
  private stopped = false;
  private backoff = 1000;
  private lastHeard = 0;
  private timers: ReturnType<typeof setInterval>[] = [];
  private retry: ReturnType<typeof setTimeout> | null = null;
  private watch: { id: string; names: string[] }[] = [];
  private running: RunningGame[] = [];
  private runningSent = '';
  private launched = new Map<string, number>();
  private scanning: Promise<ScanResult> | null = null;
  /** Resolves once the first connection is up (tests). */
  readonly connected: Promise<void>;
  private onConnected!: () => void;

  constructor(private opts: CompanionOptions) {
    this.connected = new Promise((r) => (this.onConnected = r));
  }

  private get log(): Logger {
    return this.opts.deps.log;
  }

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    this.clearTimers();
    this.ws?.close(1000);
    this.ws = null;
  }

  private clearTimers(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  private url(): string {
    return `${this.opts.tv.replace(/\/+$/, '').replace(/^http/i, 'ws')}/ws/companion?token=${encodeURIComponent(this.opts.token)}`;
  }

  private connect(): void {
    if (this.stopped) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url());
    } catch (e) {
      this.log.error('Bad TV address', { tv: this.opts.tv, error: (e as Error).message });
      return this.reconnect(60_000);
    }
    this.ws = ws;
    ws.onopen = () => {
      this.backoff = 1000;
      this.lastHeard = Date.now();
      this.log.info('Connected to the TV', { tv: this.opts.tv });
      void this.onOpen();
    };
    ws.onmessage = (ev) => {
      this.lastHeard = Date.now();
      void this.onMessage(String(ev.data));
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearTimers();
      if (ev.code === CLOSE_UNPAIRED) {
        this.log.error('The TV does not know this PC (unpaired?). Pair again: Advanced Settings → Gaming → Pair the gaming PC.');
        if (this.opts.onUnpaired) return this.opts.onUnpaired();
        return this.reconnect(5 * 60_000);
      }
      if (ev.code === CLOSE_REPLACED) {
        this.log.warn('Another companion with the same pairing connected; this one waits');
        return this.reconnect(5 * 60_000);
      }
      this.reconnect();
    };
    ws.onerror = () => undefined; // a close event follows
  }

  private reconnect(ms?: number): void {
    if (this.stopped) return;
    const wait = ms ?? this.backoff;
    this.backoff = Math.min(this.backoff * 2, 30_000);
    if (this.retry) clearTimeout(this.retry);
    this.retry = setTimeout(() => this.connect(), wait);
  }

  private send(msg: CompanionMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private async onOpen(): Promise<void> {
    const { deps } = this.opts;
    this.runningSent = '';
    this.send({ t: 'hello', name: this.opts.name, hostname: os.hostname(), version: VERSION, nics: await deps.nics().catch(() => []) });
    this.onConnected();
    this.timers.push(
      setInterval(() => {
        // The agent answers pings; silence means a dead link (the TV PC slept, the Wi-Fi dropped).
        if (Date.now() - this.lastHeard > 70_000) this.ws?.close(4000);
        else this.send({ t: 'ping' });
      }, 25_000),
      setInterval(() => void this.pollRunning(), this.opts.runningMs ?? 4000),
      setInterval(() => void this.sendScan(), this.opts.rescanMs ?? 30 * 60_000),
    );
    await this.sendScan();
    await this.pollRunning();
  }

  private async sendScan(): Promise<ScanResult> {
    if (!this.scanning) {
      this.scanning = this.opts.deps
        .scan()
        .then((r) => {
          this.log.info('Scanned games', { count: r.games.length, errors: r.errors.length });
          for (const e of r.errors) this.log.warn(e);
          this.send({ t: 'games', games: r.games, scannedAt: r.scannedAt, errors: r.errors });
          return r;
        })
        .finally(() => (this.scanning = null));
    }
    return this.scanning;
  }

  private async pollRunning(): Promise<void> {
    if (!this.ws || !this.watch.length) {
      this.running = [];
    } else {
      this.running = matchRunning(await this.opts.deps.processes(), this.watch);
    }
    const sig = JSON.stringify(this.running);
    if (sig !== this.runningSent && this.ws) {
      this.runningSent = sig;
      this.send({ t: 'running', games: this.running });
    }
  }

  private async onMessage(raw: string): Promise<void> {
    let msg: CompanionCommand;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.t === 'pong') return;
    if (msg.t === 'watch') {
      this.watch = Array.isArray(msg.games) ? msg.games : [];
      this.runningSent = '';
      return void this.pollRunning();
    }
    const id = msg.id;
    try {
      const data = await this.handle(msg);
      this.send({ t: 'reply', id, ok: true, data });
    } catch (e) {
      this.log.warn('Command failed', { t: msg.t, error: (e as Error).message });
      this.send({ t: 'reply', id, ok: false, error: (e as Error).message });
    }
  }

  private async handle(msg: Exclude<CompanionCommand, { t: 'pong' } | { t: 'watch' }>): Promise<unknown> {
    const { deps } = this.opts;
    switch (msg.t) {
      case 'scan': {
        const r = await this.sendScan();
        return { count: r.games.length };
      }
      case 'launch': {
        this.log.info('Starting game', { game: msg.name, mode: msg.spec.mode, target: msg.spec.mode === 'exe' ? msg.spec.exe : msg.spec.uri });
        const r = await deps.launch(msg.spec, msg.display);
        if (r.pid) this.launched.set(msg.gameId, r.pid);
        if (msg.focus?.length) deps.focus(msg.focus);
        setTimeout(() => void this.pollRunning(), 1500);
        return r;
      }
      case 'quit': {
        const pid = this.running.find((g) => g.id === msg.gameId)?.pid ?? this.launched.get(msg.gameId);
        if (!pid) throw new Error('That game is not running');
        this.log.info('Quitting game', { id: msg.gameId, pid });
        await deps.quit(pid);
        this.launched.delete(msg.gameId);
        setTimeout(() => void this.pollRunning(), 800);
        return { pid };
      }
      case 'browse':
        return { path: msg.path, entries: deps.browse(String(msg.path ?? '')) };
    }
  }
}
