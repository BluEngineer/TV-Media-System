// Tracks which app is in front: the launcher (shell window), one of its child
// windows (YouTube, browser), a configured app, mpv, or something unknown.

import { EventEmitter } from 'node:events';
import type { Ctx } from '../ctx';
import { foregroundWindow, type WindowInfo } from '../win/windows';

export class ForegroundService extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  current: WindowInfo | null = null;
  /** Last non-launcher window, used to return after the Quick panel closes. */
  lastExternal: WindowInfo | null = null;

  constructor(private ctx: Ctx) {
    super();
  }

  start(): void {
    this.timer = setInterval(() => this.tick(), 400);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  isLauncher(w: WindowInfo | null): boolean {
    const shell = this.ctx.shell;
    if (!w) return true;
    return !!shell.pid && w.pid === shell.pid;
  }

  tick(): void {
    const w = foregroundWindow();
    if (!w) {
      // Without Win32 (dev on another OS) assume the launcher unless an app was just opened.
      return;
    }
    const prev = this.current;
    this.current = w;
    const launcherProcess = this.isLauncher(w);
    const isMainShell = launcherProcess && (!this.ctx.shell.hwnd || w.hwnd === this.ctx.shell.hwnd);
    let appId: string | null;
    if (launcherProcess) appId = isMainShell ? 'launcher' : (this.ctx.hub.s.shell.childWindow ?? 'launcher');
    else appId = this.ctx.apps.appIdForExe(w.exeName);
    if (!launcherProcess && w.exeName !== 'explorer.exe') this.lastExternal = w;

    const fg = this.ctx.hub.s.foreground;
    if (fg.appId !== appId || fg.title !== w.title || fg.launcher !== isMainShell) {
      this.ctx.hub.update((s) => {
        s.foreground = { appId, title: w.title, launcher: isMainShell };
      });
    }
    if (!prev || prev.hwnd !== w.hwnd) this.emit('change', w, prev);
  }
}
