// Dispatches client messages (§8) to services. Permission checks happen in ws.ts.

import type { ClientMessage, NavAction, RemoteKey } from '@tvos/shared';
import { normalizeHex } from '@tvos/shared';
import type { Ctx } from '../ctx';
import type { Principal } from '../auth';
import { tapKey, typeText } from '../win/input';
import { trackpadClick, trackpadMove, trackpadScroll } from '../win/windows';
import { createLog } from '../log';
import { mediaTarget, type MediaAction } from './mediatarget';

const log = createLog('commands');

const NAV: Partial<Record<RemoteKey, NavAction>> = { up: 'up', down: 'down', left: 'left', right: 'right', ok: 'ok', back: 'back', menu: 'menu' };

function launcherInFront(ctx: Ctx): boolean {
  const s = ctx.hub.s;
  // A browser-previewed TV page (dev) has no window handle: treat it as in front.
  return s.foreground.launcher || (ctx.shell.connected && !ctx.shell.pid);
}

export async function mediaControl(ctx: Ctx, action: MediaAction, positionMs?: number, target?: 'spotify' | 'player'): Promise<void> {
  const who = mediaTarget(ctx.hub.s, ctx.mpv.active, action, target);
  if (who === 'youtube') {
    const map = { playpause: 'toggle', next: 'forward', prev: 'back', seek: 'seek', stop: 'pause' } as const;
    ctx.shell.send({ cmd: 'youtube', action: map[action], value: positionMs !== undefined ? positionMs / 1000 : undefined });
    return;
  }
  if (who === 'mpv') {
    const map = { playpause: 'toggle', next: 'next', prev: 'prev', seek: 'seek', stop: 'stop' } as const;
    return ctx.mpv.command(map[action], positionMs !== undefined ? positionMs / 1000 : undefined);
  }
  if (who === 'spotify' && action !== 'stop') return ctx.spotify.control(action, positionMs);
  if (target) throw new Error(target === 'spotify' ? 'Spotify is not playing anything' : 'No video is playing');
  const key = action === 'playpause' ? 'mediaplaypause' : action === 'next' ? 'medianext' : action === 'prev' ? 'mediaprev' : 'mediastop';
  tapKey(key);
}

async function remoteKey(ctx: Ctx, key: RemoteKey): Promise<void> {
  const step = ctx.config.get().audio.step;
  switch (key) {
    case 'home':
      return ctx.tv.home();
    case 'quick':
      return ctx.tv.quick();
    case 'volup':
      return ctx.audio.step(step);
    case 'voldown':
      return ctx.audio.step(-step);
    case 'mute':
      return ctx.audio.toggleMute();
    case 'playpause':
    case 'next':
    case 'prev':
      return mediaControl(ctx, key);
  }
  const nav = NAV[key];
  if (nav && launcherInFront(ctx) && !ctx.hub.s.shell.childWindow) {
    ctx.shell.send({ cmd: 'nav', action: nav });
    return;
  }
  const fg = ctx.hub.s.foreground;
  const app = fg.appId ? ctx.apps.entry(fg.appId) : undefined;
  const keys = app?.keys ?? {};
  const child = ctx.hub.s.shell.childWindow;
  const map: Partial<Record<RemoteKey, string>> = {
    up: 'up',
    down: 'down',
    left: 'left',
    right: 'right',
    ok: keys.ok ?? 'enter',
    back: keys.back ?? (child === 'browser' || child?.startsWith('web') ? 'browserback' : 'escape'),
    menu: keys.menu ?? 'm',
    enter: 'enter',
    backspace: 'backspace',
    tab: 'tab',
    escape: 'escape',
    space: 'space',
  };
  const k = map[key];
  if (k) tapKey(k);
}

export async function handle(ctx: Ctx, who: Principal, msg: ClientMessage): Promise<unknown> {
  switch (msg.t) {
    case 'ping':
      return { serverTime: Date.now() };
    case 'remote.key':
      return remoteKey(ctx, msg.key);
    case 'remote.text':
      typeText(String(msg.text).slice(0, 2000));
      return;
    case 'pointer.move':
      trackpadMove(ctx.shell.hwnd, Number(msg.dx) * ctx.config.get().pointer.speed, Number(msg.dy) * ctx.config.get().pointer.speed);
      return;
    case 'pointer.click':
      trackpadClick(ctx.shell.hwnd, msg.button);
      return;
    case 'pointer.scroll':
      trackpadScroll(ctx.shell.hwnd, Number(msg.dy) || 0, Number(msg.dx) || 0);
      return;
    case 'app.launch':
      return ctx.apps.launch(msg.appId, msg.action);
    case 'home':
      return ctx.tv.home();
    case 'power':
      return ctx.tv.power(!!msg.on);
    case 'panel.backlight':
      return ctx.panel.setBacklight(msg.value);
    case 'input.set':
      return ctx.panel.setInput(msg.source);
    case 'pip.set':
      return ctx.panel.setPip({ on: msg.on, corner: msg.corner, size: msg.size });
    case 'preset.apply':
      return ctx.panel.applyPreset(msg.presetId);
    case 'audio.output':
      return ctx.audio.setOutput(msg.output);
    case 'audio.gameOutput':
      return ctx.audio.setGameAudio(msg.output);
    case 'volume.set':
      return ctx.audio.setVolume(msg.output, msg.value);
    case 'volume.step':
      return ctx.audio.step(Math.max(-10, Math.min(10, Number(msg.delta) || 0)));
    case 'mute.toggle':
      return ctx.audio.toggleMute(msg.output);
    case 'night.toggle':
      return ctx.night.toggle();
    case 'night.set':
      return ctx.night.set({ warmth: msg.warmth, enabled: msg.enabled });
    case 'sleep.start':
      return ctx.sleep.start(msg.minutes);
    case 'sleep.cancel':
      return ctx.sleep.cancel();
    case 'media.control':
      return mediaControl(ctx, msg.action, msg.positionMs, msg.target);
    case 'nowplaying.musicVideo':
      return ctx.musicVideo.setEnabled(!!msg.enabled);
    case 'nowplaying.videoOverride':
      return ctx.musicVideo.override(msg.url);
    case 'nowplaying.videoOffset':
      return ctx.musicVideo.nudge(Number(msg.deltaMs) || 0);
    case 'nowplaying.videoRetry':
      return ctx.musicVideo.retry(msg.itag ?? undefined, msg.code);
    case 'nowplaying.fullVideo':
      ctx.config.update((c) => {
        c.ui.musicVideoFull = !!msg.enabled;
      });
      return ctx.hub.update((s) => {
        s.ui.musicVideoFull = !!msg.enabled;
      });
    case 'nowplaying.videoLook':
      return ctx.hub.update((s) => {
        if (msg.dim !== undefined) s.ui.musicVideoDim = Math.max(0, Math.min(90, Math.round(Number(msg.dim) || 0)));
        if (msg.art && ['large', 'medium', 'small', 'hidden'].includes(msg.art)) s.ui.musicVideoArt = msg.art;
      });
    case 'player.command': {
      if (ctx.hub.s.player.source === 'youtube') {
        const map = { pause: 'pause', play: 'play', toggle: 'toggle', seek: 'seek', stop: 'pause', next: 'forward', prev: 'back', sub: null, audio: null } as const;
        const action = map[msg.command];
        if (action) ctx.shell.send({ cmd: 'youtube', action, value: msg.value });
        return;
      }
      return ctx.mpv.command(msg.command, msg.value);
    }
    case 'app.close':
      return ctx.apps.close(msg.appId);
    case 'app.edit':
      return ctx.apps.edit(msg.appId, { hidden: msg.hidden, move: msg.move });
    case 'decor.start':
      return ctx.decor.startDecor('manual', msg.sceneId);
    case 'decor.stop':
      return ctx.decor.stopDecor();
    case 'decor.next':
      return ctx.decor.next();
    case 'decor.choose':
      return ctx.decor.choose(msg.sceneId);
    case 'decor.idle':
      return ctx.decor.setIdle({ enabled: msg.enabled, minutes: msg.minutes });
    case 'decor.mute':
      return ctx.decor.setMuted(!!msg.muted);
    case 'spotify.transfer':
      return ctx.spotify.transferHere();
    case 'spotify.play':
      return ctx.spotify.play(String(msg.uri));
    case 'feeds.refresh':
      return msg.source === 'youtube' ? ctx.youtubeFeed.refresh() : msg.source === 'spotify' ? ctx.spotify.refreshPicks() : ctx.stremio.refresh();
    case 'game.launch':
      return ctx.games.launch(msg.name);
    case 'gaming.play':
      return ctx.gaming.play(String(msg.gameId));
    case 'gaming.quit':
      return ctx.gaming.quit(String(msg.gameId));
    case 'gaming.wake':
      return ctx.gaming.wake();
    case 'gaming.rescan':
      return ctx.gaming.rescan();
    case 'mirror.pair':
      void ctx.phoneMirror.pair().catch((e) => ctx.hub.update((s) => Object.assign(s.phoneMirror, { status: 'error', message: (e as Error).message })));
      return;
    case 'mirror.cancel':
      return ctx.phoneMirror.cancel();
    case 'theme.accent': {
      const hex = normalizeHex(msg.color);
      if (!hex) throw new Error('Not a colour');
      ctx.config.update((c) => {
        c.accent = hex;
      });
      ctx.hub.update((s) => {
        s.ui.accent = hex;
      });
      return;
    }
    case 'update.check':
      // Answers at once; the download (minutes on a slow line) shows in s.update.
      void ctx.update.check(true);
      return;
    case 'update.install':
      return ctx.update.install('user');
    case 'update.later':
      return ctx.update.later();
    case 'update.retry':
      void ctx.update.retry();
      return;
    case 'update.seen':
      return ctx.update.seen();
    case 'system.restart':
      if (msg.target === 'pc') return ctx.system.restart('requested from the TV or phone', 15);
      if (msg.target === 'tvos') return ctx.system.restartTvos();
      throw new Error('Unknown restart target (pc or tvos)');
    case 'open.url':
    case 'youtube.queue':
      return ctx.drop.link(msg.url);
    case 'shell.hello':
    case 'shell.screen':
    case 'shell.heartbeat':
    case 'shell.activity':
    case 'shell.media':
    case 'shell.log':
    case 'shell.engine':
      return; // handled in ws.ts
  }
  log.warn('Unhandled message', { t: (msg as { t: string }).t, from: who.deviceId });
  throw new Error('Unknown message');
}
