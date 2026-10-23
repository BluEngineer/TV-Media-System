// Moonlight game row: lists the gaming PC's streamable apps with the Moonlight
// CLI (`Moonlight.exe list <host>`), adds SteamGridDB art, and starts a stream
// straight into a game (`Moonlight.exe stream <host> <app>`).

import { execFile, spawn } from 'node:child_process';
import type { GameEntry } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';
import { expandEnv, findTool } from '../win/tools';
import { findWindow, focusWindow } from '../win/windows';
import fs from 'node:fs';

const log = createLog('games');

export class GamesService {
  private timer: NodeJS.Timeout | null = null;

  constructor(private ctx: Ctx) {}

  start(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), 10 * 60_000);
    let last = JSON.stringify(this.ctx.config.get().integrations.moonlight);
    this.ctx.config.on('change', (c) => {
      const now = JSON.stringify(c.integrations.moonlight);
      if (now !== last) {
        last = now;
        void this.refresh();
      }
    });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  exe(): string | null {
    const cfg = this.ctx.config.get().integrations.moonlight;
    const fixed = expandEnv('%ProgramFiles%\\Moonlight Game Streaming\\Moonlight.exe');
    return findTool('Moonlight.exe', cfg.path) ?? (fs.existsSync(fixed) ? fixed : null);
  }

  private setStatus(status: 'unconfigured' | 'ok' | 'error' | 'missing', games: GameEntry[] = []): void {
    this.ctx.hub.update((s) => {
      s.integrations.moonlight = status;
      s.games = games;
    });
  }

  async refresh(): Promise<void> {
    const host = this.ctx.config.get().integrations.moonlight.host.trim();
    if (!host) return this.setStatus('unconfigured');
    const exe = this.exe();
    if (!exe) return this.setStatus('missing');
    try {
      const out = await new Promise<string>((resolve, reject) =>
        execFile(exe, ['list', host], { timeout: 25_000, windowsHide: true }, (err, stdout) => (err && !stdout ? reject(err) : resolve(stdout))),
      );
      const names = out
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !/^(error|usage|moonlight)/i.test(l));
      const games: GameEntry[] = [];
      for (const name of names.slice(0, 40)) games.push({ name, art: await this.ctx.art.gameArt(name).catch(() => null) });
      this.setStatus('ok', games);
      log.info('Moonlight apps listed', { host, count: games.length });
    } catch (e) {
      log.warn('Moonlight list failed (is this PC paired with the host?)', { error: errMsg(e) });
      this.setStatus('error');
    }
  }

  async launch(name: string): Promise<void> {
    const host = this.ctx.config.get().integrations.moonlight.host.trim();
    const exe = this.exe();
    if (!host || !exe) throw new Error('Set up Moonlight (host) in Advanced Settings first');
    await this.ctx.decor.stopDecor();
    log.info('Streaming game', { name });
    spawn(exe, ['stream', host, name], { detached: true, stdio: 'ignore' }).unref();
    const until = Date.now() + 20_000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 400));
      const w = findWindow({ exeNames: ['moonlight.exe'] });
      if (w) {
        focusWindow(w.hwnd);
        return;
      }
    }
  }
}
