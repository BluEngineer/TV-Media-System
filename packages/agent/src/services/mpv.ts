// mpv for local/NAS video (§5.13): fullscreen, hardware decoding, controlled over
// mpv's JSON IPC (named pipe) from the controller and the phone.

import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import type { Ctx } from '../ctx';
import { dirs } from '../paths';
import { createLog, errMsg } from '../log';
import { findTool } from '../win/tools';
import { findWindow, focusWindow } from '../win/windows';

const log = createLog('mpv');

type MpvCommand = 'pause' | 'play' | 'toggle' | 'seek' | 'stop' | 'sub' | 'audio' | 'next' | 'prev';

export class MpvService {
  private proc: ChildProcess | null = null;
  private sock: net.Socket | null = null;
  private reqId = 1;
  private buf = '';
  private lastPosPublish = 0;
  private pipe = `\\\\.\\pipe\\tvos-mpv-${process.pid}`;

  constructor(private ctx: Ctx) {}

  exe(): string | null {
    return findTool('mpv.exe', this.ctx.config.get().integrations.mpv.path);
  }

  async play(file: string, title: string): Promise<void> {
    const exe = this.exe();
    if (!exe) throw new Error('mpv is not installed (winget install shinchiro.mpv)');
    this.ctx.tv.pauseYouTube('a video from Media started');
    if (this.sock && this.proc) {
      this.send(['loadfile', file, 'replace']);
      return;
    }
    const args = [
      '--fullscreen',
      '--hwdec=d3d11va',
      `--input-ipc-server=${this.pipe}`,
      '--keep-open=no',
      '--force-window=immediate',
      '--ontop',
      '--no-terminal',
      '--save-position-on-quit',
      `--watch-later-dir=${dirs.mpvWatchLater}`,
      `--title=${title}`,
      ...this.ctx.config.get().integrations.mpv.args,
      file,
    ];
    log.info('Starting mpv', { file });
    const proc = spawn(exe, args, { stdio: 'ignore', windowsHide: false });
    this.proc = proc;
    proc.on('exit', (code) => {
      log.info('mpv exited', { code });
      this.proc = null;
      this.sock?.destroy();
      this.sock = null;
      this.ctx.hub.update((s) => {
        s.player = { ...s.player, active: false, source: null, paused: false, path: null, title: '' };
        if (s.nowPlaying.source === 'mpv') s.nowPlaying.source = null;
      });
      this.ctx.tv.focusLauncher();
    });
    proc.on('error', (e) => log.error('mpv failed to start', { error: errMsg(e) }));
    await this.ctx.decor.stopDecor();
    this.ctx.hub.update((s) => {
      s.player = { active: true, source: 'mpv', artUrl: null, artist: '', path: file, title, paused: false, positionSec: 0, durationSec: 0, sampledAt: Date.now(), subtitles: '', audioTrack: '' };
    });
    await this.connect();
    setTimeout(() => {
      const w = findWindow({ pids: proc.pid ? [proc.pid] : [], exeNames: ['mpv.exe'] });
      if (w) focusWindow(w.hwnd);
    }, 800);
  }

  private async connect(): Promise<void> {
    for (let i = 0; i < 40; i++) {
      try {
        await new Promise<void>((resolve, reject) => {
          const s = net.connect(this.pipe, () => {
            this.sock = s;
            resolve();
          });
          s.once('error', reject);
        });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    const sock = this.sock;
    if (!sock) {
      log.warn('Could not connect to mpv IPC');
      return;
    }
    sock.setEncoding('utf8');
    sock.on('data', (d: string) => this.onData(d));
    sock.on('error', () => undefined);
    for (const [i, prop] of ['pause', 'time-pos', 'duration', 'media-title', 'sid', 'aid'].entries()) this.send(['observe_property', i + 1, prop]);
  }

  private send(command: unknown[]): void {
    this.sock?.write(JSON.stringify({ command, request_id: this.reqId++ }) + '\n');
  }

  private onData(d: string): void {
    this.buf += d;
    let idx: number;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, idx);
      this.buf = this.buf.slice(idx + 1);
      try {
        const msg = JSON.parse(line) as { event?: string; name?: string; data?: unknown };
        if (msg.event === 'property-change') this.onProperty(msg.name ?? '', msg.data);
      } catch {
        /* ignore */
      }
    }
  }

  private onProperty(name: string, data: unknown): void {
    const now = Date.now();
    if (name === 'time-pos') {
      if (now - this.lastPosPublish < 1000) return;
      this.lastPosPublish = now;
    }
    this.ctx.hub.update((s) => {
      const p = s.player;
      if (name === 'pause') p.paused = !!data;
      else if (name === 'time-pos' && typeof data === 'number') p.positionSec = data;
      else if (name === 'duration' && typeof data === 'number') p.durationSec = data;
      else if (name === 'media-title' && typeof data === 'string') p.title = data;
      else if (name === 'sid') p.subtitles = data === false ? 'Off' : `Track ${data}`;
      else if (name === 'aid') p.audioTrack = data === false ? 'Off' : `Track ${data}`;
      p.sampledAt = now;
    });
  }

  async command(cmd: MpvCommand, value?: number): Promise<void> {
    if (!this.sock) {
      if (cmd === 'pause') return;
      throw new Error('Nothing is playing');
    }
    switch (cmd) {
      case 'pause':
        this.send(['set_property', 'pause', true]);
        break;
      case 'play':
        this.send(['set_property', 'pause', false]);
        break;
      case 'toggle':
        this.send(['cycle', 'pause']);
        break;
      case 'seek':
        this.send(['seek', value ?? 10, 'relative']);
        break;
      case 'next':
        this.send(['seek', 30, 'relative']);
        break;
      case 'prev':
        this.send(['seek', -10, 'relative']);
        break;
      case 'sub':
        this.send(['cycle', 'sub']);
        break;
      case 'audio':
        this.send(['cycle', 'audio']);
        break;
      case 'stop':
        this.send(['quit']);
        break;
    }
  }

  get active(): boolean {
    return !!this.proc;
  }
}
