// Health checks and the alerts list (§5.17). Alerts never pop up on the TV; they
// live in the phone app and Advanced Settings. (Push delivery comes later.)

import fs from 'node:fs';
import dns from 'node:dns/promises';
import type { AlertItem } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { CMD } from '@tvos/mdc';
import { dirs } from '../paths';
import { createLog } from '../log';

const log = createLog('health');

export class HealthService {
  private timer: NodeJS.Timeout | null = null;

  constructor(private ctx: Ctx) {}

  start(): void {
    this.timer = setInterval(() => void this.check(), 60_000);
    setTimeout(() => void this.check(), 15_000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  raise(key: string, level: AlertItem['level'], source: string, message: string): void {
    const existing = this.ctx.hub.s.alerts.find((a) => a.id === key && !a.resolved);
    if (existing && existing.message === message) return;
    log[level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'info'](message, { alert: key });
    this.ctx.hub.update((s) => {
      s.alerts = [{ id: key, level, source, message, at: Date.now(), resolved: false }, ...s.alerts.filter((a) => a.id !== key)].slice(0, 50);
    });
  }

  resolve(key: string): void {
    if (!this.ctx.hub.s.alerts.some((a) => a.id === key && !a.resolved)) return;
    this.ctx.hub.update((s) => {
      for (const a of s.alerts) if (a.id === key) a.resolved = true;
    });
  }

  clearResolved(): void {
    this.ctx.hub.update((s) => {
      s.alerts = s.alerts.filter((a) => !a.resolved);
    });
  }

  async check(): Promise<void> {
    // Panel link + panel error status (watchdog only, not shown in the TV UI).
    if (this.ctx.panel.online) {
      this.resolve('mdc');
      const err = await this.ctx.panel.raw(CMD.ERROR_STATUS, []);
      if (err.ok && err.values) {
        // lamp, temperature, brightness sensor, no-sync, current temp, fan
        const [lamp, temp, , , , fan] = err.values;
        if (lamp || temp || fan) this.raise('panel-error', 'error', 'panel', `Panel reports a hardware error (lamp ${lamp}, temperature ${temp}, fan ${fan})`);
        else this.resolve('panel-error');
      }
    }

    // Disk space on the data drive.
    try {
      const st = await fs.promises.statfs(dirs.data);
      const freeGb = (st.bavail * st.bsize) / 1e9;
      if (freeGb < 5) this.raise('disk', 'warn', 'system', `Low disk space: ${freeGb.toFixed(1)} GB free`);
      else this.resolve('disk');
    } catch {
      /* statfs unsupported */
    }

    // NAS reachable.
    const roots = [...this.ctx.config.get().media.photoRoots, ...this.ctx.config.get().media.videoRoots];
    for (const r of roots) {
      const key = `nas:${r.path}`;
      try {
        await fs.promises.access(r.path);
        this.resolve(key);
      } catch {
        this.raise(key, 'warn', 'nas', `Media folder unreachable: ${r.path}`);
      }
    }

    // Internet (Wi-Fi) reachable.
    try {
      await dns.lookup('api.open-meteo.com');
      this.resolve('internet');
    } catch {
      this.raise('internet', 'warn', 'network', 'No internet connection (Wi-Fi down?)');
    }

    // Shell heartbeat.
    const seen = this.ctx.hub.s.shell.lastSeen;
    if (this.ctx.hub.s.shell.connected === false && seen && Date.now() - seen > 60_000) {
      this.raise('shell', 'error', 'shell', 'The TV shell has not reported for over a minute');
    } else if (this.ctx.hub.s.shell.connected) this.resolve('shell');
  }
}
