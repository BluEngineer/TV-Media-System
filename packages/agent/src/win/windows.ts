// Window and process helpers: foreground detection, finding an app's main window,
// and bringing a window to the front despite Windows' foreground lock (§5.4).

import path from 'node:path';
import { win, type Win32 } from './ffi';
import { click, moveMouse, moveMouseTo, nudgeForegroundLock, scroll } from './input';
import { createLog } from '../log';

const log = createLog('windows');

const SW_RESTORE = 9;
const SW_SHOW = 5;
const SW_SHOWMINNOACTIVE = 7;
const GWL_STYLE = -16;
const WS_FRAME = 0x00c00000 | 0x00040000; // caption, sizing border
const HWND_TOP = 0;
const HWND_NOTOPMOST = -2;
const SWP_NOSIZE = 0x1;
const SWP_NOMOVE = 0x2;
const SWP_NOZORDER = 0x4;
const SWP_NOACTIVATE = 0x10;
const SWP_FRAMECHANGED = 0x20;
const SWP_SHOWWINDOW = 0x40;
const MONITOR_DEFAULTTONEAREST = 2;
const DPI_PER_MONITOR_AWARE_V2 = -4;
const GW_OWNER = 4;
const WM_CLOSE = 0x0010;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

const exeCache = new Map<number, { exe: string; at: number }>();

export function processImage(pid: number): string | null {
  const w = win();
  if (!w || !pid) return null;
  const hit = exeCache.get(pid);
  if (hit && Date.now() - hit.at < 30_000) return hit.exe;
  const h = w.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
  if (!h) return null;
  try {
    const buf = Buffer.alloc(1024);
    const size = [512];
    if (!w.QueryFullProcessImageNameW(h, 0, buf, size)) return null;
    const full = buf.toString('utf16le', 0, size[0] * 2);
    exeCache.set(pid, { exe: full, at: Date.now() });
    return full;
  } finally {
    w.CloseHandle(h);
  }
}

export function windowTitle(hwnd: number): string {
  const w = win();
  if (!w || !hwnd) return '';
  const len = w.GetWindowTextLengthW(hwnd);
  if (len <= 0) return '';
  const buf = Buffer.alloc((len + 1) * 2);
  const n = w.GetWindowTextW(hwnd, buf, len + 1);
  return buf.toString('utf16le', 0, n * 2);
}

export function windowPid(hwnd: number): number {
  const w = win();
  if (!w || !hwnd) return 0;
  const pid = [0];
  w.GetWindowThreadProcessId(hwnd, pid);
  return pid[0];
}

export interface WindowInfo {
  hwnd: number;
  pid: number;
  exe: string;
  exeName: string;
  title: string;
}

export function foregroundWindow(): WindowInfo | null {
  const w = win();
  if (!w) return null;
  const hwnd = w.GetForegroundWindow();
  if (!hwnd) return null;
  const pid = windowPid(hwnd);
  const exe = processImage(pid) ?? '';
  return { hwnd, pid, exe, exeName: path.basename(exe).toLowerCase(), title: windowTitle(hwnd) };
}

/** Visible, unowned top-level windows with a title. */
export function topLevelWindows(): WindowInfo[] {
  const w = win();
  if (!w) return [];
  const out: WindowInfo[] = [];
  w.EnumWindows((hwnd: number) => {
    if (w.IsWindowVisible(hwnd) && !w.GetWindow(hwnd, GW_OWNER) && w.GetWindowTextLengthW(hwnd) > 0) {
      const pid = windowPid(hwnd);
      const exe = processImage(pid) ?? '';
      out.push({ hwnd, pid, exe, exeName: path.basename(exe).toLowerCase(), title: windowTitle(hwnd) });
    }
    return true;
  }, 0);
  return out;
}

export function findWindow(match: { pids?: number[]; exeNames?: string[] }): WindowInfo | null {
  const names = (match.exeNames ?? []).map((n) => n.toLowerCase());
  return (
    topLevelWindows().find((wi) => (match.pids?.includes(wi.pid) ?? false) || (names.length > 0 && names.includes(wi.exeName))) ?? null
  );
}

/**
 * Brings a window to the foreground. Windows only lets the process that owns the
 * last input event steal focus, so: restore if minimised, inject a harmless key
 * event, attach to the current foreground thread's input queue, then set it.
 */
export function focusWindow(hwnd: number): boolean {
  const w = win();
  if (!w || !hwnd || !w.IsWindow(hwnd)) return false;
  if (w.GetForegroundWindow() === hwnd) return true;
  if (w.IsIconic(hwnd)) w.ShowWindow(hwnd, SW_RESTORE);
  else w.ShowWindow(hwnd, SW_SHOW);

  const fg = w.GetForegroundWindow();
  const fgThread = fg ? w.GetWindowThreadProcessId(fg, [0]) : 0;
  const me = w.GetCurrentThreadId();
  nudgeForegroundLock();
  const attached = fgThread && fgThread !== me ? w.AttachThreadInput(me, fgThread, true) : false;
  try {
    w.BringWindowToTop(hwnd);
    w.SetForegroundWindow(hwnd);
  } finally {
    if (attached) w.AttachThreadInput(me, fgThread, false);
  }
  const ok = w.GetForegroundWindow() === hwnd;
  if (!ok) log.debug('focusWindow did not take', { hwnd, fg: w.GetForegroundWindow() });
  return ok;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Runs `fn` with physical-pixel coordinates (the TV and the laptop screen use different scaling). */
export function physical<T>(w: Win32, fn: () => T): T {
  const prev = w.SetThreadDpiAwarenessContext?.(DPI_PER_MONITOR_AWARE_V2) ?? 0;
  try {
    return fn();
  } finally {
    if (prev) w.SetThreadDpiAwarenessContext?.(prev);
  }
}

export function rectOf(w: Win32, hwnd: number): Rect {
  const r = Buffer.alloc(16);
  w.GetWindowRect(hwnd, r);
  return { x: r.readInt32LE(0), y: r.readInt32LE(4), w: r.readInt32LE(8) - r.readInt32LE(0), h: r.readInt32LE(12) - r.readInt32LE(4) };
}

/** The whole monitor a window is on (call inside `physical`). */
export function monitorRect(w: Win32, hwnd: number): Rect | null {
  const info = Buffer.alloc(40);
  info.writeUInt32LE(40, 0);
  if (!w.GetMonitorInfoW(w.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), info)) return null;
  const x = info.readInt32LE(4);
  const y = info.readInt32LE(8);
  return { x, y, w: info.readInt32LE(12) - x, h: info.readInt32LE(16) - y };
}

/**
 * Brings an app's window in front of the TV window: the TV window gives up "always on top"
 * first (it holds it while focused), so the app shows even if Windows refuses the focus change.
 * With `fill`, the app also goes full screen on the TV (the TV window's monitor), without a
 * border, the way Stremio's own full screen looks.
 */
/**
 * Minimises (without taking focus) the windows of these programs that sit on the TV's monitor.
 * Returns their exe names. Decor uses it: a Wallpaper Engine scene is its own window and an
 * app left open behind the TV window (Stremio) could otherwise end up over it.
 */
export function minimizeOnTv(exeNames: string[], tvHwnd: number | null): string[] {
  const w = win();
  if (!w || !tvHwnd || !w.IsWindow(tvHwnd)) return [];
  const names = new Set(exeNames.map((n) => n.toLowerCase()));
  const done: string[] = [];
  physical(w, () => {
    const tv = monitorRect(w, tvHwnd);
    if (!tv) return;
    for (const t of topLevelWindows()) {
      if (!names.has(t.exeName) || w.IsIconic(t.hwnd)) continue;
      const r = rectOf(w, t.hwnd);
      const overlaps = r.x < tv.x + tv.w && r.x + r.w > tv.x && r.y < tv.y + tv.h && r.y + r.h > tv.y;
      if (!overlaps) continue;
      w.ShowWindow(t.hwnd, SW_SHOWMINNOACTIVE);
      done.push(t.exeName);
    }
  });
  return done;
}

export function bringToTv(hwnd: number, tvHwnd: number | null, fill: boolean): void {
  const w = win();
  if (!w || !hwnd || !w.IsWindow(hwnd)) return;
  const tvOk = !!tvHwnd && w.IsWindow(tvHwnd);
  physical(w, () => {
    const tv = fill && tvOk ? monitorRect(w, tvHwnd!) : null;
    if (tv) {
      if (w.IsIconic(hwnd) || w.IsZoomed(hwnd)) w.ShowWindow(hwnd, SW_RESTORE);
      const style = w.GetWindowLongPtrW(hwnd, GWL_STYLE) >>> 0;
      const borderless = (style & ~WS_FRAME) >>> 0;
      if (style !== borderless) w.SetWindowLongPtrW(hwnd, GWL_STYLE, borderless | 0);
      const r = rectOf(w, hwnd);
      if (style !== borderless || r.x !== tv.x || r.y !== tv.y || r.w !== tv.w || r.h !== tv.h) {
        w.SetWindowPos(hwnd, HWND_TOP, tv.x, tv.y, tv.w, tv.h, SWP_FRAMECHANGED | SWP_SHOWWINDOW);
        log.info('Put the app full screen on the TV', { hwnd });
      }
    }
    if (tvOk) w.SetWindowPos(tvHwnd!, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    w.SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
  });
  focusWindow(hwnd);
}

/**
 * Puts a window back over the whole TV without touching focus or stacking, for apps that resize
 * themselves (scrcpy fits its window to the phone each time the phone rotates). True when it
 * had to.
 */
export function fitToTv(hwnd: number, tvHwnd: number | null): boolean {
  const w = win();
  if (!w || !hwnd || !tvHwnd || !w.IsWindow(hwnd) || !w.IsWindow(tvHwnd) || w.IsIconic(hwnd)) return false;
  return physical(w, () => {
    const tv = monitorRect(w, tvHwnd);
    if (!tv) return false;
    const r = rectOf(w, hwnd);
    if (r.x === tv.x && r.y === tv.y && r.w === tv.w && r.h === tv.h) return false;
    if (w.IsZoomed(hwnd)) w.ShowWindow(hwnd, SW_RESTORE);
    w.SetWindowPos(hwnd, 0, tv.x, tv.y, tv.w, tv.h, SWP_NOZORDER | SWP_NOACTIVATE);
    return true;
  });
}

// ───── The phone's trackpad, kept on the TV ─────
//
// The trackpad moves the cursor from wherever it is, and on a PC with more screens that can
// be a laptop screen next to the TV, where taps would click on things nobody sees. So the
// first move brings the cursor to the middle of the TV, moves don't leave the TV's edges,
// and taps and scrolls only act while the cursor is on the TV.

function cursorAt(w: Win32): { x: number; y: number } {
  const p = Buffer.alloc(8);
  w.GetCursorPos(p);
  return { x: p.readInt32LE(0), y: p.readInt32LE(4) };
}

const inside = (p: { x: number; y: number }, r: Rect) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

/** Pulls the cursor back onto the TV if the last move took it over an edge. */
function keepOnTv(w: Win32, tv: Rect): void {
  const p = cursorAt(w);
  if (!inside(p, tv)) moveMouseTo(Math.min(Math.max(p.x, tv.x), tv.x + tv.w - 1), Math.min(Math.max(p.y, tv.y), tv.y + tv.h - 1));
}

let settle: NodeJS.Timeout | undefined;

/** Runs `fn` with the TV's screen, when there is one (otherwise the plain pointer action). */
function onTv(tvHwnd: number | null, fn: (w: Win32, tv: Rect) => void, plain: () => void): void {
  const w = win();
  if (!w || !tvHwnd || !w.IsWindow(tvHwnd)) return plain();
  physical(w, () => {
    const tv = monitorRect(w, tvHwnd);
    if (tv) fn(w, tv);
    else plain();
  });
}

export function trackpadMove(tvHwnd: number | null, dx: number, dy: number): void {
  onTv(
    tvHwnd,
    (w, tv) => {
      // Moves arrive many times a second; the previous one has landed by now.
      if (!inside(cursorAt(w), tv)) {
        moveMouseTo(tv.x + tv.w / 2, tv.y + tv.h / 2);
        return;
      }
      moveMouse(dx, dy);
      clearTimeout(settle);
      settle = setTimeout(() => onTv(tvHwnd, keepOnTv, () => undefined), 60);
    },
    () => void moveMouse(dx, dy),
  );
}

export function trackpadClick(tvHwnd: number | null, button: 'left' | 'right' | 'middle' = 'left'): void {
  onTv(
    tvHwnd,
    (w, tv) => {
      if (inside(cursorAt(w), tv)) click(button);
      else moveMouseTo(tv.x + tv.w / 2, tv.y + tv.h / 2); // first bring it to the TV; no click elsewhere
    },
    () => void click(button),
  );
}

export function trackpadScroll(tvHwnd: number | null, dy: number, dx: number): void {
  onTv(
    tvHwnd,
    (w, tv) => {
      if (inside(cursorAt(w), tv)) scroll(dy, dx);
    },
    () => void scroll(dy, dx),
  );
}

export function closeWindow(hwnd: number): boolean {
  const w = win();
  return !!w && w.PostMessageW(hwnd, WM_CLOSE, 0, 0);
}

/** Milliseconds since the last keyboard/mouse input in this session. */
export function idleMs(): number | null {
  const w = win();
  if (!w) return null;
  const info = Buffer.alloc(8);
  info.writeUInt32LE(8, 0);
  if (!w.GetLastInputInfo(info)) return null;
  return (w.GetTickCount() - info.readUInt32LE(4)) >>> 0;
}
