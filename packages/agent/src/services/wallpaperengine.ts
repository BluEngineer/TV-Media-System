// Wallpaper Engine wallpapers that only Wallpaper Engine can draw: scenes (clocks, audio
// visualisers, particles) and presets. During ambient mode Wallpaper Engine renders one in
// its own window (`-playInWindow`), which the agent makes borderless, fits to the TV's
// monitor and keeps directly above the TV window. The TV window keeps keyboard focus, so
// remote keys still end ambient mode. Wallpaper Engine ignores topmost changes on its
// window, so instead the (always-on-top) TV window is dropped just below it, and put back
// on top when the wallpaper closes. Switching wallpapers reuses the same window.

import { execFile, execFileSync, spawn } from 'node:child_process';
import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';
import { win, type Win32 } from '../win/ffi';
import { moveMouseTo } from '../win/input';
import { monitorRect, physical, rectOf, type Rect } from '../win/windows';

const log = createLog('wallpaper-engine');

const WINDOW_NAME = 'TVOS Decor';
const WINDOW_CLASS = 'WPEOverlappedWallpaper';
const GWL_STYLE = -16;
const GWL_EXSTYLE = -20;
const WS_POPUP = 0x80000000;
const WS_FRAME = 0x00c00000 | 0x00040000 | 0x00080000 | 0x00020000 | 0x00010000; // caption, sizing border, menu, min/max
const WS_EX_TOOLWINDOW = 0x80; // no taskbar button
const WS_EX_APPWINDOW = 0x40000;
const WS_EX_NOACTIVATE = 0x08000000; // clicks never take focus from the TV window
const WS_EX_TOPMOST = 0x8;
const HWND_TOP = 0;
const HWND_TOPMOST = -1;
const GW_HWNDNEXT = 2;
const SWP_NOSIZE = 0x1;
const SWP_NOMOVE = 0x2;
const SWP_NOZORDER = 0x4;
const SWP_NOACTIVATE = 0x10;
const SWP_FRAMECHANGED = 0x20;
const SWP_SHOWWINDOW = 0x40;

function run(exe: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) =>
    execFile(exe, args, { timeout: 15_000, windowsHide: true }, (e) => (e ? reject(e) : resolve())),
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class WallpaperEngineWindow {
  /** project.json currently shown, and its window. */
  private shown: string | null = null;
  private hwnd = 0;
  /**
   * Whether the TV window was always-on-top before a wallpaper took that over (production
   * full screen: yes; a windowed dev TV: no). Only then does it get it back: a TV window left
   * on top of everything would hide the YouTube window and apps opened later.
   */
  private tvTopmost: boolean | null = null;
  private timer: NodeJS.Timeout | undefined;
  private burstTimer: NodeJS.Timeout | undefined;
  /** Latest request; a burst of requests ends in one open or close, never a backlog. */
  private want: string | null = null;
  private working = false;

  constructor(
    private ctx: Ctx,
    private exe: () => string | null,
  ) {}

  /** Shows a Wallpaper Engine project (its project.json) over the TV, or closes it (null). */
  show(project: string | null): void {
    this.want = project;
    if (!this.working) void this.work();
  }

  private async work(): Promise<void> {
    this.working = true;
    try {
      let done: string | null | undefined;
      while (done !== this.want) {
        const target = this.want;
        await (target ? this.open(target) : this.close()).catch((e) => log.warn('Wallpaper Engine failed', { error: errMsg(e) }));
        done = target;
      }
    } finally {
      this.working = false;
    }
  }

  /** Phone tilt (-1..1 from the middle): puts the cursor over the wallpaper there, as mouse input. Only while one shows. */
  pointAt(nx: number, ny: number): void {
    const w = win();
    if (!w || !this.hwnd || !Number.isFinite(nx) || !Number.isFinite(ny) || !w.IsWindow(this.hwnd)) return;
    const c = (v: number) => Math.max(-1, Math.min(1, v));
    physical(w, () => {
      const tv = this.tvRect(w);
      if (!tv) return;
      moveMouseTo(tv.x + tv.w / 2 + c(nx) * (tv.w / 2 - 1), tv.y + tv.h / 2 + c(ny) * (tv.h / 2 - 1));
    });
  }

  /** Closes a window left over from an earlier agent run. */
  cleanup(): void {
    const w = win();
    if (w?.FindWindowW(WINDOW_CLASS, WINDOW_NAME)) this.show(null);
  }

  /** On shutdown: close right away (no queue). */
  closeNow(): void {
    clearInterval(this.timer);
    clearInterval(this.burstTimer);
    const w = win();
    const exe = this.exe();
    if (!w || !exe || !w.FindWindowW(WINDOW_CLASS, WINDOW_NAME)) return;
    try {
      execFileSync(exe, ['-control', 'closeWallpaper', '-location', WINDOW_NAME], { timeout: 3000, windowsHide: true });
    } catch {
      /* Wallpaper Engine gone */
    }
    this.restoreTv(w);
  }

  private async open(project: string): Promise<void> {
    const w = win();
    const exe = this.exe();
    if (!w) return;
    if (!exe) {
      log.warn('Wallpaper Engine is not installed; showing the preview image instead');
      return;
    }
    const tv = physical(w, () => this.tvRect(w));
    if (!tv) {
      log.warn('TV window not found; not showing the Wallpaper Engine wallpaper');
      return;
    }
    if (project === this.shown && this.hwnd && w.IsWindow(this.hwnd)) return;
    await this.ensureRunning(exe);
    // The window first appears framed on the main screen: pin it the moment it exists, not
    // when the command returns (~0.3 s later).
    let failed: unknown = null;
    const opening = run(exe, ['-control', 'openWallpaper', '-file', project, '-playInWindow', WINDOW_NAME, '-width', String(tv.w), '-height', String(tv.h)]).catch((e) => {
      failed = e;
    });
    const t0 = Date.now();
    let hwnd = 0;
    while (!(hwnd = w.FindWindowW(WINDOW_CLASS, WINDOW_NAME)) && !failed && Date.now() - t0 < 10_000) await sleep(20);
    if (!hwnd) {
      if (failed) throw failed;
      log.warn('Wallpaper Engine did not open its window', { project });
      return;
    }
    this.hwnd = hwnd;
    this.shown = project;
    this.pin();
    this.burst();
    this.timer ??= setInterval(() => this.pin(), 250);
    await opening;
    log.info('Showing Wallpaper Engine wallpaper', { project, ms: Date.now() - t0 });
  }

  /** While a wallpaper loads, Wallpaper Engine moves and resizes its windows a few times: pin every 50 ms for 3 s. */
  private burst(): void {
    clearInterval(this.burstTimer);
    const until = Date.now() + 3000;
    this.burstTimer = setInterval(() => {
      if (Date.now() < until) return this.pin();
      clearInterval(this.burstTimer);
      this.burstTimer = undefined;
    }, 50);
  }

  private async close(): Promise<void> {
    clearInterval(this.timer);
    clearInterval(this.burstTimer);
    this.timer = this.burstTimer = undefined;
    const w = win();
    const exe = this.exe();
    const open = !!w?.FindWindowW(WINDOW_CLASS, WINDOW_NAME);
    this.hwnd = 0;
    this.shown = null;
    if (!w || !exe || !open) return;
    await run(exe, ['-control', 'closeWallpaper', '-location', WINDOW_NAME]).catch(() => undefined);
    this.restoreTv(w);
    log.info('Closed Wallpaper Engine wallpaper');
  }

  /** Wallpaper Engine has to be running for its -control commands; start it if needed. */
  private async ensureRunning(exe: string): Promise<void> {
    if (await this.running()) return;
    log.info('Starting Wallpaper Engine');
    spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    const t0 = Date.now();
    while (!(await this.running()) && Date.now() - t0 < 20_000) await sleep(500);
    await sleep(4000); // it takes a moment to accept commands
  }

  private running(): Promise<boolean> {
    return new Promise((resolve) =>
      execFile('tasklist', ['/FI', 'IMAGENAME eq wallpaper*', '/FI', 'STATUS eq RUNNING', '/NH'], { windowsHide: true, timeout: 5000 }, (e, out) =>
        resolve(!e && /wallpaper(32|64)\.exe/i.test(out)),
      ),
    );
  }

  /** The monitor the TV window is on. */
  private tvRect(w: Win32): Rect | null {
    const tv = this.ctx.shell.hwnd;
    return tv && w.IsWindow(tv) ? monitorRect(w, tv) : null;
  }

  /**
   * Keeps the window borderless, over the TV's whole monitor, with the TV window right
   * below it. Runs 4× a second (every 50 ms while a wallpaper loads): Wallpaper Engine
   * moves and resizes its windows when a wallpaper loads, and the TV window goes back on
   * top whenever it is focused.
   */
  private pin(): void {
    const w = win();
    const hwnd = this.hwnd;
    if (!w || !hwnd) return;
    if (!w.IsWindow(hwnd)) {
      // Closed from Wallpaper Engine's side (or it quit).
      clearInterval(this.timer);
      clearInterval(this.burstTimer);
      this.timer = this.burstTimer = undefined;
      this.hwnd = 0;
      this.shown = null;
      this.restoreTv(w);
      return;
    }
    physical(w, () => {
      const tv = this.tvRect(w);
      if (!tv) return;
      if (this.tvTopmost === null) {
        const shell = this.ctx.shell.hwnd;
        this.tvTopmost = !!shell && w.IsWindow(shell) && !!((w.GetWindowLongPtrW(shell, GWL_EXSTYLE) >>> 0) & WS_EX_TOPMOST);
      }
      const style = w.GetWindowLongPtrW(hwnd, GWL_STYLE) >>> 0;
      const ex = w.GetWindowLongPtrW(hwnd, GWL_EXSTYLE) >>> 0;
      const wantStyle = ((style & ~WS_FRAME) | WS_POPUP) >>> 0;
      const wantEx = ((ex | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) & ~WS_EX_APPWINDOW) >>> 0;
      let flags = 0;
      if (style !== wantStyle) {
        w.SetWindowLongPtrW(hwnd, GWL_STYLE, wantStyle | 0);
        flags = SWP_FRAMECHANGED;
      }
      if (ex !== wantEx) {
        w.SetWindowLongPtrW(hwnd, GWL_EXSTYLE, wantEx | 0);
        flags = SWP_FRAMECHANGED;
      }
      const r = rectOf(w, hwnd);
      if (flags || r.x !== tv.x || r.y !== tv.y || r.w !== tv.w || r.h !== tv.h) {
        w.SetWindowPos(hwnd, 0, tv.x, tv.y, tv.w, tv.h, SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW | flags);
      }
      // It draws into a child window that it keeps where its title bar used to end (8 px in,
      // 31 px down), which left a black bar at the top: pin every child to the whole window.
      for (let child = w.FindWindowExW(hwnd, 0, null, null); child; child = w.FindWindowExW(hwnd, child, null, null)) {
        const c = rectOf(w, child);
        if (c.x !== tv.x || c.y !== tv.y || c.w !== tv.w || c.h !== tv.h) w.SetWindowPos(child, 0, 0, 0, tv.w, tv.h, SWP_NOZORDER | SWP_NOACTIVATE);
      }
      // Above every normal window (an app such as Stremio can still be open behind the TV
      // window), then the TV window right below it.
      w.SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
      const shell = this.ctx.shell.hwnd;
      if (shell && w.GetWindow(hwnd, GW_HWNDNEXT) !== shell) w.SetWindowPos(shell, hwnd, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    });
  }

  /** The full-screen TV window is always on top while it has focus; put that back after the wallpaper closes. */
  private restoreTv(w: Win32): void {
    const was = this.tvTopmost;
    this.tvTopmost = null;
    if (!was) return;
    const shell = this.ctx.shell.hwnd;
    if (!shell || !w.IsWindow(shell) || w.GetForegroundWindow() !== shell) return;
    if (!((w.GetWindowLongPtrW(shell, GWL_EXSTYLE) >>> 0) & WS_EX_TOPMOST)) w.SetWindowPos(shell, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
  }
}
