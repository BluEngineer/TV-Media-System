// Blue-light filter (§5.5): panel colour tone / temperature on a schedule from
// sunset (suncalc) to a morning time, always easy to override: toggling off
// while the schedule is active means "off until tomorrow".

import { createRequire } from 'node:module';
import { COLOR_TEMPS, hhmm, type ColorTone } from '@tvos/shared';
import type { Ctx } from '../ctx';
import type { NightConfig } from '../config/schema';
import { createLog, errMsg } from '../log';

const log = createLog('night');
// suncalc is CommonJS without detectable named exports.
const SunCalc = createRequire(import.meta.url)('suncalc') as typeof import('suncalc');

interface Window {
  start: Date;
  end: Date;
}

export function parseHHMM(s: string, base: Date): Date | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const d = new Date(base);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return d;
}

export class NightService {
  private timer: NodeJS.Timeout | null = null;
  private lastActive: boolean | null = null;
  private lastKey = '';

  constructor(private ctx: Ctx) {}

  start(): void {
    this.ctx.nightStore.on('change', () => this.tick(true));
    this.ctx.config.on('change', () => this.tick(false));
    this.tick(true);
    this.timer = setInterval(() => this.tick(false), 30_000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private resolve(spec: string, day: Date, kind: 'start' | 'end'): Date {
    const { lat, lon } = this.ctx.config.get().location;
    if (spec === 'sunset' || spec === 'sunrise') {
      const times = SunCalc.getTimes(day, lat, lon);
      const t = spec === 'sunset' ? times.sunset : times.sunrise;
      if (t && !Number.isNaN(t.getTime())) return t;
    }
    return parseHHMM(spec, day) ?? parseHHMM(kind === 'start' ? '20:00' : '07:00', day)!;
  }

  /** The schedule window that contains `now`, or the next one. */
  window(now = new Date()): Window {
    const cfg = this.ctx.nightStore.get();
    const today = new Date(now);
    const yesterday = new Date(now.getTime() - 86_400_000);
    const tomorrow = new Date(now.getTime() + 86_400_000);
    const make = (day: Date): Window => {
      const start = this.resolve(cfg.from, day, 'start');
      let end = this.resolve(cfg.to, day, 'end');
      if (end <= start) end = this.resolve(cfg.to, new Date(day.getTime() + 86_400_000), 'end');
      return { start, end };
    };
    const prev = make(yesterday);
    if (now >= prev.start && now < prev.end) return prev;
    const cur = make(today);
    if (now < cur.end) return cur;
    return make(tomorrow);
  }

  private inWindow(now = new Date()): boolean {
    const w = this.window(now);
    return now >= w.start && now < w.end;
  }

  isActive(now = new Date()): boolean {
    const cfg = this.ctx.nightStore.get();
    if (cfg.override && new Date(cfg.override.until) > now) return cfg.override.state === 'on';
    return cfg.enabled && this.inWindow(now);
  }

  colorFor(warmth: number, method: NightConfig['method']): { tone: ColorTone; temp: number | null; label: string } {
    const w = Math.max(0, Math.min(100, warmth));
    if (method === 'temperature') {
      const target = 65 - ((65 - 28) * w) / 100;
      const temp = COLOR_TEMPS.filter((t) => t <= 65).reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));
      return { tone: 'off', temp, label: `${temp * 100} K` };
    }
    return w < 50 ? { tone: 'warm1', temp: null, label: 'Warm 1' } : { tone: 'warm2', temp: null, label: 'Warm 2' };
  }

  private note(cfg: NightConfig, active: boolean, win: Window): string {
    const now = new Date();
    if (cfg.override && new Date(cfg.override.until) > now) {
      const until = new Date(cfg.override.until);
      const sameDay = until.toDateString() === now.toDateString();
      if (cfg.override.state === 'off') return sameDay ? `Off until ${hhmm(until)} · tap to turn back on` : 'Off until tomorrow · tap to turn back on';
      return `On until ${hhmm(until)}`;
    }
    if (!cfg.enabled) return 'Schedule off · tap to turn on now';
    const from = cfg.from === 'sunset' ? `sunset ${hhmm(win.start)}` : hhmm(win.start);
    const to = cfg.to === 'sunrise' ? `sunrise ${hhmm(win.end)}` : hhmm(win.end);
    const how = cfg.method === 'temperature' ? 'colour temperature' : 'panel colour tone';
    return `${active ? 'On · auto' : 'Auto'} from ${from} to ${to} · ${how}`;
  }

  tick(force: boolean): void {
    const cfg = this.ctx.nightStore.get();
    if (cfg.override && new Date(cfg.override.until) <= new Date()) {
      this.ctx.nightStore.update((n) => {
        n.override = null;
      });
      return; // the store change re-runs tick
    }
    const active = this.isActive();
    const win = this.window();
    const color = this.colorFor(cfg.warmth, cfg.method);
    this.ctx.hub.update((s) => {
      s.night = {
        enabled: cfg.enabled,
        active,
        warmth: cfg.warmth,
        method: cfg.method,
        from: cfg.from,
        to: cfg.to,
        override: cfg.override,
        window: { start: hhmm(win.start), end: hhmm(win.end) },
        warmthLabel: color.label,
        note: this.note(cfg, active, win),
      };
    });
    const key = `${active}:${color.tone}:${color.temp}:${cfg.warmth}`;
    if (!force && key === this.lastKey) return;
    this.lastKey = key;
    if (this.lastActive !== active) log.info(active ? 'Blue light filter on' : 'Blue light filter off', { warmth: cfg.warmth });
    this.lastActive = active;
    this.ctx.panel
      .setNight(active ? { tone: color.tone, temp: color.temp, warmth: cfg.warmth } : null)
      .catch((e) => log.warn('Applying night colour failed', { error: errMsg(e) }));
  }

  /** One-tap toggle: overrides the schedule until the end of the current/next window. */
  toggle(): void {
    const active = this.isActive();
    const win = this.window();
    const now = new Date();
    const until = now >= win.start && now < win.end ? win.end : active ? win.start : win.end;
    this.ctx.nightStore.update((n) => {
      const wouldBe = n.enabled && this.inWindow(now);
      // Toggling back to what the schedule wants simply clears the override.
      n.override = !active === wouldBe ? null : { state: active ? 'off' : 'on', until: until.toISOString() };
    });
  }

  set(change: Partial<Pick<NightConfig, 'warmth' | 'enabled' | 'method' | 'from' | 'to'>>): void {
    // Only apply keys that were actually sent (a warmth change must not touch "enabled").
    const defined = Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined));
    if (typeof defined.warmth === 'number') defined.warmth = Math.max(0, Math.min(100, Math.round(defined.warmth)));
    this.ctx.nightStore.update((n) => {
      Object.assign(n, defined);
      if (defined.enabled !== undefined) n.override = null;
    });
  }
}
