// "TV" behaviour (§5.1): instant on/off, Home from anywhere, Quick panel over any
// app, and the PC power policy when the TV is off.

import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';
import { focusWindow } from '../win/windows';
import { win } from '../win/ffi';

const log = createLog('tv');

export class TvService {
  private sleepTimer: NodeJS.Timeout | null = null;
  /** Window to return to when the Quick panel was opened over an app. */
  private returnTo: number | null = null;

  constructor(private ctx: Ctx) {}

  focusLauncher(): boolean {
    const hwnd = this.ctx.shell.hwnd;
    return hwnd ? focusWindow(hwnd) : false;
  }

  /** Guide/PS/Home: back to the launcher's Home from anywhere. */
  home(): void {
    this.returnTo = null;
    void this.ctx.decor.stopDecor();
    this.ctx.apps.closeForegroundIfNotKeepAlive();
    this.ctx.shell.send({ cmd: 'home' });
    this.focusLauncher();
    // Some apps (fullscreen video) fight back for a moment; try again shortly after.
    setTimeout(() => {
      if (!this.ctx.hub.s.foreground.launcher) this.focusLauncher();
    }, 350);
  }

  /** Quick panel: toggles in the launcher, or opens over the app in front and returns there on close. */
  quick(): void {
    const fg = this.ctx.hub.s.foreground;
    if (fg.launcher || !this.ctx.shell.pid) {
      this.ctx.shell.send({ cmd: 'quick' });
      return;
    }
    this.returnTo = this.ctx.foreground.current?.hwnd ?? null;
    this.ctx.shell.send({ cmd: 'quick', open: true });
    this.focusLauncher();
  }

  quickClosed(): void {
    const target = this.returnTo;
    this.returnTo = null;
    if (target && win()?.IsWindow(target)) focusWindow(target);
  }

  /** YouTube keeps playing in its window behind the launcher; starting other media (not games) pauses it. */
  pauseYouTube(why: string): void {
    const p = this.ctx.hub.s.player;
    if (!p.active || p.source !== 'youtube' || p.paused) return;
    log.info('Pausing YouTube', { why });
    this.ctx.shell.send({ cmd: 'youtube', action: 'pause' });
  }

  async power(on: boolean): Promise<void> {
    return on ? this.on() : this.off();
  }

  async on(): Promise<void> {
    log.info('TV on');
    if (this.sleepTimer) clearTimeout(this.sleepTimer);
    this.sleepTimer = null;
    this.ctx.sleep.cancel(false);
    this.ctx.shell.send({ cmd: 'idle', on: false });
    this.ctx.shell.send({ cmd: 'home' });
    this.focusLauncher();
    const panel = this.ctx.panel;
    if (!panel.online) throw new Error('Panel offline: use the panel remote or power button');
    // A panel that is still running (screen-off mode) only needs its screen back: instant.
    const instant = panel.poweredOn && (await panel.setScreen(true).then(() => true, () => false));
    if (!instant) await panel.setPower(true);
    // The rest doesn't hold up the reply: a cold PH55 needs up to a minute before it answers again.
    void this.afterOn(!instant).catch((e) => log.warn('TV on: finishing failed', { error: errMsg(e) }));
  }

  private async afterOn(cold: boolean): Promise<void> {
    const panel = this.ctx.panel;
    if (cold) {
      await panel.waitAwake();
      await panel.setScreen(true).catch(() => undefined);
    }
    if (this.ctx.config.get().power.screenOffMuted) {
      this.setScreenOffMuted(false);
      await panel.setMute(false).catch(() => undefined);
    }
    if (this.ctx.hub.s.panel.input !== 'media') await panel.setInput('media').catch((e) => log.warn('Input select failed', { error: errMsg(e) }));
    else await panel.applyCurrentPreset();
    const tvAudio = this.ctx.hub.s.audio.output === 'tv';
    if (tvAudio) await this.ctx.audio.setOutput('tv').catch(() => undefined);
  }

  /** Kept in the config so a restart while the TV is off (the weekly 04:00 one) doesn't leave the speakers muted. */
  private setScreenOffMuted(muted: boolean): void {
    this.ctx.config.update((c) => {
      c.power.screenOffMuted = muted;
    });
  }

  async off(): Promise<void> {
    log.info('TV off');
    await this.ctx.decor.stopDecor();
    const cfg = this.ctx.config.get();
    if (cfg.power.pauseOnTvOff) {
      await this.ctx.mpv.command('pause').catch(() => undefined);
      if (this.ctx.hub.s.nowPlaying.source === 'spotify' && this.ctx.hub.s.nowPlaying.playing && this.ctx.hub.s.nowPlaying.onThisDevice) {
        await this.ctx.spotify.control('pause').catch(() => undefined);
      }
    }
    this.ctx.shell.send({ cmd: 'idle', on: true });
    let panelError: unknown = null;
    if (this.ctx.panel.online) {
      try {
        if (cfg.power.tvOffMode === 'screen') {
          // The panel keeps running with a dark screen; mute its speakers so nothing plays into the room.
          if (!this.ctx.hub.s.panel.mute) {
            await this.ctx.panel.setMute(true);
            this.setScreenOffMuted(true);
          }
          await this.ctx.panel.setScreen(false);
        } else {
          await this.ctx.panel.setPower(false);
        }
      } catch (e) {
        panelError = e;
      }
    } else {
      panelError = new Error('Panel offline');
    }
    this.ctx.hub.update((s) => {
      s.panel.power = 'off';
    });
    if (cfg.power.pcWhenTvOff === 'sleep') {
      const delay = Math.max(0, cfg.power.sleepDelayMin) * 60_000;
      log.info('PC will sleep', { inMinutes: cfg.power.sleepDelayMin });
      this.sleepTimer = setTimeout(() => this.ctx.system.suspend(), delay);
    }
    if (panelError) throw panelError;
  }
}
