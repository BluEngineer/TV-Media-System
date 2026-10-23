// Window and process helpers: foreground detection, finding an app's main window,
// and bringing a window to the front despite Windows' foreground lock (§5.4).

import path from 'node:path';
import { win } from './ffi';
import { nudgeForegroundLock } from './input';
import { createLog } from '../log';

const log = createLog('windows');

const SW_RESTORE = 9;
const SW_SHOW = 5;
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
