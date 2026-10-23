// Global controller handling (§5.3). The launcher reads the pad itself through the
// Gamepad API while focused; the agent reads it natively so Guide/PS = Home works
// from anywhere, and optionally maps the pad to keys for apps that want it.
//  - XInput (Xbox and XInput-mode pads) via XInputGetStateEx (Guide button included)
//  - DualSense / DualShock 4 over HID via tvos-helper

import type { NavAction } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { win } from '../win/ffi';
import { helper } from '../win/helper';
import { tapKey } from '../win/input';
import { createLog } from '../log';

const log = createLog('controller');

// Logical bits, same as TvosHelper.cs
export const B = {
  UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, A: 16, B: 32, X: 64, Y: 128,
  L1: 256, R1: 512, MENU: 1024, VIEW: 2048, HOME: 4096, TOUCH: 8192,
  S_UP: 1 << 16, S_DOWN: 1 << 17, S_LEFT: 1 << 18, S_RIGHT: 1 << 19,
} as const;

const XI = { UP: 0x1, DOWN: 0x2, LEFT: 0x4, RIGHT: 0x8, START: 0x10, BACK: 0x20, LB: 0x100, RB: 0x200, GUIDE: 0x400, A: 0x1000, B: 0x2000, X: 0x4000, Y: 0x8000 };

function fromXInput(buttons: number, lx: number, ly: number): number {
  let m = 0;
  if (buttons & XI.UP) m |= B.UP;
  if (buttons & XI.DOWN) m |= B.DOWN;
  if (buttons & XI.LEFT) m |= B.LEFT;
  if (buttons & XI.RIGHT) m |= B.RIGHT;
  if (buttons & XI.A) m |= B.A;
  if (buttons & XI.B) m |= B.B;
  if (buttons & XI.X) m |= B.X;
  if (buttons & XI.Y) m |= B.Y;
  if (buttons & XI.LB) m |= B.L1;
  if (buttons & XI.RB) m |= B.R1;
  if (buttons & XI.START) m |= B.MENU;
  if (buttons & XI.BACK) m |= B.VIEW;
  if (buttons & XI.GUIDE) m |= B.HOME;
  const dead = 20000;
  if (ly > dead) m |= B.S_UP;
  else if (ly < -dead) m |= B.S_DOWN;
  if (lx < -dead) m |= B.S_LEFT;
  else if (lx > dead) m |= B.S_RIGHT;
  return m;
}

const DIRS: [number, NavAction][] = [
  [B.UP | B.S_UP, 'up'],
  [B.DOWN | B.S_DOWN, 'down'],
  [B.LEFT | B.S_LEFT, 'left'],
  [B.RIGHT | B.S_RIGHT, 'right'],
];

interface PadState {
  mask: number;
  repeatTimer: NodeJS.Timeout | null;
  kind: 'xinput' | 'dualsense' | 'dualshock4';
  index: number;
}

export class ControllerService {
  private pads = new Map<string, PadState>();
  private pollTimer: NodeJS.Timeout | null = null;
  private scanTimer: NodeJS.Timeout | null = null;
  private xinputConnected = new Set<number>();
  private xbuf = Buffer.alloc(24);

  constructor(private ctx: Ctx) {}

  start(): void {
    const cfg = this.ctx.config.get().controller;
    this.ctx.hub.update((s) => {
      s.controller.globalHome = cfg.globalHome;
    });
    const w = win();
    if (cfg.xinput && w && (w.XInputGetStateEx || w.XInputGetState)) {
      this.scanTimer = setInterval(() => this.scanXInput(), 2000);
      this.scanXInput();
    }
    if (cfg.hid && helper.ready) {
      helper.on('pad', (e: { dev: string; kind: 'dualsense' | 'dualshock4'; b: number }) => this.onMask(e.dev, e.kind, e.b));
      helper.on('pad.connected', (e: { dev: string; kind: 'dualsense' | 'dualshock4'; usb: boolean }) => {
        log.info('Controller connected', { kind: e.kind, usb: e.usb });
        this.pads.set(e.dev, { mask: 0, repeatTimer: null, kind: e.kind, index: this.pads.size });
        this.publish();
      });
      helper.on('pad.disconnected', (e: { dev: string }) => {
        const p = this.pads.get(e.dev);
        if (p?.repeatTimer) clearTimeout(p.repeatTimer);
        this.pads.delete(e.dev);
        this.publish();
      });
      void helper.call('hid.start').catch((e) => log.warn('HID start failed', { error: String(e) }));
    }
  }

  stop(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.scanTimer) clearInterval(this.scanTimer);
  }

  private publish(): void {
    this.ctx.hub.update((s) => {
      s.controller.connected = [...this.pads.values()].map((p) => ({ kind: p.kind, index: p.index }));
    });
  }

  private readXInput(i: number): number | null {
    const w = win();
    const fn = w?.XInputGetStateEx ?? w?.XInputGetState;
    if (!fn) return null;
    this.xbuf.fill(0);
    if (fn(i, this.xbuf) !== 0) return null;
    return fromXInput(this.xbuf.readUInt16LE(4), this.xbuf.readInt16LE(8), this.xbuf.readInt16LE(10));
  }

  private scanXInput(): void {
    let changed = false;
    for (let i = 0; i < 4; i++) {
      const connected = this.readXInput(i) !== null;
      if (connected && !this.xinputConnected.has(i)) {
        this.xinputConnected.add(i);
        this.pads.set(`xinput:${i}`, { mask: 0, repeatTimer: null, kind: 'xinput', index: i });
        log.info('XInput controller connected', { index: i });
        changed = true;
      } else if (!connected && this.xinputConnected.has(i)) {
        this.xinputConnected.delete(i);
        this.pads.delete(`xinput:${i}`);
        changed = true;
      }
    }
    if (changed) this.publish();
    if (this.xinputConnected.size && !this.pollTimer) {
      this.pollTimer = setInterval(() => {
        for (const i of this.xinputConnected) {
          const m = this.readXInput(i);
          if (m !== null) this.onMask(`xinput:${i}`, 'xinput', m);
        }
      }, 16);
    } else if (!this.xinputConnected.size && this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private onMask(dev: string, kind: PadState['kind'], mask: number): void {
    let pad = this.pads.get(dev);
    if (!pad) {
      pad = { mask: 0, repeatTimer: null, kind, index: this.pads.size };
      this.pads.set(dev, pad);
      this.publish();
    }
    const pressed = mask & ~pad.mask;
    const prevMask = pad.mask;
    pad.mask = mask;
    if (mask !== prevMask) this.ctx.decor?.activity();

    if (pressed & B.HOME && this.ctx.config.get().controller.globalHome) {
      log.debug('Home button');
      this.ctx.tv.home();
      return;
    }

    // Direction with auto-repeat.
    const dirNow = DIRS.find(([bits]) => mask & bits);
    const dirPrev = DIRS.find(([bits]) => prevMask & bits);
    if (dirNow?.[1] !== dirPrev?.[1]) {
      if (pad.repeatTimer) clearTimeout(pad.repeatTimer);
      pad.repeatTimer = null;
      if (dirNow) {
        this.action(dirNow[1]);
        const cfg = this.ctx.config.get().controller;
        const repeat = () => {
          this.action(dirNow[1]);
          pad!.repeatTimer = setTimeout(repeat, cfg.repeatRateMs);
        };
        pad.repeatTimer = setTimeout(repeat, cfg.repeatDelayMs);
      }
    }
    if (pressed & B.A) this.action('ok');
    if (pressed & B.B) this.action('back');
    if (pressed & B.Y) this.action('quick');
    if (pressed & B.MENU) this.action('menu');
    if (pressed & B.X) this.action('playpause' as NavAction);
  }

  /** Routes a pad action: launcher handles its own pad via the Gamepad API unless agentNav is on. */
  private action(a: NavAction | 'playpause'): void {
    const fg = this.ctx.hub.s.foreground;
    const cfg = this.ctx.config.get().controller;
    if (fg.launcher) {
      if (cfg.agentNav && a !== 'playpause') this.ctx.shell.send({ cmd: 'nav', action: a as NavAction });
      return;
    }
    const app = fg.appId ? this.ctx.apps.entry(fg.appId) : undefined;
    if (!app?.padKeys) return;
    if (a === 'quick') {
      this.ctx.tv.quick();
      return;
    }
    const keys = app.keys ?? {};
    const map: Record<string, string> = {
      up: 'up', down: 'down', left: 'left', right: 'right',
      ok: keys.ok ?? 'enter', back: keys.back ?? 'escape', menu: keys.menu ?? 'm', playpause: keys.playpause ?? 'mediaplaypause',
    };
    const key = map[a];
    if (key) tapKey(key);
  }
}
