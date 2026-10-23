// Navigation input for the TV: keyboard / air-mouse keys, mouse, the Gamepad API
// while the launcher has focus, and nav commands relayed by the agent (phone remote).
// Screens can push a handler that sees actions before the focus engine.

import type { NavAction } from '@tvos/shared';
import { focus } from '@tvos/ui';

export type Action = NavAction | 'playpause';
type Handler = (a: Action) => boolean;

const handlers: Handler[] = [];

/** Pushes a screen-level handler; returns the remover. Return true to consume. */
export function pushHandler(h: Handler): () => void {
  handlers.push(h);
  return () => {
    const i = handlers.lastIndexOf(h);
    if (i >= 0) handlers.splice(i, 1);
  };
}

export function screenHandlers(a: Action): boolean {
  for (let i = handlers.length - 1; i >= 0; i--) if (handlers[i](a)) return true;
  return false;
}

function isTextField(el: Element | null): boolean {
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || (el as HTMLElement).isContentEditable);
}

export interface InputOptions {
  dispatch: (a: Action) => void;
  /** The agent handles Guide/PS globally; ignore it here to avoid double handling. */
  agentHandlesHome: () => boolean;
  onActivity: () => void;
}

export function installInput(opts: InputOptions): () => void {
  const { dispatch } = opts;

  const keydown = (e: KeyboardEvent) => {
    opts.onActivity();
    const text = isTextField(document.activeElement);
    let a: Action | null = null;
    switch (e.key) {
      case 'ArrowUp':
        a = 'up';
        break;
      case 'ArrowDown':
        a = 'down';
        break;
      case 'ArrowLeft':
        a = text ? null : 'left';
        break;
      case 'ArrowRight':
        a = text ? null : 'right';
        break;
      case 'Enter':
        a = 'ok';
        break;
      case ' ':
        a = text ? null : 'ok';
        break;
      case 'Escape':
      case 'BrowserBack':
      case 'GoBack':
        a = 'back';
        break;
      case 'Backspace':
        a = text ? null : 'back';
        break;
      case 'ContextMenu':
      case 'F10':
        a = 'menu';
        break;
      case 'F1':
        a = 'home';
        break;
      case 'F2':
        a = 'quick';
        break;
      case 'MediaPlayPause':
        a = 'playpause';
        break;
    }
    if (!a) return;
    e.preventDefault();
    if (text && (a === 'ok' || a === 'back' || a === 'up' || a === 'down')) {
      // Leave the text field; Enter moves on to the next control.
      (document.activeElement as HTMLElement).blur();
      if (a === 'ok') a = 'down';
      if (a === 'back') return;
    }
    dispatch(a);
  };
  window.addEventListener('keydown', keydown, true);

  // ── Mouse (testing, TeamViewer): right-click is Back, or the menu on an app tile;
  //    the mouse's own back button is Back. Clicks and hover go through the focus engine.
  const contextmenu = (e: MouseEvent) => {
    e.preventDefault();
    opts.onActivity();
    const tile = (e.target as Element | null)?.closest<HTMLElement>('[data-menu]');
    if (tile) {
      focus.hover(tile);
      dispatch('menu');
    } else dispatch('back');
  };
  const mouseup = (e: MouseEvent) => {
    if (e.button !== 3) return;
    e.preventDefault();
    opts.onActivity();
    dispatch('back');
  };
  window.addEventListener('contextmenu', contextmenu);
  window.addEventListener('mouseup', mouseup);

  // ── Gamepad API (standard mapping): 0 A/cross, 1 B/circle, 2 X/square, 3 Y/triangle,
  //    9 start/options, 12-15 d-pad, 16 home/PS; left stick axes 0/1.
  const REPEAT_DELAY = 380;
  const REPEAT_RATE = 110;
  const prev = new Map<number, boolean[]>();
  const dirState = new Map<number, { dir: Action | null; next: number }>();
  let raf = 0;

  const loop = () => {
    raf = requestAnimationFrame(loop);
    if (!document.hasFocus()) return;
    const pads = navigator.getGamepads?.() ?? [];
    const now = performance.now();
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      const pressed = gp.buttons.map((b) => b.pressed);
      const last = prev.get(gp.index) ?? [];
      const edge = (i: number) => pressed[i] && !last[i];
      if (pressed.some((p, i) => p !== last[i])) opts.onActivity();
      if (edge(0)) dispatch('ok');
      if (edge(1)) dispatch('back');
      if (edge(2)) dispatch('playpause');
      if (edge(3)) dispatch('quick');
      if (edge(9)) dispatch('menu');
      if (edge(16) && !opts.agentHandlesHome()) dispatch('home');
      prev.set(gp.index, pressed);

      const ax = gp.axes[0] ?? 0;
      const ay = gp.axes[1] ?? 0;
      const dir: Action | null = pressed[12] || ay < -0.6 ? 'up' : pressed[13] || ay > 0.6 ? 'down' : pressed[14] || ax < -0.6 ? 'left' : pressed[15] || ax > 0.6 ? 'right' : null;
      const st = dirState.get(gp.index) ?? { dir: null, next: 0 };
      if (dir !== st.dir) {
        st.dir = dir;
        if (dir) {
          dispatch(dir);
          st.next = now + REPEAT_DELAY;
        }
      } else if (dir && now >= st.next) {
        dispatch(dir);
        st.next = now + REPEAT_RATE;
      }
      dirState.set(gp.index, st);
    }
  };
  raf = requestAnimationFrame(loop);

  return () => {
    window.removeEventListener('keydown', keydown, true);
    window.removeEventListener('contextmenu', contextmenu);
    window.removeEventListener('mouseup', mouseup);
    cancelAnimationFrame(raf);
  };
}
