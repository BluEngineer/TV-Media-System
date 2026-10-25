// Gaming laptop over HDMI. A companion program on that PC connects here (/ws/companion),
// reports its installed games and what runs, and starts games on request. Play wakes the
// laptop when needed (Wake-on-LAN), has the companion start the game's own exe, then shows
// the laptop's input on the panel (HDMI 2). When the companion runs on this very PC (one PC
// for TV and games), the game is raised over the TV window instead. Moonlight streaming
// (games.ts) is a separate path and keeps working next to this.

import crypto from 'node:crypto';
import os from 'node:os';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  allowedGameUri,
  STORE_NAMES,
  processNamesFor,
  resolveLaunch,
  winBasename,
  winDirname,
  type BrowseEntry,
  type CompanionCommand,
  type CompanionMessage,
  type GameArtKind,
  type GameArtOptions,
  type GameEdit,
  type GameTile,
  type GamingLaunch,
  type LaunchSpec,
  type RunningGame,
  type ScannedGame,
} from '@tvos/shared';
import type { Ctx } from '../ctx';
import type { GamingHost } from '../config/schema';
import { createLog, errMsg } from '../log';
import { tokenFromRequest } from '../server/http-auth';
import { parseMac, sendWake } from './wol';
import { bringToTv, findWindow } from '../win/windows';
import { findDescription } from './gamedesc';
import { listDisplays, monitorDevice, setPrimaryDisplay } from '../win/displays';

const log = createLog('gaming');

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Close codes the companion understands. */
export const CLOSE_UNPAIRED = 4401;
export const CLOSE_REPLACED = 4409;

/** Art cache id of a game ("steam:1091500" → "game-steam_1091500"). */
export function artIdFor(gameId: string): string {
  return `game-${gameId.replace(/[^a-z0-9_-]/gi, '_')}`;
}

/** A game record from the companion, trimmed to what we expect (it is another PC's data). */
export function cleanGame(raw: unknown): ScannedGame | null {
  const g = raw as Partial<ScannedGame> | null;
  if (!g || typeof g !== 'object') return null;
  const s = (v: unknown, max = 600) => (typeof v === 'string' ? v.slice(0, max) : '');
  const id = s(g.id, 200);
  if (!/^(steam|gog|epic|battlenet):[\w.:@+-]+$/.test(id)) return null;
  const store = id.split(':')[0] as ScannedGame['store'];
  const exe = s(g.exe) || null;
  return {
    id,
    store,
    storeId: s(g.storeId, 200) || id.slice(store.length + 1),
    name: s(g.name, 200).trim() || id,
    installDir: s(g.installDir),
    exe: exe && /\.exe$/i.test(exe) ? exe : null,
    args: s(g.args, 2000),
    cwd: s(g.cwd) || null,
    candidates: (Array.isArray(g.candidates) ? g.candidates : []).map((c) => s(c)).filter((c) => /\.exe$/i.test(c)).slice(0, 20),
    uri: g.uri && allowedGameUri(s(g.uri)) ? s(g.uri) : null,
    storeLaunch: g.storeLaunch && /\.exe$/i.test(s(g.storeLaunch.exe)) ? { exe: s(g.storeLaunch.exe), args: s(g.storeLaunch.args, 300) } : null,
    defaultMode: g.defaultMode === 'uri' || g.defaultMode === 'store' ? g.defaultMode : 'exe',
    processNames: (Array.isArray(g.processNames) ? g.processNames : []).map((n) => s(n, 200).toLowerCase()).filter((n) => n.endsWith('.exe')).slice(0, 10),
  };
}

function isLocalAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  const a = addr.replace(/^::ffff:/, '');
  if (a === '127.0.0.1' || a === '::1') return true;
  return Object.values(os.networkInterfaces()).some((list) => list?.some((x) => x.address === a));
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export interface GameAdminRow {
  game: ScannedGame;
  edit: GameEdit;
  name: string;
  hidden: boolean;
  launch: LaunchSpec | null;
  artId: string;
  art: ReturnType<Ctx['art']['artFor']>;
  lastPlayed: number | null;
  running: boolean;
  /** The description found on Steam or Wikipedia (the owner's own is in edit). */
  description: string | null;
}

/** How a game starts, for the TV: through which store app, or which exe directly. */
export function launchLabel(game: ScannedGame, spec: LaunchSpec | null): string {
  if (!spec) return 'Nothing to start yet: choose its exe in Advanced Settings';
  if (spec.mode === 'uri') {
    if (spec.uri.startsWith('steam:')) return 'Starts through Steam';
    if (spec.uri.startsWith('com.epicgames.launcher:')) return 'Starts through the Epic Games launcher';
    if (spec.uri.startsWith('goggalaxy:')) return 'Starts through GOG Galaxy';
    return 'Starts through its store app';
  }
  if (game.storeLaunch && spec.exe === game.storeLaunch.exe) return `Starts through ${STORE_NAMES[game.store]}`;
  return `Starts ${winBasename(spec.exe)} directly`;
}

export class GamingService {
  private wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  private ws: WebSocket | null = null;
  private alive = false;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private code: { code: string; expiresAt: number; tries: number } | null = null;
  private running: RunningGame[] = [];
  /** When each running game was first seen, for "back to the TV when it closes". */
  private runningSince = new Map<string, number>();
  private local = false;
  private wakingUntil = 0;
  private scanning = false;
  private onlineWaiters = new Set<() => void>();
  private timers: NodeJS.Timeout[] = [];
  private launchClear: NodeJS.Timeout | null = null;
  private artQueue: { id: string; force: boolean }[] = [];
  private artBusy = false;
  private lastSeenSaved = 0;

  constructor(
    private ctx: Ctx,
    /** Description lookup (Steam, Wikipedia); tests pass their own. */
    private describe: typeof findDescription = findDescription,
  ) {}

  private get store() {
    return this.ctx.gamingStore;
  }

  get online(): boolean {
    return !!this.ws;
  }

  /** The companion runs on this PC. */
  get isLocal(): boolean {
    return this.local;
  }

  start(): void {
    this.publish();
    this.queueMissingArt();
    this.queueDescriptions();
    // Restarted while the TV was the main display for a game: put it back once it's clear no game runs.
    if (this.store.get().restoreMain) {
      setTimeout(() => {
        if (!this.running.length) this.restoreMain('no game running after a restart');
      }, 60_000).unref();
    }
    this.store.on('change', () => this.publish()); // also after a backup restore
    let lastCfg = JSON.stringify(this.ctx.config.get().gaming);
    this.ctx.config.on('change', (c) => {
      const now = JSON.stringify(c.gaming);
      if (now !== lastCfg) {
        lastCfg = now;
        this.publish();
      }
    });
    this.timers.push(
      setInterval(() => this.heartbeat(), 15_000),
      // Art for games that had none (a SteamGridDB key added later, a retry after a week).
      setInterval(() => this.queueMissingArt(), 30 * 60_000),
      setInterval(() => this.queueDescriptions(), 6 * 3600_000),
    );
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.ws?.close(1001);
  }

  // ───── Pairing ─────

  /** A 6-digit code for the companion's installer, valid 10 minutes. */
  createCode(): { code: string; expiresAt: number } {
    this.code = { code: String(crypto.randomInt(0, 1_000_000)).padStart(6, '0'), expiresAt: Date.now() + 10 * 60_000, tries: 0 };
    return { code: this.code.code, expiresAt: this.code.expiresAt };
  }

  redeem(code: string, name: string, hostname: string): { token: string } | null {
    const c = this.code;
    if (!c || c.expiresAt < Date.now()) return null;
    if (String(code).trim() !== c.code) {
      if (++c.tries >= 10) this.code = null; // no guessing through a million codes
      return null;
    }
    this.code = null;
    const token = crypto.randomBytes(32).toString('base64url');
    const host: GamingHost = {
      name: (name || hostname || 'Gaming PC').slice(0, 40),
      hostname: String(hostname ?? '').slice(0, 80),
      tokenHash: sha(token),
      pairedAt: Date.now(),
      lastSeen: null,
      address: null,
      version: null,
      nics: [],
    };
    this.ws?.close(CLOSE_UNPAIRED, 'Another PC was paired');
    this.store.update((f) => {
      f.host = host;
    });
    log.info('Gaming PC paired', { name: host.name, hostname: host.hostname });
    this.publish();
    return { token };
  }

  unpair(): void {
    this.ws?.close(CLOSE_UNPAIRED, 'Unpaired');
    this.ws = null;
    this.store.update((f) => {
      f.host = null;
    });
    log.info('Gaming PC unpaired');
    this.publish();
  }

  // ───── Connection ─────

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      const host = this.store.get().host;
      const t = tokenFromRequest(req);
      // Accept, then close with a code the companion understands (an HTTP 401 looks like a network error to it).
      if (!host || !t || sha(t) !== host.tokenHash) {
        ws.close(CLOSE_UNPAIRED, 'Not paired');
        return;
      }
      this.attach(ws, req.socket.remoteAddress);
    });
  }

  private attach(ws: WebSocket, address: string | undefined): void {
    if (this.ws) this.ws.close(CLOSE_REPLACED, 'Replaced by a newer connection');
    this.ws = ws;
    this.alive = true;
    this.local = isLocalAddress(address);
    const addr = (address ?? '').replace(/^::ffff:/, '') || null;
    this.store.update((f) => {
      if (f.host) {
        f.host.address = addr;
        f.host.lastSeen = Date.now();
      }
    });
    this.lastSeenSaved = Date.now();
    log.info('Gaming PC connected', { address: addr, local: this.local });
    ws.on('pong', () => (this.alive = true));
    ws.on('message', (raw) => this.onMessage(ws, raw.toString()));
    ws.on('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      for (const [id, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error('The gaming PC disconnected'));
        this.pending.delete(id);
      }
      this.running = [];
      this.runningSince.clear();
      this.scanning = false;
      log.info('Gaming PC disconnected');
      this.publish();
    });
    ws.on('error', () => undefined);
    this.sendWatch();
    for (const w of this.onlineWaiters) w();
    this.onlineWaiters.clear();
    this.wakingUntil = 0;
    this.publish();
  }

  private heartbeat(): void {
    const ws = this.ws;
    if (!ws) return;
    if (!this.alive) {
      ws.terminate();
      return;
    }
    this.alive = false;
    ws.ping();
  }

  private send(cmd: CompanionCommand): void {
    const ws = this.ws;
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(cmd));
  }

  private request<T>(cmd: DistributiveOmit<Exclude<CompanionCommand, { t: 'watch' } | { t: 'pong' }>, 'id'>, timeoutMs: number): Promise<T> {
    if (!this.ws) return Promise.reject(new Error('The gaming PC is offline'));
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('The gaming PC did not answer'));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.send({ ...cmd, id } as CompanionCommand);
    });
  }

  private onMessage(ws: WebSocket, raw: string): void {
    if (ws !== this.ws) return;
    let msg: CompanionMessage;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    this.alive = true;
    switch (msg.t) {
      case 'ping':
        this.send({ t: 'pong' });
        if (Date.now() - this.lastSeenSaved > 5 * 60_000) {
          this.lastSeenSaved = Date.now();
          this.store.update((f) => {
            if (f.host) f.host.lastSeen = Date.now();
          });
        }
        return;
      case 'hello': {
        const nics = (Array.isArray(msg.nics) ? msg.nics : [])
          .filter((n) => n && parseMac(String(n.mac)))
          .slice(0, 12)
          .map((n) => ({ name: String(n.name).slice(0, 80), mac: String(n.mac).toLowerCase(), address: String(n.address).slice(0, 60), primary: !!n.primary }));
        if (String(msg.hostname ?? '').toLowerCase() === os.hostname().toLowerCase()) this.local = true;
        this.store.update((f) => {
          if (!f.host) return;
          f.host.name = String(msg.name || f.host.name).slice(0, 40);
          f.host.hostname = String(msg.hostname ?? f.host.hostname).slice(0, 80);
          f.host.version = String(msg.version ?? '').slice(0, 20) || null;
          if (nics.length) f.host.nics = nics;
          f.host.lastSeen = Date.now();
        });
        log.info('Gaming PC says hello', { name: msg.name, hostname: msg.hostname, version: msg.version, local: this.local });
        this.publish();
        return;
      }
      case 'games': {
        const cleaned = (Array.isArray(msg.games) ? msg.games : []).slice(0, 3000).map(cleanGame).filter((g): g is ScannedGame => !!g);
        const games = [...new Map(cleaned.map((g) => [g.id, g])).values()]; // an older companion may send a game twice
        const errors = (Array.isArray(msg.errors) ? msg.errors : []).slice(0, 50).map((e) => String(e).slice(0, 300));
        this.store.update((f) => {
          f.scanned = games;
          f.scannedAt = Date.now();
          f.scanErrors = errors;
        });
        log.info('Game library from the gaming PC', { count: games.length, errors: errors.length });
        this.scanning = false;
        this.publish();
        this.sendWatch();
        this.queueMissingArt();
        this.queueDescriptions();
        return;
      }
      case 'running':
        return this.onRunning((Array.isArray(msg.games) ? msg.games : []).filter((g) => g && typeof g.id === 'string'));
      case 'reply': {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.ok) p.resolve(msg.data);
        else p.reject(new Error(msg.error ?? 'The gaming PC refused'));
        return;
      }
    }
  }

  private onRunning(list: RunningGame[]): void {
    const now = Date.now();
    const before = this.running;
    this.running = list;
    for (const g of list) if (!this.runningSince.has(g.id)) this.runningSince.set(g.id, now);
    for (const g of before) {
      if (list.some((x) => x.id === g.id)) continue;
      const since = this.runningSince.get(g.id) ?? now;
      this.runningSince.delete(g.id);
      log.info('Game closed', { id: g.id, ranSec: Math.round((now - since) / 1000) });
      if (!list.length) this.restoreMain('the game closed');
      if (!list.length && now - since > 10_000) void this.afterGame().catch((e) => log.warn('Back to the TV failed', { error: errMsg(e) }));
    }
    this.publish();
  }

  /** The TV's screen as Windows' main display (this PC only, with more than one screen). */
  private async makeTvMain(): Promise<void> {
    const tv = monitorDevice(this.ctx.shell.hwnd);
    const screens = listDisplays();
    const main = screens.find((d) => d.primary)?.device;
    if (!tv || screens.length < 2 || !main || main.toLowerCase() === tv.toLowerCase()) return;
    try {
      setPrimaryDisplay(tv);
    } catch (e) {
      log.warn('Could not make the TV the main display', { tv, error: errMsg(e) });
      return;
    }
    log.info('The TV is the main display while the game runs', { tv, was: main });
    if (!this.store.get().restoreMain) {
      this.store.update((f) => {
        f.restoreMain = main;
      });
    }
    // No game seen within 3 minutes: it didn't start, so the screens go back.
    const at = Date.now();
    setTimeout(() => {
      const seen = [...this.runningSince.values()].some((t) => t >= at - 5000);
      if (!seen && !this.running.length) this.restoreMain('no game appeared');
    }, 180_000).unref();
    await sleep(1500); // let Windows settle the screens before the game picks one
  }

  /** Puts back the main display the TV took over for a game. */
  private restoreMain(why: string): void {
    const prev = this.store.get().restoreMain;
    if (!prev) return;
    this.store.update((f) => {
      f.restoreMain = null;
    });
    try {
      if (listDisplays().some((d) => d.device.toLowerCase() === prev.toLowerCase())) setPrimaryDisplay(prev);
      log.info('Main display back', { display: prev, why });
    } catch (e) {
      log.warn('Could not put the main display back', { display: prev, error: errMsg(e) });
    }
  }

  /** The last game closed: back to the TV, if the owner wants that. */
  private async afterGame(): Promise<void> {
    const cfg = this.ctx.config.get().gaming;
    if (!cfg.returnOnExit) return;
    if (this.local) {
      if (cfg.input !== 'game') this.ctx.tv.focusLauncher();
    } else if (cfg.input !== 'none' && this.ctx.hub.s.panel.input === 'game' && this.ctx.panel.online) {
      log.info('Game closed: back to the media PC');
      await this.ctx.panel.setInput('media');
    }
  }

  private sendWatch(): void {
    const f = this.store.get();
    this.send({ t: 'watch', games: this.library().map((g) => ({ id: g.id, names: processNamesFor(g, f.edits[g.id]) })) });
  }

  // ───── Library ─────

  library(): ScannedGame[] {
    const f = this.store.get();
    return [...f.scanned, ...f.manual];
  }

  find(id: string): ScannedGame | undefined {
    return this.library().find((g) => g.id === id);
  }

  private displayName(g: ScannedGame): string {
    return this.store.get().edits[g.id]?.name?.trim() || g.name;
  }

  publish(): void {
    const f = this.store.get();
    const cfg = this.ctx.config.get().gaming;
    const runningIds = new Set(this.running.map((r) => r.id));
    const tiles: GameTile[] = this.library()
      .filter((g) => !f.edits[g.id]?.hidden)
      .map((g) => ({
        id: g.id,
        name: this.displayName(g),
        store: g.store,
        art: this.ctx.art.artFor(artIdFor(g.id)),
        running: runningIds.has(g.id),
        lastPlayed: f.played[g.id] ?? null,
        playable: !!resolveLaunch(g, f.edits[g.id]),
        description: f.edits[g.id]?.description || f.descriptions[g.id]?.text || null,
        launchLabel: launchLabel(g, resolveLaunch(g, f.edits[g.id])),
      }))
      .sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) || a.name.localeCompare(b.name));
    const status = !f.host ? 'unpaired' : this.ws ? 'online' : Date.now() < this.wakingUntil ? 'waking' : 'offline';
    this.ctx.hub.update((s) => {
      s.gaming.host = {
        status,
        name: f.host?.name ?? null,
        local: !!f.host && this.local,
        // A companion on this PC is never asleep while the agent runs.
        canWake: !!f.host && !(this.ws && this.local) && cfg.wakeOnLan && !!this.wakeMac(),
        lastSeen: this.ws ? Date.now() : (f.host?.lastSeen ?? null),
        scanning: this.scanning,
        version: f.host?.version ?? null,
      };
      s.gaming.games = tiles;
      s.gaming.running = [...runningIds];
    });
  }

  /** Everything Advanced Settings shows per game. */
  list(): GameAdminRow[] {
    const f = this.store.get();
    const runningIds = new Set(this.running.map((r) => r.id));
    return this.library().map((g) => {
      const edit = f.edits[g.id] ?? {};
      const artId = artIdFor(g.id);
      return {
        game: g,
        edit,
        name: this.displayName(g),
        hidden: !!edit.hidden,
        launch: resolveLaunch(g, edit),
        artId,
        art: this.ctx.art.artFor(artId),
        lastPlayed: f.played[g.id] ?? null,
        running: runningIds.has(g.id),
        description: f.descriptions[g.id]?.text || null,
      };
    });
  }

  setEdit(id: string, edit: GameEdit): void {
    if (!this.find(id)) throw new Error('Unknown game');
    const clean: GameEdit = {};
    if (typeof edit.name === 'string' && edit.name.trim()) clean.name = edit.name.trim().slice(0, 120);
    if (edit.hidden) clean.hidden = true;
    if (typeof edit.artQuery === 'string' && edit.artQuery.trim()) clean.artQuery = edit.artQuery.trim().slice(0, 120);
    if (typeof edit.description === 'string' && edit.description.trim()) clean.description = edit.description.trim().slice(0, 600);
    const l = edit.launch;
    if (l && (l.mode === 'exe' || l.mode === 'uri')) {
      if (l.mode === 'uri' && l.uri && !allowedGameUri(l.uri)) throw new Error('Only game store links (steam://, com.epicgames.launcher://, …)');
      if (l.mode === 'exe' && l.exe && !/\.exe$/i.test(l.exe.trim())) throw new Error('The program must be an .exe');
      clean.launch = {
        mode: l.mode,
        ...(l.exe?.trim() ? { exe: l.exe.trim() } : {}),
        ...(typeof l.args === 'string' ? { args: l.args.slice(0, 2000) } : {}),
        ...(l.cwd?.trim() ? { cwd: l.cwd.trim() } : {}),
        ...(l.uri?.trim() ? { uri: l.uri.trim() } : {}),
      };
    }
    const prev = this.store.get().edits[id];
    const prevQuery = prev?.artQuery;
    // The SteamGridDB match picked in a chooser stays unless this edit sets it (null or 0 forgets it).
    const pinned = edit.artGameId !== undefined ? edit.artGameId : prev?.artGameId;
    if (pinned && Number.isInteger(pinned) && clean.artQuery === prevQuery) clean.artGameId = pinned;
    this.store.update((f) => {
      if (Object.keys(clean).length) f.edits[id] = clean;
      else delete f.edits[id];
    });
    this.publish();
    this.sendWatch();
    if (clean.artQuery && clean.artQuery !== prevQuery) this.fetchArt(id, true);
  }

  /** "Add a game by hand": an exe on the laptop (or a store link). */
  addManual(input: { name: string; exe: string; args?: string; cwd?: string }): ScannedGame {
    const target = String(input.exe ?? '').trim().replace(/^"|"$/g, '');
    const uri = allowedGameUri(target) ? target : null;
    if (!uri && !/^[a-z]:\\.+\.exe$/i.test(target)) throw new Error('Give the full path of the game’s .exe on the gaming PC (C:\\…\\game.exe) or a store link');
    const name = String(input.name ?? '').trim() || (uri ? 'Game' : winBasename(target).replace(/\.exe$/i, ''));
    const game: ScannedGame = {
      id: `manual:${crypto.randomBytes(4).toString('hex')}`,
      store: 'manual',
      storeId: '',
      name: name.slice(0, 120),
      installDir: uri ? '' : winDirname(target),
      exe: uri ? null : target,
      args: String(input.args ?? '').slice(0, 2000),
      cwd: input.cwd?.trim() || (uri ? null : winDirname(target)),
      candidates: uri ? [] : [target],
      uri,
      defaultMode: uri ? 'uri' : 'exe',
      processNames: uri ? [] : [winBasename(target).toLowerCase()],
    };
    this.store.update((f) => {
      f.manual.push(game);
    });
    log.info('Game added by hand', { name: game.name, exe: game.exe ?? game.uri });
    this.publish();
    this.sendWatch();
    this.fetchArt(game.id, false);
    return game;
  }

  removeManual(id: string): void {
    if (!id.startsWith('manual:')) throw new Error('Scanned games can only be hidden');
    this.store.update((f) => {
      f.manual = f.manual.filter((g) => g.id !== id);
      delete f.edits[id];
      delete f.played[id];
    });
    this.ctx.art.clear(artIdFor(id));
    this.publish();
  }

  // ───── Commands ─────

  async rescan(): Promise<number> {
    this.scanning = true;
    this.publish();
    try {
      const r = await this.request<{ count: number }>({ t: 'scan' }, 180_000);
      return r.count;
    } finally {
      this.scanning = false;
      this.publish();
    }
  }

  async browse(path: string): Promise<{ path: string; entries: BrowseEntry[] }> {
    return this.request({ t: 'browse', path }, 15_000);
  }

  async quit(gameId: string): Promise<void> {
    await this.request({ t: 'quit', gameId }, 15_000);
  }

  private wakeMac(): string | null {
    const cfg = this.ctx.config.get().gaming;
    if (cfg.mac.trim() && parseMac(cfg.mac)) return cfg.mac.trim();
    const nics = this.store.get().host?.nics ?? [];
    return (nics.find((n) => n.primary) ?? nics[0])?.mac ?? null;
  }

  async wake(): Promise<void> {
    const mac = this.wakeMac();
    if (!mac) throw new Error('No MAC address known for the gaming PC yet: it is reported once the companion has connected');
    const targets = await sendWake(mac);
    const waitSec = this.ctx.config.get().gaming.wakeWaitSec;
    log.info('Wake-on-LAN sent', { mac, targets });
    if (!this.ws) {
      this.wakingUntil = Date.now() + waitSec * 1000;
      setTimeout(() => this.publish(), waitSec * 1000 + 200).unref();
      this.publish();
    }
  }

  private waitOnline(ms: number): Promise<void> {
    if (this.ws) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.onlineWaiters.delete(done);
        reject(new Error('timeout'));
      }, ms);
      this.onlineWaiters.add(done);
    });
  }

  private setLaunch(gameId: string, name: string, stage: GamingLaunch['stage'], message: string): void {
    if (this.launchClear) clearTimeout(this.launchClear);
    this.launchClear = null;
    this.ctx.hub.update((s) => {
      s.gaming.launch = { gameId, name, stage, message, at: Date.now() };
    });
    if (stage === 'started' || stage === 'failed') {
      this.launchClear = setTimeout(() => {
        this.ctx.hub.update((s) => {
          s.gaming.launch = null;
        });
      }, stage === 'failed' ? 20_000 : 12_000);
      this.launchClear.unref();
    }
  }

  /** Play: wake → start on the laptop → show it (HDMI 2, or raised over the TV window on this PC). */
  async play(gameId: string): Promise<{ pid: number | null }> {
    const game = this.find(gameId);
    if (!game) throw new Error('Unknown game');
    const f = this.store.get();
    if (!f.host) throw new Error('Pair the gaming PC first: Advanced Settings → Gaming');
    const edit = f.edits[gameId];
    const name = this.displayName(game);
    const spec = resolveLaunch(game, edit);
    if (!spec) throw new Error(`Nothing to start for ${name}: choose its .exe in Advanced Settings → Gaming`);
    const cfg = this.ctx.config.get().gaming;
    const pc = f.host.name;
    try {
      await this.ctx.decor.stopDecor();
      if (!this.ws) {
        if (!cfg.wakeOnLan || !this.wakeMac()) throw new Error(`${pc} is offline`);
        this.setLaunch(gameId, name, 'waking', `Waking ${pc}…`);
        await this.wake();
        await this.waitOnline(cfg.wakeWaitSec * 1000).catch(() => {
          throw new Error(`${pc} did not come online within ${cfg.wakeWaitSec} s. Is it asleep with Wake-on-LAN on, and signed in?`);
        });
        await sleep(1500); // let the companion send its library and settle
      }
      const local = this.local;
      const names = processNamesFor(game, edit);
      const already = this.running.find((r) => r.id === gameId);
      let res: { pid: number | null; via: string };
      if (already) {
        // Already running: just show it.
        res = { pid: already.pid, via: 'running' };
      } else {
        this.setLaunch(gameId, name, 'starting', `Starting ${name}…`);
        log.info('Play', { id: gameId, name, mode: spec.mode, target: spec.mode === 'exe' ? spec.exe : spec.uri, local });
        // Games open on the main display: on this PC that is made the TV for as long as the game runs.
        if (local && cfg.tvMain && names.length) await this.makeTvMain();
        res = await this.request<{ pid: number | null; via: string }>(
          { t: 'launch', gameId, name, spec, focus: local ? null : names, display: local ? 'leave' : cfg.display },
          30_000,
        );
        this.store.update((x) => {
          x.played[gameId] = Date.now();
        });
      }
      this.publish();
      if (cfg.input === 'game' || (cfg.input === 'auto' && !local)) {
        this.setLaunch(gameId, name, 'switching', `Switching the TV to ${pc}…`);
        await this.showLaptop();
      } else if (local && cfg.input === 'auto') {
        void this.raiseLocal(res.pid, names);
      }
      const done = res.via === 'shell' ? `${name} asks for admin rights on ${pc}’s screen` : res.via === 'running' ? `Back to ${name}` : `${name} is starting`;
      this.setLaunch(gameId, name, 'started', done);
      return { pid: res.pid };
    } catch (e) {
      this.setLaunch(gameId, name, 'failed', errMsg(e));
      throw e;
    }
  }

  /** The laptop's picture on the panel: TV on, input HDMI 2 (the game preset follows). */
  private async showLaptop(): Promise<void> {
    const panel = this.ctx.panel;
    if (!panel.online) throw new Error('The game is starting, but the panel does not answer: switch it to HDMI 2 with its remote');
    if (this.ctx.hub.s.panel.power !== 'on') await this.ctx.tv.power(true);
    if (this.ctx.hub.s.panel.input !== 'game') await panel.setInput('game');
  }

  /** Same PC as the TV: the TV window is always on top, so bring the game's window in front of it. */
  private async raiseLocal(pid: number | null, names: string[]): Promise<void> {
    const until = Date.now() + 90_000;
    let raised = 0;
    while (Date.now() < until) {
      await sleep(500);
      const w = findWindow({ pids: pid ? [pid] : [], exeNames: names });
      if (!w) continue;
      if (this.ctx.foreground.current?.hwnd !== w.hwnd) {
        bringToTv(w.hwnd, this.ctx.shell.hwnd, false);
        log.info('Game window raised over the TV', { exe: w.exeName });
      }
      // Splash screens give way to the real window; check a few more times.
      if (++raised >= 6) return;
      await sleep(1500);
    }
  }

  // ───── Descriptions (Steam store, Wikipedia) ─────

  private descBusy = false;

  /** Looks up a description for every game without one (a miss is tried again after a week). */
  queueDescriptions(): void {
    if (this.descBusy) return;
    const f = this.store.get();
    const todo = this.library().filter((g) => {
      const d = f.descriptions[g.id];
      return !d || (!d.text && Date.now() - d.at > 7 * 86400_000);
    });
    if (!todo.length) return;
    this.descBusy = true;
    void (async () => {
      try {
        for (const g of todo) {
          const found = await this.describe({ name: this.displayName(g), steamAppId: g.store === 'steam' ? Number(g.storeId) : undefined }).catch(() => null);
          this.store.update((x) => {
            x.descriptions[g.id] = { text: found?.text ?? '', source: found?.source ?? '', at: Date.now() };
          });
          if (found) log.info('Game description', { game: g.name, source: found.source });
          await sleep(400);
        }
      } finally {
        this.descBusy = false;
        this.publish();
      }
    })();
  }

  // ───── Art (SteamGridDB) ─────

  /** How to find a game on SteamGridDB: the owner's pinned match, the Steam app id, the name or search words. */
  private artLookup(g: ScannedGame): { name: string; steamAppId?: number; sgdbId?: number } {
    const edit = this.store.get().edits[g.id];
    return {
      name: edit?.artQuery || this.displayName(g),
      steamAppId: g.store === 'steam' && !edit?.artQuery ? Number(g.storeId) : undefined,
      sgdbId: edit?.artGameId,
    };
  }

  /** The chooser's list: matches, then that match's images of one kind (box art: portrait only). */
  async artOptions(id: string, kind: GameArtKind, sgdbId?: number, page = 0): Promise<GameArtOptions> {
    const g = this.find(id);
    if (!g) throw new Error('Unknown game');
    if (!this.ctx.art.hasKey()) throw new Error('Add a SteamGridDB API key first: Advanced Settings → Integrations');
    const matches = await this.ctx.art.gameMatches(this.artLookup(g));
    const chosen = sgdbId && Number.isInteger(sgdbId) ? sgdbId : (matches[0]?.id ?? null);
    const options = chosen ? await this.ctx.art.assets(chosen, kind, page) : [];
    return { matches, sgdbId: chosen, options, current: this.ctx.art.artSources(artIdFor(id))[kind] ?? null, more: options.length >= 45 };
  }

  /** Uses one image from the chooser; the match it came from is remembered for later lookups. */
  async pickArt(id: string, kind: GameArtKind, url: string, sgdbId?: number): Promise<void> {
    const g = this.find(id);
    if (!g) throw new Error('Unknown game');
    if (!/^https:\/\/[\w.-]*steamgriddb\.com\//.test(url)) throw new Error('Not a SteamGridDB image');
    await this.ctx.art.pick(artIdFor(id), kind, url);
    if (sgdbId && Number.isInteger(sgdbId) && this.store.get().edits[id]?.artGameId !== sgdbId) {
      this.store.update((f) => {
        f.edits[id] = { ...(f.edits[id] ?? {}), artGameId: sgdbId };
      });
    }
    log.info('Game art chosen', { game: g.name, kind });
    this.publish();
  }

  /** Art for every game that misses a hero or cover (and wasn't tried this week). */
  queueMissingArt(): void {
    const f = this.store.get();
    const week = 7 * 86400_000;
    for (const g of this.library()) {
      const art = this.ctx.art.artFor(artIdFor(g.id));
      if (art.hero && art.cover) continue;
      if (Date.now() - (f.artTried[g.id] ?? 0) < week) continue;
      this.fetchArt(g.id, false);
    }
  }

  /** Queues an art lookup (hero, cover, logo); force: again, replacing what's there. */
  fetchArt(id: string, force: boolean): void {
    if (!this.ctx.art.hasKey()) return;
    if (!this.artQueue.some((q) => q.id === id)) this.artQueue.push({ id, force });
    void this.drainArt();
  }

  private async drainArt(): Promise<void> {
    if (this.artBusy) return;
    this.artBusy = true;
    try {
      while (this.artQueue.length) {
        const { id, force } = this.artQueue.shift()!;
        const g = this.find(id);
        if (!g) continue;
        const edit = this.store.get().edits[id];
        try {
          const got = await this.ctx.art.fetchGameArt(artIdFor(id), { ...this.artLookup(g), force });
          if (got.length) log.info('Game art fetched', { game: g.name, kinds: got });
        } catch (e) {
          log.warn('Game art lookup failed', { game: g.name, error: errMsg(e) });
        }
        this.store.update((f) => {
          f.artTried[id] = Date.now();
        });
        this.publish();
      }
    } finally {
      this.artBusy = false;
    }
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
