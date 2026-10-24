// "Tilt to move": while ambient mode shows a Wallpaper Engine wallpaper, the phone's tilt
// becomes a cursor position over the TV, so wallpapers with mouse parallax or mouse effects
// move with the phone. The angle the phone is held at when it starts (or on Center) is the
// middle; about 20° either way reaches the edge. On/off is remembered on this phone.
//
// Chrome only gives web pages the orientation sensor on secure pages: https (Tailscale), or
// the Wi-Fi address once it's listed under chrome://flags "Insecure origins treated as
// secure". On a plain-http page the API doesn't exist at all.

import { writable, get } from 'svelte/store';
import type { AgentClient } from '@tvos/ui';

export interface GyroState {
  /** The owner's switch on this phone (default on). */
  enabled: boolean;
  /** Streaming right now. */
  active: boolean;
  /** Sensor readings are arriving (false while active = the phone isn't sending any). */
  sensing: boolean;
  /** Why it can't run here, if it can't. */
  problem: string | null;
}

const KEY = 'tvos.gyro';
const RANGE = 20; // degrees from the middle to the edge of the screen
const SMOOTH = 0.3; // low-pass per sensor event
const DEADBAND = 0.004; // ignore changes smaller than this (a phone lying still sends nothing)
const SEND_MS = 33;

function readEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

/** The browser's orientation API, if this page may use it (absent on plain http). */
const Orientation = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;

export const gyro = writable<GyroState>({
  enabled: readEnabled(),
  active: false,
  sensing: false,
  problem:
    window.isSecureContext && Orientation
      ? null
      : `Chrome only gives the tilt sensor to secure pages, and this remote is open at ${location.origin}. To use it here: open chrome://flags on this phone, find “Insecure origins treated as secure”, add ${location.origin}, turn it on and relaunch Chrome. (Or open the remote over https with Tailscale.)`,
});

let client: AgentClient | null = null;
let ref: [number, number] | null = null;
let x = 0;
let y = 0;
let sent: [number, number] = [9, 9];
let lastSend = 0;
let pending: number | undefined;
let lastEvent = 0;
let watch: number | undefined;

const clamp = (v: number) => Math.max(-1, Math.min(1, v));

/** Tilt in screen terms (left/right, toward/away), whichever way the phone is turned. */
function axes(beta: number, gamma: number): [number, number] {
  const angle = (screen.orientation?.angle ?? 0) % 360;
  if (angle === 90) return [beta, -gamma];
  if (angle === 270 || angle === -90) return [-beta, gamma];
  if (angle === 180) return [-gamma, -beta];
  return [gamma, beta];
}

function flush(): void {
  pending = undefined;
  if (!client || (Math.abs(x - sent[0]) < DEADBAND && Math.abs(y - sent[1]) < DEADBAND)) return;
  sent = [x, y];
  lastSend = Date.now();
  client.send({ t: 'pointer.gyro', x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 });
}

function onOrient(e: DeviceOrientationEvent): void {
  if (e.beta === null || e.gamma === null) return;
  lastEvent = Date.now();
  if (!get(gyro).sensing) gyro.update((s) => ({ ...s, sensing: true }));
  const [h, v] = axes(e.beta, e.gamma);
  if (!ref) ref = [h, v];
  x += (clamp((h - ref[0]) / RANGE) - x) * SMOOTH;
  y += (clamp((v - ref[1]) / RANGE) - y) * SMOOTH;
  if (pending === undefined) pending = window.setTimeout(flush, Math.max(0, SEND_MS - (Date.now() - lastSend)));
}

function start(c: AgentClient): void {
  if (get(gyro).active) return;
  client = c;
  ref = null;
  x = y = 0;
  sent = [9, 9];
  window.addEventListener('deviceorientation', onOrient);
  lastEvent = 0;
  watch = window.setInterval(() => {
    if (get(gyro).sensing && Date.now() - lastEvent > 2000) gyro.update((s) => ({ ...s, sensing: false }));
  }, 1000);
  gyro.update((s) => ({ ...s, active: true, sensing: false }));
}

function stop(): void {
  if (!get(gyro).active) return;
  window.removeEventListener('deviceorientation', onOrient);
  clearTimeout(pending);
  clearInterval(watch);
  pending = watch = undefined;
  gyro.update((s) => ({ ...s, active: false, sensing: false }));
}

/** Called whenever the conditions change: runs while `wanted` (ambient with a Wallpaper Engine scene, app in front, not on Touch). */
export function syncGyro(c: AgentClient, wanted: boolean): void {
  const s = get(gyro);
  if (wanted && s.enabled && !s.problem) start(c);
  else stop();
}

/** The switch. iPhones ask for sensor permission, which has to come from this tap. */
export async function setGyroEnabled(on: boolean): Promise<void> {
  if (on && Orientation) {
    if (typeof Orientation.requestPermission === 'function') {
      const answer = await Orientation.requestPermission().catch(() => 'denied');
      if (answer !== 'granted') {
        gyro.update((s) => ({ ...s, problem: 'Motion sensor permission was declined.' }));
        return;
      }
    }
  }
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    /* not remembered; still applies now */
  }
  if (!on) stop();
  gyro.update((s) => ({ ...s, enabled: on }));
}

/** The way the phone is held now becomes the middle of the screen. */
export function recenterGyro(): void {
  ref = null;
}
