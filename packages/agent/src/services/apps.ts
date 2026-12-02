// App tiles, launching and focus return (§5.4). Apps are configured entries in
// apps.json; exe apps are spawned and their main window brought to the front,
// internal apps are screens or Electron windows in the shell.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_APPS, DEFAULT_HERO, appFeature, featureOn, type AppEntry, type AppTile, type Features } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';
import { resolveCommand, expandEnv } from '../win/tools';
import { bringToTv, closeWindow, findWindow, focusWindow, minimizeOnTv, topLevelWindows } from '../win/windows';
import { StremioNav } from './stremionav';

const log = createLog('apps');

/** Tiles on Home: not hidden by the owner, and not part of a switched-off feature. */
export function visibleEntries(entries: AppEntry[], features: Features): AppEntry[] {
  return entries.filter((a) => {
    if (a.hidden) return false;
    const f = appFeature(a.id);
    return !f || featureOn(features, f);
  });
}

/** Pseudo apps that can be in front but aren't tiles. */
const PSEUDO: AppEntry[] = [
  { id: 'mpv', name: 'Video player', type: 'internal', processNames: ['mpv.exe'], keys: { ok: 'space', back: 'q', playpause: 'space' }, padKeys: true },
];

export class AppService {
  private resolved = new Map<string, string | null>();
  private launched = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private readonly stremioNav = new StremioNav();

  constructor(private ctx: Ctx) {}

  start(): void {
    this.ensureDefaults();
    this.publish();
    this.ctx.appsStore.on('change', () => {
      this.resolved.clear();
      this.publish();
    });
    // Features switched on or off in Advanced Settings: tiles and the TV/phone follow at once.
    let features = JSON.stringify(this.ctx.config.get().features);
    this.ctx.config.on('change', (c) => {
      if (JSON.stringify(c.features) === features) return;
      features = JSON.stringify(c.features);
      this.publish();
      // Rows of a feature switched back on come back now, not at the next scheduled refresh.
      void this.ctx.stremio?.refresh().catch(() => undefined);
      void this.ctx.spotify?.refreshPicks().catch(() => undefined);
      void this.ctx.twitch?.refresh().catch(() => undefined);
    });
    this.timer = setInterval(() => this.refreshRunning(), 4000);
    this.ctx.foreground.on('change', (_w, prev) => this.onForegroundChange(prev));
    this.stremioNav.start();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.stremioNav.stop();
  }

  /** First run: all defaults. Later: defaults added in an update appear once; ones the owner removed stay removed. */
  private ensureDefaults(): void {
    const list = this.ctx.appsStore.get();
    const seen = new Set(this.ctx.config.get().seenDefaultApps);
    if (list.length === 0) this.ctx.appsStore.set(DEFAULT_APPS.map((a, i) => ({ ...a, order: i })));
    else {
      const add = DEFAULT_APPS.filter((d) => !seen.has(d.id) && !list.some((a) => a.id === d.id));
      if (add.length) this.ctx.appsStore.set([...list, ...add.map((a, i) => ({ ...a, order: list.length + i }))]);
    }
    const ids = DEFAULT_APPS.map((d) => d.id);
    if (ids.some((id) => !seen.has(id))) {
      this.ctx.config.update((c) => {
        c.seenDefaultApps = [...new Set([...c.seenDefaultApps, ...ids])];
      });
    }
  }

  /** Closes an app's window (tile options menu). */
  close(id: string): void {
    const app = this.entry(id);
    if (!app) throw new Error(`Unknown app ${id}`);
    if (app.type === 'internal' || app.type === 'web' || app.type === 'url') {
      this.ctx.shell.send({ cmd: 'closeWindows', keep: [] });
      return;
    }
    const w = findWindow({ exeNames: app.processNames });
    if (!w) throw new Error(`${app.name} is not running`);
    closeWindow(w.hwnd);
  }

  /** Hide a tile or move it one place (tile options menu on the TV). */
  edit(id: string, change: { hidden?: boolean; move?: -1 | 1 }): void {
    this.ctx.appsStore.update((list) => {
      list.sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
      const visible = list.filter((a) => !a.hidden);
      const i = list.findIndex((a) => a.id === id);
      if (i < 0) throw new Error(`Unknown app ${id}`);
      if (change.hidden !== undefined) list[i].hidden = change.hidden;
      if (change.move) {
        const vi = visible.findIndex((a) => a.id === id);
        const other = visible[vi + change.move];
        if (other) {
          const j = list.findIndex((a) => a.id === other.id);
          [list[i], list[j]] = [list[j], list[i]];
        }
      }
      list.forEach((a, k) => (a.order = k));
    });
  }

  entries(): AppEntry[] {
    return [...this.ctx.appsStore.get()].sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  }

  entry(id: string): AppEntry | undefined {
    const saved = this.ctx.appsStore.get().find((a) => a.id === id);
    if (!saved) return PSEUDO.find((a) => a.id === id);
    // Launch behaviour added later (window, environment) still applies to apps saved before it.
    const d = DEFAULT_APPS.find((a) => a.id === id);
    return d ? { ...saved, env: saved.env ?? d.env, fullscreen: saved.fullscreen ?? d.fullscreen } : saved;
  }

  appIdForExe(exeName: string): string | null {
    const all = [...this.ctx.appsStore.get(), ...PSEUDO];
    return all.find((a) => a.processNames?.some((p) => p.toLowerCase() === exeName))?.id ?? null;
  }

  /** Resolved executable path (or shell: URI) for an exe app, null when not installed. */
  executable(app: AppEntry): string | null {
    if (app.type !== 'exe' && app.type !== 'uwp') return null;
    if (this.resolved.has(app.id)) return this.resolved.get(app.id)!;
    let hit: string | null = null;
    for (const c of [app.command, ...(app.candidates ?? [])]) {
      if (!c) continue;
      hit = resolveCommand(c);
      if (hit) break;
    }
    this.resolved.set(app.id, hit);
    return hit;
  }

  private tile(app: AppEntry): AppTile {
    const available = app.type === 'exe' || app.type === 'uwp' ? !!this.executable(app) : true;
    return {
      id: app.id,
      name: app.name,
      type: app.type,
      icon: app.icon ?? (app.type === 'web' ? 'web' : 'app'),
      tint: app.tint ?? ['#2a2f3a', '#15181e'],
      available,
      running: false,
      art: this.ctx.art?.artFor(app.id) ?? { hero: null, hero4k: null, heroBlur: null, logo: null, grid: null, cover: null, colors: [] },
    };
  }

  publish(): void {
    const features = { ...this.ctx.config.get().features };
    const tiles = visibleEntries(this.entries(), features).map((a) => this.tile(a));
    this.ctx.hub.update((s) => {
      s.apps = tiles;
      s.ui.features = features;
    });
    this.refreshRunning();
  }

  private refreshRunning(): void {
    const windows = topLevelWindows();
    const names = new Set(windows.map((w) => w.exeName));
    const running = new Set(
      this.entries()
        .filter((a) => a.processNames?.some((p) => names.has(p.toLowerCase())))
        .map((a) => a.id),
    );
    const child = this.ctx.hub.s.shell.childWindow;
    if (child) running.add(child);
    const changed = this.ctx.hub.s.apps.some((t) => t.running !== running.has(t.id));
    if (changed) {
      this.ctx.hub.update((s) => {
        for (const t of s.apps) t.running = running.has(t.id);
      });
    }
  }

  hero(id: string) {
    const app = this.entry(id);
    return { ...(DEFAULT_HERO[id] ?? { eyebrow: app?.type === 'web' ? 'Shortcut' : 'App', line: app?.url ?? '', primary: 'Open' }), ...(app?.hero ?? {}) };
  }

  async launch(id: string, action?: string): Promise<void> {
    const app = this.entry(id);
    if (!app) throw new Error(`Unknown app ${id}`);
    log.info('Launch', { id, action });
    if (app.command !== 'decor') await this.ctx.decor.stopDecor();
    // Watching something else pauses YouTube; games don't (Moonlight, the gaming PC).
    if (id === 'stremio' || id === 'twitch') this.ctx.tv.pauseYouTube(`${app.name} opened`);
    const shell = this.ctx.shell;

    switch (app.type) {
      case 'web':
        shell.send({ cmd: 'openWindow', kind: 'web', url: app.url ?? 'about:blank', appId: app.id, toolbar: false });
        return;
      case 'url':
        shell.send({ cmd: 'openWindow', kind: 'browser', url: app.url ?? 'about:blank', appId: app.id, toolbar: true });
        return;
      case 'internal':
        return this.launchInternal(app, action);
      case 'uwp':
      case 'exe': {
        if (app.id === 'spotify' && action !== 'open') {
          shell.send({ cmd: 'screen', screen: 'nowplaying' });
          this.ctx.tv.focusLauncher();
          return;
        }
        if (app.id === 'stremio' && action?.startsWith('episode:')) {
          // A new episode of a series in the library: its streams ("episode:tt0903747:2:5").
          const [, id, season, episode] = action.split(':');
          if (!this.executable(app)) throw new Error('Stremio is not installed');
          return this.openInApp(app, this.ctx.stremio.episodeLink(id, Number(season), Number(episode)));
        }
        if (app.id === 'stremio' && action?.startsWith('detail:')) {
          // A title from the library: its page in Stremio ("detail:series:tt0903747").
          const [, type, ...rest] = action.split(':');
          if (!this.executable(app)) throw new Error('Stremio is not installed');
          return this.openInApp(app, this.ctx.stremio.detailLink(type, rest.join(':')));
        }
        if (app.id === 'stremio' && action?.startsWith('resume')) {
          const wanted = action.split(':')[1];
          const cw = this.ctx.hub.s.continueWatching;
          const item = wanted ? cw.find((i) => i.id === wanted) : cw[0];
          if (item?.deepLink) {
            if (!this.executable(app)) throw new Error('Stremio is not installed');
            return this.resumeStremio(app, item.id, item.deepLink);
          }
        }
        if (app.id === 'mirror') return this.launchMirror(app, action);
        if (app.id === 'moonlight' && action === 'secondary') {
          await this.ctx.panel.setInput('game');
          return;
        }
        return this.launchExe(app);
      }
    }
  }

  private async launchInternal(app: AppEntry, action?: string): Promise<void> {
    const shell = this.ctx.shell;
    const cfg = this.ctx.config.get();
    switch (app.command) {
      case 'youtube': {
        const url = action === 'secondary' ? `${cfg.integrations.youtube.url}#/settings` : cfg.integrations.youtube.url;
        shell.send({ cmd: 'openWindow', kind: 'youtube', url, appId: 'youtube', userAgent: cfg.integrations.youtube.userAgent });
        return;
      }
      case 'browser':
        shell.send({ cmd: 'openWindow', kind: 'browser', url: app.url ?? 'https://www.google.com', appId: 'browser', toolbar: true });
        return;
      case 'twitch':
        shell.send({ cmd: 'screen', screen: 'twitch' });
        break;
      case 'photos':
        shell.send({ cmd: 'screen', screen: 'photos', params: { slideshow: action === 'secondary' } });
        break;
      case 'decor':
        if (action === 'secondary') shell.send({ cmd: 'screen', screen: 'decor' });
        else await this.ctx.decor.startDecor('manual');
        break;
      default:
        shell.send({ cmd: 'screen', screen: app.command ?? 'home' });
    }
    this.ctx.tv.focusLauncher();
  }

  /** Phone mirror: "Pair a phone" shows the QR; otherwise find the phone on the Wi-Fi and start scrcpy for it. */
  private async launchMirror(app: AppEntry, action?: string): Promise<void> {
    if (!this.executable(app)) throw new Error('scrcpy is not installed');
    const mirror = this.ctx.phoneMirror;
    if (action === 'secondary') return mirror.pair();
    if (!findWindow({ exeNames: app.processNames })) {
      const phone = await mirror.connect();
      if (!phone) return;
      await this.launchExe(app, { args: mirror.scrcpyArgs(phone), logFile: mirror.logFile, onExit: (code) => mirror.ended(code) });
    } else {
      await this.launchExe(app);
    }
    if (findWindow({ exeNames: app.processNames })) mirror.shown();
  }

  private async launchExe(app: AppEntry, opts: { args?: string[]; logFile?: string; onExit?: (code: number | null) => void } = {}): Promise<void> {
    const exe = this.executable(app);
    if (!exe) throw new Error(`${app.name} is not installed (looked for ${app.command})`);
    // Already running: just bring it forward.
    const existing = findWindow({ exeNames: app.processNames, pids: this.launched.has(app.id) ? [this.launched.get(app.id)!] : [] });
    if (existing) {
      this.show(app, existing.hwnd);
      // Windows sometimes hands focus back (e.g. to a window that was just created); try once more.
      setTimeout(() => {
        if (this.ctx.foreground.current?.hwnd !== existing.hwnd) focusWindow(existing.hwnd);
      }, 450);
      return;
    }
    if (exe.startsWith('shell:')) {
      spawn('explorer.exe', [exe], { detached: true, stdio: 'ignore' }).unref();
    } else {
      // Output to a file, not a pipe: the app outlives an agent restart.
      const out = opts.logFile ? fs.openSync(opts.logFile, 'w') : 'ignore';
      const child = spawn(exe, (opts.args ?? app.args ?? []).map(expandEnv), { cwd: path.dirname(exe), detached: true, stdio: ['ignore', out, out], env: this.envFor(app) });
      if (typeof out === 'number') fs.closeSync(out);
      child.on('error', (e) => log.error('Launch failed', { id: app.id, error: errMsg(e) }));
      if (child.pid) this.launched.set(app.id, child.pid);
      child.on('exit', (code) => {
        opts.onExit?.(code);
        this.onAppExit(app.id);
      });
      child.unref();
    }
    await this.showWhenOpen(app);
  }

  /** The process environment for an app (its `env`, e.g. browser flags). */
  private envFor(app: AppEntry): NodeJS.ProcessEnv {
    return { ...process.env, ...Object.fromEntries(Object.entries(app.env ?? {}).map(([k, v]) => [k, expandEnv(v)])) };
  }

  /** In front of the TV window, and full screen on the TV for apps that should fill it. */
  private show(app: AppEntry, hwnd: number): void {
    bringToTv(hwnd, this.ctx.shell.hwnd, !!app.fullscreen);
    if (app.id === 'stremio') void this.stremioNav.ensure();
  }

  /** Waits for the app's window (launchers like Spotify spawn other processes), then shows it. */
  private async showWhenOpen(app: AppEntry): Promise<void> {
    const until = Date.now() + 20_000;
    while (Date.now() < until) {
      await sleep(300);
      const w = findWindow({ exeNames: app.processNames, pids: this.launched.has(app.id) ? [this.launched.get(app.id)!] : [] });
      if (w) {
        this.show(app, w.hwnd);
        setTimeout(() => focusWindow(w.hwnd), 600); // some apps steal focus back to a splash
        return;
      }
    }
    log.warn('App window did not appear', { id: app.id });
  }

  /**
   * A deep link (stremio://…) handed straight to the app's executable, the way Windows would,
   * but with the app's environment, and its window brought in front afterwards (through
   * Explorer it opened behind the TV window).
   */
  private async openInApp(app: AppEntry, uri: string): Promise<void> {
    const exe = this.executable(app);
    if (!exe || exe.startsWith('shell:')) return this.openUri(uri);
    log.info('Open in app', { id: app.id, uri });
    const child = spawn(exe, [uri], { cwd: path.dirname(exe), detached: true, stdio: 'ignore', env: this.envFor(app) });
    child.on('error', (e) => log.error('Launch failed', { id: app.id, error: errMsg(e) }));
    child.unref();
    await this.showWhenOpen(app);
  }

  /**
   * Resume: Stremio's own Continue watching knows the stream used last and where it stopped, so
   * ask its page for that (straight into the player). A stremio:// link can only open the
   * episode's stream list, which is the fallback when Stremio runs without the debugging port.
   */
  private async resumeStremio(app: AppEntry, id: string, fallback: string): Promise<void> {
    const running = findWindow({ exeNames: app.processNames });
    if (!running) await this.launchExe(app); // started here, so with the debugging port
    const how = await this.stremioNav.resume(id, running ? 6000 : 25_000);
    if (how) {
      log.info('Resumed in Stremio', { id, how });
      const w = findWindow({ exeNames: app.processNames });
      if (w) this.show(app, w.hwnd);
      return;
    }
    log.info('Stremio did not answer; opening the episode page instead', { id });
    return this.openInApp(app, fallback);
  }

  openUri(uri: string): void {
    log.info('Open URI', { uri });
    spawn('explorer.exe', [uri], { detached: true, stdio: 'ignore' }).unref();
  }

  private onAppExit(id: string): void {
    this.launched.delete(id);
    if (this.ctx.hub.s.foreground.appId === id || !this.ctx.foreground.current) {
      log.info('App exited, back to launcher', { id });
      this.ctx.tv.home();
    }
  }

  /** Foreground went from an app to nothing (closed window): return to the launcher. */
  private onForegroundChange(prev: { exeName: string } | null): void {
    const now = this.ctx.foreground.current;
    if (prev && now && now.exeName === 'explorer.exe' && this.appIdForExe(prev.exeName)) {
      setTimeout(() => {
        if (this.ctx.foreground.current?.exeName === 'explorer.exe') this.ctx.tv.focusLauncher();
      }, 700);
    }
  }

  /** Minimises the windows of known apps (Stremio, Spotify, the video player…) that sit on the TV, e.g. before decor. */
  clearTv(): string[] {
    const names = [...this.entries(), ...PSEUDO].filter((a) => a.type === 'exe' || a.type === 'uwp' || a.id === 'mpv').flatMap((a) => a.processNames ?? []);
    const done = minimizeOnTv(names, this.ctx.shell.hwnd);
    if (done.length) log.info('Minimised apps on the TV', { apps: done });
    return done;
  }

  /** On Home: close the app in front unless it should keep running (§5.4). */
  closeForegroundIfNotKeepAlive(): void {
    const fg = this.ctx.foreground.current;
    if (!fg || this.ctx.foreground.isLauncher(fg)) return;
    const id = this.appIdForExe(fg.exeName);
    const app = id ? this.entry(id) : undefined;
    if (app && !app.keepAlive && app.id !== 'mpv' && app.type === 'exe') {
      log.info('Closing app on Home', { id });
      closeWindow(fg.hwnd);
    }
  }

  // ───── Web shortcuts (Add tile) ─────

  addShortcut(name: string, url: string): AppEntry {
    let u = url.trim();
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    const parsed = new URL(u);
    const id = `web-${parsed.hostname.replace(/[^a-z0-9]+/gi, '-')}-${Date.now().toString(36).slice(-4)}`;
    const entry: AppEntry = {
      id,
      name: name.trim() || parsed.hostname.replace(/^www\./, ''),
      type: 'web',
      url: u,
      icon: 'web',
      tint: ['#33404f', '#1a2029'],
      order: this.entries().length,
    };
    this.ctx.appsStore.update((list) => {
      list.push(entry);
    });
    return entry;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
