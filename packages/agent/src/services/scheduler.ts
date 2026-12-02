// Scheduler (§5.1): weekly restart (skips while something plays or the TV is on,
// warns phones 10 minutes ahead, restores panel power after boot) and optional
// panel on/off schedules.

import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';
import { parseHHMM } from './night';

const log = createLog('scheduler');
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  private lastMinute = '';
  private warned = false;
  private restartWindowUntil = 0;
  private postponedLogged = false;

  constructor(private ctx: Ctx) {}

  start(): void {
    void this.restoreAfterRestart();
    this.timer = setInterval(() => this.tick(), 20_000);
    this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Next weekly restart time. */
  nextRestart(now = new Date()): Date | null {
    const wr = this.ctx.config.get().power.weeklyRestart;
    if (!wr.enabled) return null;
    for (let i = 0; i < 8; i++) {
      const d = new Date(now.getTime() + i * 86_400_000);
      if (d.getDay() !== wr.day) continue;
      const at = parseHHMM(wr.time, d);
      if (at && at > now) return at;
    }
    return null;
  }

  /** Why a restart or an unattended update must wait now (TV on, something playing), or null. */
  busyReason(): string | null {
    const s = this.ctx.hub.s;
    if (s.panel.power === 'on') return 'TV is on';
    if (s.player.active && !s.player.paused) return 'video playing';
    if (s.nowPlaying.playing && s.nowPlaying.onThisDevice) return 'music playing';
    return null;
  }

  private tick(): void {
    const now = new Date();
    const next = this.nextRestart(now);
    const wr = this.ctx.config.get().power.weeklyRestart;
    const nextIso = next?.toISOString() ?? null;
    if (this.ctx.hub.s.system.weeklyRestart.nextAt !== nextIso || this.ctx.hub.s.system.weeklyRestart.enabled !== wr.enabled) {
      this.ctx.hub.update((s) => {
        s.system.weeklyRestart = { ...s.system.weeklyRestart, ...wr, nextAt: nextIso };
      });
    }

    // Warn 10 minutes ahead (in-app notice on phones; push alerts come later).
    if (next && next.getTime() - now.getTime() < 10 * 60_000 && !this.warned) {
      this.warned = true;
      this.notice(`Weekly restart at ${wr.time} (${DAY_NAMES[wr.day]}). It waits if something is playing.`);
    }

    // Due: open a 2-hour window in which we restart as soon as nothing is busy.
    const due = this.isDue(now);
    if (due) {
      const reason = this.busyReason();
      if (reason) {
        if (!this.postponedLogged) log.info('Weekly restart postponed', { reason });
        this.postponedLogged = true;
      } else {
        this.postponedLogged = false;
        this.restartWindowUntil = 0;
        this.warned = false;
        this.ctx.config.update((c) => {
          c.power.restoreAfterRestart = { panelPower: this.ctx.hub.s.panel.power === 'on' ? 'on' : 'off', at: Date.now() };
        });
        this.ctx.system.restart('weekly restart', 30);
      }
    }

    // Panel schedules (minute resolution).
    const minute = `${now.getDay()}-${now.getHours()}:${now.getMinutes()}`;
    if (minute !== this.lastMinute) {
      this.lastMinute = minute;
      this.runSchedules(now);
      this.ctx.backups.ensureDaily();
    }
  }

  private isDue(now: Date): boolean {
    const wr = this.ctx.config.get().power.weeklyRestart;
    if (!wr.enabled) return false;
    if (this.restartWindowUntil && now.getTime() < this.restartWindowUntil) return true;
    if (this.restartWindowUntil && now.getTime() >= this.restartWindowUntil) {
      log.info('Weekly restart skipped this week (busy until the window closed)');
      this.restartWindowUntil = 0;
      this.warned = false;
      return false;
    }
    const at = parseHHMM(wr.time, now);
    if (now.getDay() === wr.day && at && Math.abs(now.getTime() - at.getTime()) < 30_000) {
      this.restartWindowUntil = at.getTime() + 2 * 3600_000;
      return true;
    }
    return false;
  }

  private runSchedules(now: Date): void {
    const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    for (const sch of this.ctx.config.get().schedules) {
      if (!sch.enabled || !sch.days.includes(now.getDay())) continue;
      if (sch.on === hm) {
        log.info('Schedule: TV on', { id: sch.id });
        void this.ctx.tv.on().catch((e) => log.warn('Scheduled TV on failed', { error: errMsg(e) }));
      }
      if (sch.off === hm) {
        log.info('Schedule: TV off', { id: sch.id });
        void this.ctx.tv.off().catch((e) => log.warn('Scheduled TV off failed', { error: errMsg(e) }));
      }
    }
  }

  private async restoreAfterRestart(): Promise<void> {
    const r = this.ctx.config.get().power.restoreAfterRestart;
    if (!r) return;
    this.ctx.config.update((c) => {
      c.power.restoreAfterRestart = null;
    });
    if (Date.now() - r.at > 3 * 3600_000) return;
    log.info('Restoring panel power after scheduled restart', { panelPower: r.panelPower });
    // Give MDC a moment to connect.
    setTimeout(() => {
      const act = r.panelPower === 'on' ? this.ctx.tv.on() : this.ctx.tv.off();
      act.catch((e) => log.warn('Restore after restart failed', { error: errMsg(e) }));
    }, 15_000);
  }

  private notice(text: string): void {
    this.ctx.hub.update((s) => {
      s.system.notice = text;
    });
    setTimeout(() => {
      if (this.ctx.hub.s.system.notice === text) {
        this.ctx.hub.update((s) => {
          s.system.notice = null;
        });
      }
    }, 15 * 60_000);
  }
}
