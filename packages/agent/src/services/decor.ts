// Ambient / idle mode and Decor Studio (§5.14, §5.15). Plays the owner's own pick, or
// picks a scene by rules (time window, sun, weekday, weather, season, holidays),
// starts it after the idle timeout or on request (TV, phone), applies the scene's
// picture preset and restores the previous one when anything is pressed. Keeps
// Wallpaper Engine subscriptions mirrored into the wallpaper library.

// A plain default import, so esbuild bundles it: a release package carries no node_modules for it.
import * as SunCalc from 'suncalc';
import {
  defaultDecor,
  featureOn,
  seasonOf,
  weatherKind,
  type DecorConfig,
  type Features,
  type Holiday,
  type ResolvedScene,
  type Rule,
  type Season,
  type SunPhase,
  type WeatherKind,
} from '@tvos/shared';
import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';
import { idleMs } from '../win/windows';
import { WallpaperLibrary } from './wallpapers';
import { WallpaperEngineWindow } from './wallpaperengine';
import { parseHHMM } from './night';

const log = createLog('decor');

/** Decor may start by itself on an idle TV: switched on (Features), and idle start on with a timeout. */
export function idleStartAllowed(features: Features, idle: { enabled: boolean; minutes: number }): boolean {
  return featureOn(features, 'decor') && idle.enabled && idle.minutes > 0;
}

export interface DecorContext {
  now: Date;
  weather: WeatherKind | null;
  season: Season;
  sun: SunPhase[];
  holidays: string[];
}

/** Easter Sunday (Anonymous Gregorian algorithm). */
export function easter(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

export const BUILTIN_HOLIDAYS: Holiday[] = [
  { id: 'newyear', name: 'New Year', from: '12-31', to: '01-01', builtin: true },
  { id: 'valentine', name: "Valentine's Day", from: '02-14', to: '02-14', builtin: true },
  { id: 'easter', name: 'Easter', from: 'easter', to: 'easter+1', builtin: true },
  { id: 'kingsday', name: "King's Day", from: '04-27', to: '04-27', builtin: true },
  { id: 'halloween', name: 'Halloween', from: '10-31', to: '10-31', builtin: true },
  { id: 'sinterklaas', name: 'Sinterklaas', from: '12-05', to: '12-05', builtin: true },
  { id: 'christmas', name: 'Christmas', from: '12-24', to: '12-26', builtin: true },
];

function dayKey(d: Date): number {
  return (d.getMonth() + 1) * 100 + d.getDate();
}

function mmdd(s: string, year: number): number | null {
  if (s.startsWith('easter')) {
    const e = easter(year);
    const plus = Number(s.split('+')[1] ?? 0);
    e.setDate(e.getDate() + plus);
    return dayKey(e);
  }
  const m = /^(\d{2})-(\d{2})$/.exec(s);
  return m ? Number(m[1]) * 100 + Number(m[2]) : null;
}

export function holidaysOn(date: Date, list: Holiday[]): string[] {
  const k = dayKey(date);
  return list
    .filter((h) => {
      const a = mmdd(h.from, date.getFullYear());
      const b = mmdd(h.to, date.getFullYear());
      if (a === null || b === null) return false;
      return a <= b ? k >= a && k <= b : k >= a || k <= b;
    })
    .map((h) => h.id);
}

function inTimeWindow(now: Date, from: string, to: string): boolean {
  const a = parseHHMM(from, now);
  const b = parseHHMM(to, now);
  if (!a || !b) return false;
  return a <= b ? now >= a && now < b : now >= a || now < b;
}

export function ruleMatches(rule: Rule, c: DecorContext): boolean {
  const w = rule.when;
  if (w.time && !inTimeWindow(c.now, w.time.from, w.time.to)) return false;
  if (w.sun?.length && !w.sun.some((p) => c.sun.includes(p))) return false;
  if (w.weekdays?.length && !w.weekdays.includes(c.now.getDay())) return false;
  if (w.weather?.length && (!c.weather || !w.weather.includes(c.weather))) return false;
  if (w.seasons?.length && !w.seasons.includes(c.season)) return false;
  if (w.holidays?.length && !w.holidays.some((h) => c.holidays.includes(h))) return false;
  return true;
}

export class DecorService {
  readonly library = new WallpaperLibrary();
  private readonly engine: WallpaperEngineWindow;
  private timer: NodeJS.Timeout | null = null;
  private lastActivity = Date.now();
  private previousPreset: string | null = null;

  constructor(private ctx: Ctx) {
    this.engine = new WallpaperEngineWindow(ctx, () => this.library.engineExe());
  }

  private cfg(): DecorConfig {
    return this.ctx.decorStore.get();
  }

  start(): void {
    this.library.load();
    this.publish();
    void this.library.ensureBuiltinThumbs().then(() => this.publish());
    this.ctx.decorStore.on('change', () => this.publish());
    this.timer = setInterval(() => this.tick(), 10_000);
    this.engine.cleanup();
    void this.syncEngine();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.engine.closeNow();
  }

  /** Decor's sound off/on: kept in the decor settings, applied to Wallpaper Engine now and on every scene it opens. */
  async setMuted(muted: boolean): Promise<void> {
    this.ctx.decorStore.update((d) => {
      d.muted = muted;
    });
    this.publish();
    log.info(muted ? 'Decor muted' : 'Decor sound on');
    await this.engine.setMuted(muted);
  }

  /** The TV reached a Wallpaper Engine wallpaper in the running scene (null: it moved on). */
  showEngine(id: string | null): void {
    const project = id && this.ctx.hub.s.decor.active ? this.library.engineProject(id) : null;
    if (id && !project) log.warn('Wallpaper Engine wallpaper unavailable', { id });
    this.engine.show(project);
  }

  /** Any user input anywhere (phone, controller, TV) resets the idle timer. */
  activity(): void {
    this.lastActivity = Date.now();
    this.ctx.system?.activity();
  }

  context(now = new Date()): DecorContext {
    const { lat, lon } = this.ctx.config.get().location;
    const t = SunCalc.getTimes(now, lat, lon);
    const sun: SunPhase[] = [];
    if (t.sunrise && t.sunset && !Number.isNaN(t.sunrise.getTime())) {
      sun.push(now >= t.sunrise && now < t.sunset ? 'day' : 'night');
      const hour = 3600_000;
      const ms = now.getTime();
      if ((ms >= t.sunset.getTime() - hour && ms <= t.sunset.getTime() + hour / 4) || (ms >= t.sunrise.getTime() - hour / 4 && ms <= t.sunrise.getTime() + hour)) sun.push('golden');
    } else sun.push('day');
    return {
      now,
      weather: weatherKind(this.ctx.hub.s.system.weather?.code),
      season: seasonOf(now, lat),
      sun,
      holidays: holidaysOn(now, [...BUILTIN_HOLIDAYS, ...this.cfg().holidays]),
    };
  }

  /** The scene that plays right now: the owner's pick, else the first enabled matching rule, else the default. */
  pick(now = new Date()): { sceneId: string; rule: Rule | null; chosen: boolean } {
    const cfg = this.cfg();
    if (cfg.chosenSceneId && cfg.scenes.some((s) => s.id === cfg.chosenSceneId)) return { sceneId: cfg.chosenSceneId, rule: null, chosen: true };
    const c = this.context(now);
    for (const r of cfg.rules) {
      if (r.enabled && cfg.scenes.some((s) => s.id === r.sceneId) && ruleMatches(r, c)) return { sceneId: r.sceneId, rule: r, chosen: false };
    }
    return { sceneId: cfg.scenes.some((s) => s.id === cfg.defaultSceneId) ? cfg.defaultSceneId : (cfg.scenes[0]?.id ?? ''), rule: null, chosen: false };
  }

  /** Idle start (TV Settings, phone): on/off and after how many minutes without input on Home. */
  setIdle(change: { enabled?: boolean; minutes?: number }): void {
    this.ctx.decorStore.update((d) => {
      if (change.enabled !== undefined) d.idle.enabled = !!change.enabled;
      if (change.minutes !== undefined) d.idle.minutes = Math.max(1, Math.min(240, Math.round(Number(change.minutes) || 15)));
    });
    this.lastActivity = Date.now(); // count from now, not from the last input
    this.publish();
  }

  /** The owner picks a scene (null: back to the rules). A running scene switches right away. */
  async choose(sceneId: string | null): Promise<void> {
    if (sceneId && !this.cfg().scenes.some((s) => s.id === sceneId)) throw new Error('Unknown scene');
    this.ctx.decorStore.update((d) => {
      d.chosenSceneId = sceneId;
    });
    const s = this.ctx.hub.s;
    if (s.decor.active) await this.startDecor(s.decor.reason ?? 'manual', this.pick().sceneId);
  }

  private lastSync = 0;
  private syncing: Promise<void> | null = null;

  /** Mirrors Wallpaper Engine subscriptions into the library (new ones appear, unsubscribed ones go). One at a time. */
  syncEngine(): Promise<void> {
    this.syncing ??= (async () => {
      this.lastSync = Date.now();
      try {
        if (await this.library.syncWallpaperEngine(this.cfg().wallpaperEngineDir)) this.publish();
      } catch (e) {
        log.warn('Wallpaper Engine sync failed', { error: errMsg(e) });
      } finally {
        this.syncing = null;
      }
    })();
    return this.syncing;
  }

  resolve(sceneId: string): ResolvedScene | null {
    const cfg = this.cfg();
    const scene = cfg.scenes.find((s) => s.id === sceneId);
    if (!scene) return null;
    const playlist = scene.playlistId ? cfg.playlists.find((p) => p.id === scene.playlistId) : null;
    const entries = playlist ? playlist.items : scene.wallpaperId ? [{ wallpaperId: scene.wallpaperId, seconds: 0 }] : [];
    const items = entries
      .map((e) => ({ wallpaper: this.library.get(e.wallpaperId), seconds: e.seconds || cfg.defaultSeconds }))
      .filter((x): x is { wallpaper: NonNullable<typeof x.wallpaper>; seconds: number } => !!x.wallpaper);
    if (!items.length) items.push({ wallpaper: this.library.get('builtin:drift')!, seconds: cfg.defaultSeconds });
    return { id: scene.id, name: scene.name, items, shuffle: playlist?.shuffle ?? false, clock: scene.clock, weather: scene.weather, presetId: scene.presetId };
  }

  private sceneThumb(sceneId: string): string | null {
    const r = this.resolve(sceneId);
    return r?.items.find((i) => i.wallpaper.thumb)?.wallpaper.thumb ?? null;
  }

  publish(): void {
    const cfg = this.cfg();
    const c = this.context();
    const pick = this.pick();
    const sceneName = cfg.scenes.find((s) => s.id === pick.sceneId)?.name ?? '';
    this.ctx.hub.update((s) => {
      s.decor.scenes = cfg.scenes.map((sc) => ({ id: sc.id, name: sc.name, thumb: this.sceneThumb(sc.id) }));
      s.decor.idle = { ...cfg.idle };
      s.decor.muted = !!cfg.muted;
      s.decor.suggested = pick.sceneId ? { sceneId: pick.sceneId, sceneName, rule: pick.rule?.name ?? null, chosen: pick.chosen } : null;
      s.decor.context = { weather: c.weather, season: c.season, sun: c.sun.includes('golden') ? 'golden' : c.sun[0], holidays: c.holidays };
      // Keep a running scene's content fresh when it is edited.
      if (s.decor.active && s.decor.scene) s.decor.scene = this.resolve(s.decor.scene.id) ?? s.decor.scene;
    });
  }

  private tick(): void {
    this.publish();
    if (Date.now() - this.lastSync > 5 * 60_000) void this.syncEngine();
    const s = this.ctx.hub.s;
    const idle = this.cfg().idle;
    if (s.decor.active) {
      // While idle-started decor runs, follow the rules (e.g. switch to the night scene).
      if (s.decor.reason === 'idle') {
        const want = this.pick().sceneId;
        if (want && want !== s.decor.scene?.id) void this.startDecor('idle', want);
      }
      return;
    }
    if (!idleStartAllowed(this.ctx.config.get().features, idle)) return;
    // On HDMI 2 the TV shows the gaming PC: nobody sees ambient mode here, and a game is no idle time.
    if (s.panel.power === 'off' || s.shell.screen !== 'home' || s.panel.input === 'game' || s.gaming.running.length) return;
    if (this.ctx.shell.pid && !s.foreground.launcher) return;
    if (s.player.active || (s.nowPlaying.playing && s.nowPlaying.onThisDevice) || s.sleep.active) return;
    const winIdle = idleMs() ?? Number.POSITIVE_INFINITY;
    const idleFor = Math.min(winIdle, Date.now() - this.lastActivity);
    if (idleFor >= idle.minutes * 60_000) {
      log.info('Idle, starting ambient mode', { minutes: idle.minutes });
      void this.startDecor('idle');
    }
  }

  async startDecor(reason: 'idle' | 'manual', sceneId?: string): Promise<void> {
    const id = sceneId || this.pick().sceneId;
    const scene = this.resolve(id);
    if (!scene) throw new Error('No decor scene configured');
    const s = this.ctx.hub.s;
    const wasActive = s.decor.active;
    if (!wasActive && reason === 'manual' && !s.foreground.launcher && this.ctx.shell.pid) this.ctx.tv.home();
    // Apps left open behind the TV window (Stremio) out of the way: a Wallpaper Engine scene is
    // its own window, and an app could otherwise end up over it with the clock on top.
    if (!wasActive) this.ctx.apps.clearTv();
    // Picture preset per scene (never on HDMI 2, which is locked to Game).
    if (scene.presetId && s.panel.input !== 'game' && scene.presetId !== s.picture.preset) {
      if (!wasActive || this.previousPreset === null) this.previousPreset = s.picture.preset;
      await this.ctx.panel.applyPreset(scene.presetId).catch((e) => log.warn('Scene preset failed', { error: errMsg(e) }));
    }
    this.ctx.hub.update((st) => {
      st.decor.active = true;
      st.decor.reason = reason;
      st.decor.scene = scene;
    });
    if (!wasActive) this.ctx.shell.send({ cmd: 'ambient', on: true });
    log.info('Decor scene started', { scene: scene.name, reason });
  }

  async stopDecor(): Promise<void> {
    if (!this.ctx.hub.s.decor.active) return;
    this.ctx.hub.update((st) => {
      st.decor.active = false;
      st.decor.reason = null;
      st.decor.scene = null;
    });
    this.ctx.shell.send({ cmd: 'ambient', on: false });
    this.engine.show(null);
    this.activity();
    const prev = this.previousPreset;
    this.previousPreset = null;
    if (prev && this.ctx.hub.s.panel.input !== 'game') await this.ctx.panel.applyPreset(prev).catch(() => undefined);
    log.info('Decor stopped');
  }

  next(): void {
    this.ctx.hub.update((st) => {
      st.decor.skip += 1;
    });
  }
}

export { defaultDecor };
