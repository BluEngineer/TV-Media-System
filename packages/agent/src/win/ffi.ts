// Win32 bindings through koffi. Loaded lazily; on non-Windows (or if koffi fails)
// `win()` returns null and callers degrade gracefully.

import { createRequire } from 'node:module';
import { createLog, errMsg } from '../log';

const log = createLog('ffi');
const require = createRequire(import.meta.url);

type Fn = (...args: unknown[]) => unknown;

export interface Win32 {
  koffi: typeof import('koffi');
  SendInput: (n: number, inputs: Buffer, size: number) => number;
  GetForegroundWindow: () => number;
  SetForegroundWindow: (hwnd: number) => boolean;
  BringWindowToTop: (hwnd: number) => boolean;
  ShowWindow: (hwnd: number, cmd: number) => boolean;
  IsIconic: (hwnd: number) => boolean;
  IsZoomed: (hwnd: number) => boolean;
  IsWindow: (hwnd: number) => boolean;
  IsWindowVisible: (hwnd: number) => boolean;
  IsHungAppWindow: (hwnd: number) => boolean;
  GetWindowThreadProcessId: (hwnd: number, pid: number[]) => number;
  AttachThreadInput: (a: number, b: number, attach: boolean) => boolean;
  AllowSetForegroundWindow: (pid: number) => boolean;
  GetWindowTextW: (hwnd: number, buf: Buffer, max: number) => number;
  GetWindowTextLengthW: (hwnd: number) => number;
  GetWindow: (hwnd: number, cmd: number) => number;
  EnumWindows: (cb: (hwnd: number, lp: number) => boolean, lp: number) => boolean;
  PostMessageW: (hwnd: number, msg: number, wp: number, lp: number) => boolean;
  GetDC: (hwnd: number) => number;
  ReleaseDC: (hwnd: number, hdc: number) => number;
  MapVirtualKeyW: (code: number, type: number) => number;
  SetWindowPos: (hwnd: number, after: number, x: number, y: number, cx: number, cy: number, flags: number) => boolean;
  GetSystemMetrics: (index: number) => number;
  GetCursorPos: (pt: Buffer) => boolean;
  FindWindowW: (cls: string | null, title: string | null) => number;
  FindWindowExW: (parent: number, after: number, cls: string | null, title: string | null) => number;
  GetWindowLongPtrW: (hwnd: number, index: number) => number;
  SetWindowLongPtrW: (hwnd: number, index: number, value: number) => number;
  GetWindowRect: (hwnd: number, rect: Buffer) => boolean;
  MonitorFromWindow: (hwnd: number, flags: number) => number;
  GetMonitorInfoW: (monitor: number, info: Buffer) => boolean;
  EnumDisplayDevicesW: (device: string | null, index: number, dd: Buffer, flags: number) => boolean;
  EnumDisplaySettingsExW: (device: string, mode: number, dm: Buffer, flags: number) => boolean;
  ChangeDisplaySettingsExW: (device: string | null, dm: Buffer | null, hwnd: number, flags: number, param: null) => number;
  /** Per-thread DPI awareness (Windows 10 1607+); null on older systems. */
  SetThreadDpiAwarenessContext: ((ctx: number) => number) | null;
  GetLastInputInfo: (info: Buffer) => boolean;
  GetCurrentThreadId: () => number;
  OpenProcess: (access: number, inherit: boolean, pid: number) => number;
  QueryFullProcessImageNameW: (h: number, flags: number, buf: Buffer, size: number[]) => boolean;
  CloseHandle: (h: number) => boolean;
  GetTickCount: () => number;
  SetThreadExecutionState: (flags: number) => number;
  /** Fills SYSTEM_POWER_STATUS (12 bytes); byte 0 is 1 on mains power, 0 on battery. */
  GetSystemPowerStatus: (status: Buffer) => boolean;
  SetDeviceGammaRamp: (hdc: number, ramp: Buffer) => boolean;
  SetSuspendState: (hibernate: number, force: number, disableWake: number) => number;
  XInputGetState: ((idx: number, state: Buffer) => number) | null;
  /** Undocumented XInputGetStateEx (ordinal 100): same as XInputGetState plus the Guide button. */
  XInputGetStateEx: ((idx: number, state: Buffer) => number) | null;
}

let cached: Win32 | null | undefined;

export function win(): Win32 | null {
  if (cached !== undefined) return cached;
  if (process.platform !== 'win32') return (cached = null);
  try {
    const koffi = require('koffi') as typeof import('koffi');
    const user32 = koffi.load('user32.dll');
    const kernel32 = koffi.load('kernel32.dll');
    const gdi32 = koffi.load('gdi32.dll');
    const powrprof = koffi.load('powrprof.dll');
    const EnumProc = koffi.proto('bool __stdcall TvosEnumWindowsProc(intptr_t hwnd, intptr_t lParam)');

    const f = (lib: ReturnType<typeof koffi.load>, sig: string) => lib.func(sig) as Fn;

    let XInputGetState: Win32['XInputGetState'] = null;
    let XInputGetStateEx: Win32['XInputGetStateEx'] = null;
    try {
      const xinput = koffi.load('xinput1_4.dll');
      XInputGetState = f(xinput, 'uint32 __stdcall XInputGetState(uint32 idx, void *state)') as Win32['XInputGetState'];
      const LoadLibraryW = f(kernel32, 'void * __stdcall LoadLibraryW(str16 name)');
      const GetProcAddress = f(kernel32, 'void * __stdcall GetProcAddress(void *mod, uintptr_t ordinal)');
      const mod = LoadLibraryW('xinput1_4.dll');
      const ptr = mod ? GetProcAddress(mod, 100) : null;
      if (ptr) {
        const proto = koffi.proto('uint32 __stdcall TvosXInputGetStateEx(uint32 idx, void *state)');
        XInputGetStateEx = (idx: number, state: Buffer) => koffi.call(ptr, proto, idx, state) as number;
      }
    } catch (e) {
      log.warn('XInput unavailable', { error: errMsg(e) });
    }

    const enumWindows = f(user32, 'bool __stdcall EnumWindows(TvosEnumWindowsProc *cb, intptr_t lParam)');
    let SetThreadDpiAwarenessContext: Win32['SetThreadDpiAwarenessContext'] = null;
    try {
      SetThreadDpiAwarenessContext = f(user32, 'intptr_t __stdcall SetThreadDpiAwarenessContext(intptr_t ctx)') as Win32['SetThreadDpiAwarenessContext'];
    } catch {
      /* before Windows 10 1607 */
    }

    cached = {
      koffi,
      SendInput: f(user32, 'uint32 __stdcall SendInput(uint32 n, void *inputs, int size)') as Win32['SendInput'],
      GetForegroundWindow: f(user32, 'intptr_t __stdcall GetForegroundWindow()') as Win32['GetForegroundWindow'],
      SetForegroundWindow: f(user32, 'bool __stdcall SetForegroundWindow(intptr_t hwnd)') as Win32['SetForegroundWindow'],
      BringWindowToTop: f(user32, 'bool __stdcall BringWindowToTop(intptr_t hwnd)') as Win32['BringWindowToTop'],
      ShowWindow: f(user32, 'bool __stdcall ShowWindow(intptr_t hwnd, int cmd)') as Win32['ShowWindow'],
      IsIconic: f(user32, 'bool __stdcall IsIconic(intptr_t hwnd)') as Win32['IsIconic'],
      IsZoomed: f(user32, 'bool __stdcall IsZoomed(intptr_t hwnd)') as Win32['IsZoomed'],
      IsWindow: f(user32, 'bool __stdcall IsWindow(intptr_t hwnd)') as Win32['IsWindow'],
      IsWindowVisible: f(user32, 'bool __stdcall IsWindowVisible(intptr_t hwnd)') as Win32['IsWindowVisible'],
      IsHungAppWindow: f(user32, 'bool __stdcall IsHungAppWindow(intptr_t hwnd)') as Win32['IsHungAppWindow'],
      GetWindowThreadProcessId: f(user32, 'uint32 __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32 *pid)') as Win32['GetWindowThreadProcessId'],
      AttachThreadInput: f(user32, 'bool __stdcall AttachThreadInput(uint32 a, uint32 b, bool attach)') as Win32['AttachThreadInput'],
      AllowSetForegroundWindow: f(user32, 'bool __stdcall AllowSetForegroundWindow(uint32 pid)') as Win32['AllowSetForegroundWindow'],
      GetWindowTextW: f(user32, 'int __stdcall GetWindowTextW(intptr_t hwnd, void *buf, int max)') as Win32['GetWindowTextW'],
      GetWindowTextLengthW: f(user32, 'int __stdcall GetWindowTextLengthW(intptr_t hwnd)') as Win32['GetWindowTextLengthW'],
      GetWindow: f(user32, 'intptr_t __stdcall GetWindow(intptr_t hwnd, uint32 cmd)') as Win32['GetWindow'],
      EnumWindows: (cb, lp) => enumWindows(cb, lp) as boolean,
      PostMessageW: f(user32, 'bool __stdcall PostMessageW(intptr_t hwnd, uint32 msg, uintptr_t wp, intptr_t lp)') as Win32['PostMessageW'],
      GetDC: f(user32, 'intptr_t __stdcall GetDC(intptr_t hwnd)') as Win32['GetDC'],
      ReleaseDC: f(user32, 'int __stdcall ReleaseDC(intptr_t hwnd, intptr_t hdc)') as Win32['ReleaseDC'],
      MapVirtualKeyW: f(user32, 'uint32 __stdcall MapVirtualKeyW(uint32 code, uint32 type)') as Win32['MapVirtualKeyW'],
      SetWindowPos: f(user32, 'bool __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int cx, int cy, uint32 flags)') as Win32['SetWindowPos'],
      GetCursorPos: f(user32, 'bool __stdcall GetCursorPos(void *pt)') as Win32['GetCursorPos'],
      GetSystemMetrics: f(user32, 'int __stdcall GetSystemMetrics(int index)') as Win32['GetSystemMetrics'],
      FindWindowW: f(user32, 'intptr_t __stdcall FindWindowW(str16 cls, str16 title)') as Win32['FindWindowW'],
      FindWindowExW: f(user32, 'intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, str16 cls, str16 title)') as Win32['FindWindowExW'],
      GetWindowLongPtrW: f(user32, 'intptr_t __stdcall GetWindowLongPtrW(intptr_t hwnd, int index)') as Win32['GetWindowLongPtrW'],
      SetWindowLongPtrW: f(user32, 'intptr_t __stdcall SetWindowLongPtrW(intptr_t hwnd, int index, intptr_t value)') as Win32['SetWindowLongPtrW'],
      GetWindowRect: f(user32, 'bool __stdcall GetWindowRect(intptr_t hwnd, void *rect)') as Win32['GetWindowRect'],
      MonitorFromWindow: f(user32, 'intptr_t __stdcall MonitorFromWindow(intptr_t hwnd, uint32 flags)') as Win32['MonitorFromWindow'],
      GetMonitorInfoW: f(user32, 'bool __stdcall GetMonitorInfoW(intptr_t monitor, void *info)') as Win32['GetMonitorInfoW'],
      EnumDisplayDevicesW: f(user32, 'bool __stdcall EnumDisplayDevicesW(str16 device, uint32 index, void *dd, uint32 flags)') as Win32['EnumDisplayDevicesW'],
      EnumDisplaySettingsExW: f(user32, 'bool __stdcall EnumDisplaySettingsExW(str16 device, int mode, void *dm, uint32 flags)') as Win32['EnumDisplaySettingsExW'],
      ChangeDisplaySettingsExW: f(user32, 'int __stdcall ChangeDisplaySettingsExW(str16 device, void *dm, intptr_t hwnd, uint32 flags, void *param)') as Win32['ChangeDisplaySettingsExW'],
      SetThreadDpiAwarenessContext,
      GetLastInputInfo: f(user32, 'bool __stdcall GetLastInputInfo(void *info)') as Win32['GetLastInputInfo'],
      GetCurrentThreadId: f(kernel32, 'uint32 __stdcall GetCurrentThreadId()') as Win32['GetCurrentThreadId'],
      OpenProcess: f(kernel32, 'intptr_t __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)') as Win32['OpenProcess'],
      QueryFullProcessImageNameW: f(kernel32, 'bool __stdcall QueryFullProcessImageNameW(intptr_t h, uint32 flags, void *buf, _Inout_ uint32 *size)') as Win32['QueryFullProcessImageNameW'],
      CloseHandle: f(kernel32, 'bool __stdcall CloseHandle(intptr_t h)') as Win32['CloseHandle'],
      GetTickCount: f(kernel32, 'uint32 __stdcall GetTickCount()') as Win32['GetTickCount'],
      SetThreadExecutionState: f(kernel32, 'uint32 __stdcall SetThreadExecutionState(uint32 flags)') as Win32['SetThreadExecutionState'],
      GetSystemPowerStatus: f(kernel32, 'bool __stdcall GetSystemPowerStatus(void *status)') as Win32['GetSystemPowerStatus'],
      SetDeviceGammaRamp: f(gdi32, 'bool __stdcall SetDeviceGammaRamp(intptr_t hdc, void *ramp)') as Win32['SetDeviceGammaRamp'],
      SetSuspendState: f(powrprof, 'uint8 __stdcall SetSuspendState(uint8 hibernate, uint8 force, uint8 disableWake)') as Win32['SetSuspendState'],
      XInputGetState,
      XInputGetStateEx,
    };
    // Keep the callback type alive for the process lifetime.
    void EnumProc;
    log.info('Win32 bindings loaded', { xinputEx: !!XInputGetStateEx });
    return cached;
  } catch (e) {
    log.error('Failed to load Win32 bindings; input injection and focus control are disabled', { error: errMsg(e) });
    return (cached = null);
  }
}
