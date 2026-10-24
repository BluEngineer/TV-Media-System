// WebSocket endpoint (§8): authenticated clients get the full state on connect,
// then merge patches. The TV shell registers itself here (window handle, pid)
// and receives shell commands.

import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { GUEST_ALLOWED, GUEST_BLOCKED_KEYS, SHELL_ONLY, type ClientMessage, type ServerMessage, type ShellCommand } from '@tvos/shared';
import type { Ctx, ShellBridge } from '../ctx';
import type { Principal } from '../auth';
import { handle } from './commands';
import { principalFromRequest } from './http-auth';
import { createLog, errMsg } from '../log';

const log = createLog('ws');
const tvLog = createLog('tv-screen');

interface Client {
  ws: WebSocket;
  who: Principal;
  alive: boolean;
  /** Set by shell.hello: the Electron window handle / process (null for a browser-previewed TV). */
  hwnd?: number | null;
  pid?: number | null;
}

export class WsHub implements ShellBridge {
  private wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  private clients = new Set<Client>();

  constructor(private ctx: Ctx) {
    ctx.hub.on('patch', (patch) => this.broadcast({ t: 'patch', patch }));
    setInterval(() => this.heartbeat(), 15_000).unref();
  }

  get connected(): boolean {
    return [...this.clients].some((c) => c.who.role === 'shell');
  }

  /**
   * Shells that receive commands: the Electron shell when one is connected, otherwise
   * any browser-previewed TV page (dev). Prevents two TVs reacting to one key press.
   */
  private shells(): Client[] {
    const all = [...this.clients].filter((c) => c.who.role === 'shell');
    const native = all.filter((c) => c.hwnd);
    return native.length ? native : all;
  }

  get hwnd(): number | null {
    return this.shells().find((c) => c.hwnd)?.hwnd ?? null;
  }

  get pid(): number | null {
    return this.shells().find((c) => c.pid)?.pid ?? null;
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const who = principalFromRequest(this.ctx, req);
    if (!who) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws, who));
  }

  private onConnection(ws: WebSocket, who: Principal): void {
    const client: Client = { ws, who, alive: true };
    this.clients.add(client);
    if (who.role !== 'shell') this.ctx.auth.touch(who.deviceId);
    log.info('Client connected', { role: who.role, name: who.name, clients: this.clients.size });
    this.sendTo(client, { t: 'hello', role: who.role, deviceId: who.deviceId, deviceName: who.name, state: this.ctx.hub.snapshot(), serverTime: Date.now() });
    ws.on('pong', () => (client.alive = true));
    ws.on('message', (raw) => void this.onMessage(client, raw.toString()));
    ws.on('close', () => {
      this.clients.delete(client);
      if (who.role === 'shell' && !this.connected) {
        log.warn('TV shell disconnected');
        this.ctx.hub.update((s) => {
          s.shell.connected = false;
        });
      }
    });
    ws.on('error', () => undefined);
  }

  private async onMessage(client: Client, raw: string): Promise<void> {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const id = (msg as { id?: number }).id;
    const role = client.who.role;
    const denied =
      (SHELL_ONLY.has(msg.t) && role !== 'shell') ||
      (role === 'guest' && (!GUEST_ALLOWED.has(msg.t) || (msg.t === 'remote.key' && GUEST_BLOCKED_KEYS.has(msg.key))));
    if (denied) {
      if (id !== undefined) this.sendTo(client, { t: 'reply', id, ok: false, error: 'Not allowed for this device' });
      return;
    }
    if (role === 'guest' && this.expired(client)) return;
    // Any real input (phone, TV) counts as activity for the ambient idle timer.
    if (msg.t !== 'shell.heartbeat' && msg.t !== 'shell.screen' && msg.t !== 'shell.media' && msg.t !== 'shell.log' && msg.t !== 'shell.engine' && msg.t !== 'pointer.gyro' && msg.t !== 'ping') this.ctx.decor?.activity();

    if (role === 'shell') {
      // A secondary (browser preview) TV next to the Electron one only listens.
      if (msg.t !== 'shell.hello' && !this.shells().includes(client)) return;
      this.onShellMessage(client, msg);
    }
    try {
      const data = await handle(this.ctx, client.who, msg);
      if (id !== undefined) this.sendTo(client, { t: 'reply', id, ok: true, data });
    } catch (e) {
      const error = errMsg(e);
      log.debug('Command failed', { t: msg.t, error });
      if (id !== undefined) this.sendTo(client, { t: 'reply', id, ok: false, error });
    }
  }

  /** Guests whose token expired mid-session get disconnected. */
  private expired(client: Client): boolean {
    if (client.who.deviceId.startsWith('dev-')) return false;
    const d = this.ctx.devices.get().devices.find((x) => x.id === client.who.deviceId);
    if (!d || (d.expiresAt && d.expiresAt < Date.now())) {
      this.sendTo(client, { t: 'revoked' });
      client.ws.close();
      return true;
    }
    return false;
  }

  private onShellMessage(client: Client, msg: ClientMessage): void {
    const now = Date.now();
    if (msg.t === 'shell.hello') {
      client.hwnd = msg.hwnd;
      client.pid = msg.pid;
      log.info('TV shell registered', { hwnd: msg.hwnd, pid: msg.pid, version: msg.version });
      this.ctx.hub.update((s) => {
        s.shell.connected = true;
        s.shell.lastSeen = now;
      });
    } else if (msg.t === 'shell.screen') {
      this.ctx.hub.update((s) => {
        s.shell.screen = msg.screen;
        if (msg.childWindow !== undefined) s.shell.childWindow = msg.childWindow;
        s.shell.lastSeen = now;
      });
      if (msg.screen === 'quick-closed') this.ctx.tv.quickClosed();
    } else if (msg.t === 'shell.heartbeat') {
      this.ctx.hub.update((s) => {
        s.shell.connected = true;
        s.shell.lastSeen = now;
      });
    } else if (msg.t === 'shell.media') {
      this.onShellMedia(msg.media);
    } else if (msg.t === 'shell.engine') {
      this.ctx.decor.showEngine(msg.id);
    } else if (msg.t === 'shell.log') {
      tvLog[msg.level === 'warn' ? 'warn' : 'info'](String(msg.msg).slice(0, 300), msg.data);
    }
  }

  /** YouTube TV's playback, read by the shell from its window, becomes the "player" (phone mini controls). */
  private onShellMedia(m: import('@tvos/shared').ShellMedia | null): void {
    const p = this.ctx.hub.s.player;
    if (!m) {
      if (p.source === 'youtube') {
        this.ctx.hub.update((s) => {
          s.player = { ...s.player, active: false, source: null, title: '', artUrl: null };
        });
      }
      return;
    }
    if (p.source === 'mpv' && p.active) return;
    this.ctx.hub.update((s) => {
      s.player = {
        ...s.player,
        active: true,
        source: 'youtube',
        path: null,
        title: m.title || 'YouTube',
        artUrl: m.artUrl,
        paused: m.paused,
        positionSec: m.positionSec,
        durationSec: m.durationSec,
        sampledAt: Date.now(),
        artist: m.artist,
      };
    });
  }

  send(command: ShellCommand): void {
    const targets = this.shells();
    for (const c of targets) this.sendTo(c, { t: 'shell', command });
    if (!targets.length) log.debug('No shell connected for command', { cmd: command.cmd });
  }

  broadcast(msg: ServerMessage): void {
    const data = JSON.stringify(msg);
    for (const c of this.clients) if (c.ws.readyState === c.ws.OPEN) c.ws.send(data);
  }

  private sendTo(c: Client, msg: ServerMessage): void {
    if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(msg));
  }

  disconnectDevice(deviceId: string): void {
    for (const c of this.clients) {
      if (c.who.deviceId === deviceId) {
        this.sendTo(c, { t: 'revoked' });
        c.ws.close();
      }
    }
  }

  disconnectRole(role: Principal['role']): void {
    for (const c of this.clients) if (c.who.role === role) {
      this.sendTo(c, { t: 'revoked' });
      c.ws.close();
    }
  }

  clientList(): { role: string; name: string; deviceId: string }[] {
    return [...this.clients].map((c) => ({ role: c.who.role, name: c.who.name, deviceId: c.who.deviceId }));
  }

  private heartbeat(): void {
    for (const c of this.clients) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
    }
  }
}
