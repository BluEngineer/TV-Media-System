// Sleep timer (§5.16): pick a duration, the backlight ramps down gradually, the
// panel turns off at the end. Cancel anywhere restores the backlight.

import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';

const log = createLog('sleep');
const STEP_MS = 5000;

export class SleepService {
  private timer: NodeJS.Timeout | null = null;
  private startBacklight = 0;
  /** Backlight to restore at the next TV-on after a sleep fade ended. */
  private restoreBacklight: number | null = null;

  constructor(private ctx: Ctx) {}

  start(minutes: number): void {
    this.cancel(false);
    const m = Math.max(1, Math.min(240, Math.round(minutes)));
    const now = Date.now();
    this.startBacklight = this.ctx.hub.s.panel.backlight;
    this.ctx.hub.update((s) => {
      s.sleep = { active: true, minutes: m, startedAt: now, endsAt: now + m * 60_000 };
    });
    log.info('Sleep timer started', { minutes: m });
    this.timer = setInterval(() => void this.step(), STEP_MS);
  }

  cancel(restore = true): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const wasActive = this.ctx.hub.s.sleep.active;
    this.ctx.hub.update((s) => {
      s.sleep = { active: false, minutes: 0, startedAt: null, endsAt: null };
    });
    if (wasActive && restore) {
      log.info('Sleep timer cancelled');
      void this.ctx.panel.setBacklight(this.startBacklight).catch(() => undefined);
    }
    if (!restore && this.restoreBacklight !== null) {
      // TV turned on again after a completed fade: bring the backlight back.
      const b = this.restoreBacklight;
      this.restoreBacklight = null;
      setTimeout(() => void this.ctx.panel.setBacklight(b).catch(() => undefined), 3000);
    }
  }

  private async step(): Promise<void> {
    const st = this.ctx.hub.s.sleep;
    if (!st.active || !st.startedAt || !st.endsAt) return;
    const t = Math.min(1, (Date.now() - st.startedAt) / (st.endsAt - st.startedAt));
    // Ease-in: stays bright for longer, then sinks.
    const level = Math.round(this.startBacklight * (1 - t * t));
    if (t >= 1) {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      this.restoreBacklight = this.startBacklight;
      this.ctx.hub.update((s) => {
        s.sleep = { active: false, minutes: 0, startedAt: null, endsAt: null };
      });
      log.info('Sleep timer finished, turning TV off');
      await this.ctx.tv.off().catch((e) => log.warn('TV off after sleep failed', { error: errMsg(e) }));
      return;
    }
    await this.ctx.panel.setBacklight(Math.max(0, level)).catch(() => undefined);
  }
}
