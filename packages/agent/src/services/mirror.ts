// "Listen on phone": what the PC plays, streamed to phones (owners and guests) so you can watch
// with earbuds while others sleep. tvos-helper's loopback mode records the default output as raw
// 16-bit stereo; each phone gets it over its own WebSocket (/ws/audio). While anyone listening
// asked to silence the room, the PC's output device is muted: Windows loopback keeps recording a
// muted output (measured), so the phones still hear everything. The mute is undone afterwards,
// also after a crash (config.audio.mirrorMuted).

import { spawn, type ChildProcess } from 'node:child_process';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import type { Principal } from '../auth';
import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';
import { dirs } from '../paths';
import { principalFromRequest } from '../server/http-auth';
import { helper } from '../win/helper';

const log = createLog('mirror');

/** A phone that falls this far behind (~0.4 s of audio) skips data rather than lagging further. */
const MAX_BUFFERED = 64 * 1024;

interface Listener {
  ws: WebSocket;
  who: Principal;
  silence: boolean;
}

export class AudioMirrorService {
  private wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  private listeners = new Set<Listener>();
  private proc: ChildProcess | null = null;
  private format: { rate: number; channels: number } | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  /** The output we muted for silent listening, and whether it was muted before. */
  private muted: { deviceId: string; was: boolean } | null = null;
  private silencing: Promise<void> = Promise.resolve();

  constructor(private ctx: Ctx) {}

  start(): void {
    // A crash or restart while the room was silenced: put the sound back.
    const left = this.ctx.config.get().audio.mirrorMuted;
    if (left) {
      void helper.call('audio.setMute', { deviceId: left, mute: false }).catch(() => undefined);
      this.ctx.config.update((c) => {
        c.audio.mirrorMuted = null;
      });
    }
    // Guests lose the stream when their access ends, like the remote.
    setInterval(() => {
      for (const l of this.listeners) if (this.expired(l.who)) l.ws.close(4001, 'Guest access ended');
    }, 30_000).unref();
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const who = principalFromRequest(this.ctx, req);
    if (!who || who.role === 'shell' || this.expired(who)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const silence = new URL(req.url ?? '/', 'http://local').searchParams.get('silence') !== '0';
    this.wss.handleUpgrade(req, socket, head, (ws) => this.add(ws, who, silence));
  }

  /** The default output changed (Speakerset ↔ TV speakers): record the new one, move the mute. */
  outputChanged(): void {
    if (!this.listeners.size) return;
    this.stopCapture();
    this.startCapture();
    this.applySilence();
  }

  private expired(who: Principal): boolean {
    if (who.role !== 'guest' || who.deviceId.startsWith('dev-')) return false;
    const d = this.ctx.devices.get().devices.find((x) => x.id === who.deviceId);
    return !d || (!!d.expiresAt && d.expiresAt < Date.now());
  }

  private add(ws: WebSocket, who: Principal, silence: boolean): void {
    const l: Listener = { ws, who, silence };
    this.listeners.add(l);
    log.info('Listening on a phone', { name: who.name, role: who.role, silence, listeners: this.listeners.size });
    if (this.format) ws.send(JSON.stringify({ t: 'format', ...this.format }));
    ws.on('message', (data, binary) => {
      if (binary) return;
      try {
        const msg = JSON.parse(String(data)) as { t?: string; on?: boolean };
        if (msg.t === 'silence') {
          l.silence = !!msg.on;
          this.applySilence();
        }
      } catch {
        /* ignore */
      }
    });
    ws.on('close', () => {
      this.listeners.delete(l);
      log.info('Stopped listening on a phone', { name: who.name, listeners: this.listeners.size });
      this.update();
    });
    ws.on('error', () => undefined);
    this.update();
  }

  private update(): void {
    if (this.listeners.size && !this.proc) this.startCapture();
    if (!this.listeners.size) this.stopCapture();
    this.applySilence();
    this.publish();
  }

  private publish(): void {
    this.ctx.hub.update((s) => {
      s.audio.mirror = { listeners: this.listeners.size, silenced: !!this.muted };
    });
  }

  private startCapture(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    const p = spawn(dirs.helperExe, ['loopback'], { windowsHide: true });
    this.proc = p;
    let header = '';
    p.stderr?.on('data', (d: Buffer) => {
      if (this.proc !== p || this.format) return;
      header += d.toString();
      const m = /rate=(\d+) channels=(\d+)/.exec(header);
      if (!m) return;
      this.format = { rate: Number(m[1]), channels: Number(m[2]) };
      const text = JSON.stringify({ t: 'format', ...this.format });
      for (const l of this.listeners) if (l.ws.readyState === WebSocket.OPEN) l.ws.send(text);
    });
    // Pipe reads can split a frame (4 bytes: 2 channels × 16 bit); only whole frames go out, or the
    // phone would hear noise.
    let rest: Buffer = Buffer.alloc(0);
    p.stdout?.on('data', (chunk: Buffer) => {
      if (this.proc !== p) return;
      const all = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      const whole = all.length - (all.length % 4);
      rest = all.subarray(whole);
      if (!whole) return;
      const out = all.subarray(0, whole);
      for (const l of this.listeners) {
        if (l.ws.readyState === WebSocket.OPEN && l.ws.bufferedAmount < MAX_BUFFERED) l.ws.send(out, { binary: true });
      }
    });
    p.on('error', (e) => log.warn('Loopback capture failed to start', { error: errMsg(e) }));
    p.on('exit', (code) => {
      if (this.proc !== p) return;
      this.proc = null;
      this.format = null;
      // Device unplugged or switched: start again while phones are listening.
      if (this.listeners.size) {
        log.info('Loopback capture ended, restarting', { code });
        this.restartTimer = setTimeout(() => this.listeners.size && !this.proc && this.startCapture(), 1000);
      }
    });
  }

  private stopCapture(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    const p = this.proc;
    this.proc = null;
    this.format = null;
    if (!p) return;
    p.stdin?.end(); // the helper stops when its stdin closes
    setTimeout(() => p.exitCode === null && p.kill(), 1500).unref();
  }

  /** Mutes the current output while anyone listens with "silence the room"; restores it otherwise. Serialised. */
  private applySilence(): void {
    this.silencing = this.silencing.then(() => this.doSilence()).catch((e) => log.warn('Silencing the room failed', { error: errMsg(e) }));
  }

  private async doSilence(): Promise<void> {
    const want = [...this.listeners].some((l) => l.silence);
    const s = this.ctx.hub.s.audio;
    const device = s.mapped[s.output];
    if (this.muted && (!want || this.muted.deviceId !== device)) {
      await helper.call('audio.setMute', { deviceId: this.muted.deviceId, mute: this.muted.was });
      log.info('Room speakers back on');
      this.muted = null;
      this.ctx.config.update((c) => {
        c.audio.mirrorMuted = null;
      });
    }
    if (want && !this.muted && device) {
      const list = await helper.call<{ id: string; muted: boolean }[]>('audio.list');
      const was = list.find((d) => d.id === device)?.muted ?? false;
      await helper.call('audio.setMute', { deviceId: device, mute: true });
      this.muted = { deviceId: device, was };
      if (!was) {
        this.ctx.config.update((c) => {
          c.audio.mirrorMuted = device;
        });
      }
      log.info('Room speakers silenced while listening on a phone');
    }
    this.publish();
  }
}
