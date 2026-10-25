// Windows' main display, for a PC with several screens where the games run on the TV PC
// itself (the dev setup): games open on the main display, so while one runs the TV's screen
// becomes the main one and the previous one comes back afterwards. With only the TV attached
// (the final setup) nothing changes.
//
// Same as Settings → Display → "Make this my main display": each screen keeps its place
// relative to the others (all shift by the TV's offset), the TV gets (0,0) and the primary flag.

import { win } from './ffi';

const DISPLAY_DEVICE_SIZE = 840; // DISPLAY_DEVICEW: cb, DeviceName[32], DeviceString[128], StateFlags, DeviceID[128], DeviceKey[128]
const DEVMODE_SIZE = 220; // DEVMODEW
const ATTACHED_TO_DESKTOP = 0x1;
const PRIMARY_DEVICE = 0x4;
const ENUM_CURRENT_SETTINGS = -1;
const DM_POSITION = 0x20;
const CDS_UPDATEREGISTRY = 0x1;
const CDS_SET_PRIMARY = 0x10;
const CDS_NORESET = 0x10000000;
const MONITOR_DEFAULTTONEAREST = 2;

export interface DisplayPos {
  /** \\.\DISPLAY5 */
  device: string;
  primary: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

function wstr(buf: Buffer, offset: number, chars: number): string {
  const s = buf.toString('utf16le', offset, offset + chars * 2);
  const z = s.indexOf('\0');
  return z < 0 ? s : s.slice(0, z);
}

function devmode(): Buffer {
  const dm = Buffer.alloc(DEVMODE_SIZE);
  dm.writeUInt16LE(DEVMODE_SIZE, 68); // dmSize
  return dm;
}

/** The screens on the desktop, with their place in physical pixels. */
export function listDisplays(): DisplayPos[] {
  const w = win();
  if (!w) return [];
  const out: DisplayPos[] = [];
  for (let i = 0; i < 32; i++) {
    const dd = Buffer.alloc(DISPLAY_DEVICE_SIZE);
    dd.writeUInt32LE(DISPLAY_DEVICE_SIZE, 0);
    if (!w.EnumDisplayDevicesW(null, i, dd, 0)) break;
    const flags = dd.readUInt32LE(324);
    if (!(flags & ATTACHED_TO_DESKTOP)) continue;
    const device = wstr(dd, 4, 32);
    const dm = devmode();
    if (!w.EnumDisplaySettingsExW(device, ENUM_CURRENT_SETTINGS, dm, 0)) continue;
    out.push({ device, primary: !!(flags & PRIMARY_DEVICE), x: dm.readInt32LE(76), y: dm.readInt32LE(80), width: dm.readUInt32LE(172), height: dm.readUInt32LE(176) });
  }
  return out;
}

/** Where every screen goes when `device` becomes the main one; null if it isn't attached. */
export function primaryLayout(list: DisplayPos[], device: string): { device: string; x: number; y: number; primary: boolean }[] | null {
  const t = list.find((d) => d.device.toLowerCase() === device.toLowerCase());
  if (!t) return null;
  return list.map((d) => ({ device: d.device, x: d.x - t.x, y: d.y - t.y, primary: d === t }));
}

/** Makes `device` the main display. Returns false when it already was (nothing changed). */
export function setPrimaryDisplay(device: string): boolean {
  const w = win();
  if (!w) throw new Error('Display settings are not available here');
  const list = listDisplays();
  const layout = primaryLayout(list, device);
  if (!layout) throw new Error(`Screen ${device} is not attached`);
  if (list.find((d) => d.primary)?.device.toLowerCase() === device.toLowerCase()) return false;
  for (const d of layout) {
    const dm = devmode();
    if (!w.EnumDisplaySettingsExW(d.device, ENUM_CURRENT_SETTINGS, dm, 0)) throw new Error(`Can't read ${d.device}`);
    dm.writeUInt32LE(DM_POSITION, 72); // dmFields: only the position changes
    dm.writeInt32LE(d.x, 76);
    dm.writeInt32LE(d.y, 80);
    const r = w.ChangeDisplaySettingsExW(d.device, dm, 0, CDS_UPDATEREGISTRY | CDS_NORESET | (d.primary ? CDS_SET_PRIMARY : 0), null);
    if (r !== 0) throw new Error(`Windows refused the screen layout (${d.device}: ${r})`);
  }
  const r = w.ChangeDisplaySettingsExW(null, null, 0, 0, null);
  if (r !== 0) throw new Error(`Windows refused the screen layout (${r})`);
  return true;
}

/** The screen a window is on (\\.\DISPLAY5). */
export function monitorDevice(hwnd: number | null): string | null {
  const w = win();
  if (!w || !hwnd || !w.IsWindow(hwnd)) return null;
  const info = Buffer.alloc(104); // MONITORINFOEXW
  info.writeUInt32LE(104, 0);
  if (!w.GetMonitorInfoW(w.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), info)) return null;
  return wstr(info, 40, 32) || null;
}
