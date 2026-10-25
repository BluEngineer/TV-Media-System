// Input injection with SendInput: keys, unicode text, relative mouse, clicks, wheel.
// INPUT structs are packed by hand (x64 layout, 40 bytes each) for reliability.

import { win } from './ffi';
import { createLog } from '../log';

const log = createLog('input');

const INPUT_SIZE = 40;
const INPUT_MOUSE = 0;
const INPUT_KEYBOARD = 1;

const KEYEVENTF_EXTENDEDKEY = 0x0001;
const KEYEVENTF_KEYUP = 0x0002;
const KEYEVENTF_UNICODE = 0x0004;

const MOUSEEVENTF_MOVE = 0x0001;
const MOUSEEVENTF_LEFTDOWN = 0x0002;
const MOUSEEVENTF_LEFTUP = 0x0004;
const MOUSEEVENTF_RIGHTDOWN = 0x0008;
const MOUSEEVENTF_RIGHTUP = 0x0010;
const MOUSEEVENTF_MIDDLEDOWN = 0x0020;
const MOUSEEVENTF_MIDDLEUP = 0x0040;
const MOUSEEVENTF_WHEEL = 0x0800;
const MOUSEEVENTF_HWHEEL = 0x1000;
const MOUSEEVENTF_VIRTUALDESK = 0x4000;
const MOUSEEVENTF_ABSOLUTE = 0x8000;
const SM_XVIRTUALSCREEN = 76;
const SM_YVIRTUALSCREEN = 77;
const SM_CXVIRTUALSCREEN = 78;
const SM_CYVIRTUALSCREEN = 79;

export const VK: Record<string, number> = {
  backspace: 0x08,
  tab: 0x09,
  enter: 0x0d,
  shift: 0x10,
  ctrl: 0x11,
  alt: 0x12,
  escape: 0x1b,
  space: 0x20,
  pageup: 0x21,
  pagedown: 0x22,
  end: 0x23,
  home: 0x24,
  left: 0x25,
  up: 0x26,
  right: 0x27,
  down: 0x28,
  delete: 0x2e,
  f: 0x46,
  m: 0x4d,
  q: 0x51,
  f11: 0x7a,
  browserback: 0xa6,
  volumemute: 0xad,
  volumedown: 0xae,
  volumeup: 0xaf,
  medianext: 0xb0,
  mediaprev: 0xb1,
  mediastop: 0xb2,
  mediaplaypause: 0xb3,
};

const EXTENDED = new Set([0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2e, 0xa6, 0xad, 0xae, 0xaf, 0xb0, 0xb1, 0xb2, 0xb3]);

function keyInput(buf: Buffer, i: number, vk: number, scan: number, flags: number): void {
  const o = i * INPUT_SIZE;
  buf.writeUInt32LE(INPUT_KEYBOARD, o);
  buf.writeUInt16LE(vk, o + 8);
  buf.writeUInt16LE(scan, o + 10);
  buf.writeUInt32LE(flags, o + 12);
}

function mouseInput(buf: Buffer, i: number, dx: number, dy: number, data: number, flags: number): void {
  const o = i * INPUT_SIZE;
  buf.writeUInt32LE(INPUT_MOUSE, o);
  buf.writeInt32LE(dx, o + 8);
  buf.writeInt32LE(dy, o + 12);
  buf.writeInt32LE(data, o + 16);
  buf.writeUInt32LE(flags, o + 20);
}

function send(buf: Buffer, count: number): boolean {
  const w = win();
  if (!w) return false;
  const sent = w.SendInput(count, buf, INPUT_SIZE);
  if (sent !== count) log.debug('SendInput blocked (UIPI or secure desktop?)', { sent, count });
  return sent === count;
}

/** Presses and releases a key, optionally with modifiers held. */
export function tapKey(name: string, modifiers: string[] = []): boolean {
  const w = win();
  const vk = VK[name.toLowerCase()] ?? (name.length === 1 ? name.toUpperCase().charCodeAt(0) : 0);
  if (!w || !vk) return false;
  const seq = [...modifiers.map((m) => VK[m]).filter(Boolean), vk];
  const buf = Buffer.alloc(INPUT_SIZE * seq.length * 2);
  let i = 0;
  for (const k of seq) keyInput(buf, i++, k, w.MapVirtualKeyW(k, 0), EXTENDED.has(k) ? KEYEVENTF_EXTENDEDKEY : 0);
  for (const k of [...seq].reverse()) keyInput(buf, i++, k, w.MapVirtualKeyW(k, 0), KEYEVENTF_KEYUP | (EXTENDED.has(k) ? KEYEVENTF_EXTENDEDKEY : 0));
  return send(buf, i);
}

/** Types text into the focused window as unicode key events. */
export function typeText(text: string): boolean {
  if (!text) return true;
  const units: number[] = [];
  for (let k = 0; k < text.length; k++) units.push(text.charCodeAt(k));
  const buf = Buffer.alloc(INPUT_SIZE * units.length * 2);
  let i = 0;
  for (const u of units) {
    if (u === 10 || u === 13) {
      // newline → Enter
      keyInput(buf, i++, VK.enter, 0, 0);
      keyInput(buf, i++, VK.enter, 0, KEYEVENTF_KEYUP);
      continue;
    }
    keyInput(buf, i++, 0, u, KEYEVENTF_UNICODE);
    keyInput(buf, i++, 0, u, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP);
  }
  return send(buf, i);
}

let remX = 0;
let remY = 0;

/** Relative pointer move; fractional deltas accumulate across calls. */
export function moveMouse(dx: number, dy: number): boolean {
  remX += dx;
  remY += dy;
  const ix = Math.trunc(remX);
  const iy = Math.trunc(remY);
  remX -= ix;
  remY -= iy;
  if (!ix && !iy) return true;
  const buf = Buffer.alloc(INPUT_SIZE);
  mouseInput(buf, 0, ix, iy, 0, MOUSEEVENTF_MOVE);
  return send(buf, 1);
}

/** Puts the cursor at a screen point (physical pixels when the caller is DPI-aware), as real mouse input. */
export function moveMouseTo(x: number, y: number): boolean {
  const w = win();
  if (!w) return false;
  const vx = w.GetSystemMetrics(SM_XVIRTUALSCREEN);
  const vy = w.GetSystemMetrics(SM_YVIRTUALSCREEN);
  const vw = Math.max(2, w.GetSystemMetrics(SM_CXVIRTUALSCREEN));
  const vh = Math.max(2, w.GetSystemMetrics(SM_CYVIRTUALSCREEN));
  const buf = Buffer.alloc(INPUT_SIZE);
  mouseInput(buf, 0, Math.round(((x - vx) * 65535) / (vw - 1)), Math.round(((y - vy) * 65535) / (vh - 1)), 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK);
  return send(buf, 1);
}

export function click(button: 'left' | 'right' | 'middle' = 'left'): boolean {
  const [down, up] =
    button === 'right' ? [MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP] : button === 'middle' ? [MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP] : [MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP];
  const buf = Buffer.alloc(INPUT_SIZE * 2);
  mouseInput(buf, 0, 0, 0, 0, down);
  mouseInput(buf, 1, 0, 0, 0, up);
  return send(buf, 2);
}

let remWheel = 0;
let remHWheel = 0;

/** Scroll by "pixels"; 120 units = one wheel notch. Positive dy scrolls down. */
export function scroll(dy: number, dx = 0): boolean {
  remWheel += -dy * 3;
  remHWheel += dx * 3;
  const v = Math.trunc(remWheel);
  const h = Math.trunc(remHWheel);
  remWheel -= v;
  remHWheel -= h;
  const buf = Buffer.alloc(INPUT_SIZE * 2);
  let n = 0;
  if (v) mouseInput(buf, n++, 0, 0, v, MOUSEEVENTF_WHEEL);
  if (h) mouseInput(buf, n++, 0, 0, h, MOUSEEVENTF_HWHEEL);
  return n ? send(buf, n) : true;
}

/** F24: on no keyboard and used by no app or Windows (the Copilot key is F23). */
const VK_F24 = 0x87;

/**
 * A synthetic key event that lets the next SetForegroundWindow succeed (Windows only lets
 * the process behind the last input take the foreground). Not Alt, the usual trick: Alt
 * opens the hidden "File, Edit, View" menu bar in Electron windows (YouTube) and many apps.
 */
export function nudgeForegroundLock(): void {
  const buf = Buffer.alloc(INPUT_SIZE * 2);
  keyInput(buf, 0, VK_F24, 0, 0);
  keyInput(buf, 1, VK_F24, 0, KEYEVENTF_KEYUP);
  send(buf, 2);
}
