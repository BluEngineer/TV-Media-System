// WebSocket protocol between the agent and its clients (TV shell, phones, admin).
// Every message is a JSON object with a `t` discriminator. Messages that carry an
// `id` expect a `reply` with the same id.

import type { AudioOutput, Corner, InputSource, PipSize, Role, TvState } from './state';
import type { MergePatch } from './patch';

export type RemoteKey =
  | 'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'home' | 'quick' | 'menu'
  | 'playpause' | 'next' | 'prev' | 'volup' | 'voldown' | 'mute'
  | 'enter' | 'backspace' | 'tab' | 'escape' | 'space';

export type NavAction = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'quick' | 'menu' | 'home';

export type ClientMessage =
  | { t: 'remote.key'; key: RemoteKey; id?: number }
  | { t: 'remote.text'; text: string; id?: number }
  | { t: 'pointer.move'; dx: number; dy: number }
  | { t: 'pointer.click'; button: 'left' | 'right' | 'middle' }
  | { t: 'pointer.scroll'; dy: number; dx?: number }
  | { t: 'app.launch'; appId: string; action?: string; id?: number }
  | { t: 'home'; id?: number }
  | { t: 'power'; on: boolean; id?: number }
  | { t: 'panel.backlight'; value: number; id?: number }
  | { t: 'input.set'; source: InputSource; id?: number }
  | { t: 'pip.set'; on?: boolean; corner?: Corner; size?: PipSize; id?: number }
  | { t: 'preset.apply'; presetId: string; id?: number }
  | { t: 'audio.output'; output: AudioOutput; id?: number }
  | { t: 'audio.gameOutput'; output: AudioOutput; id?: number }
  | { t: 'volume.set'; output: AudioOutput; value: number; id?: number }
  | { t: 'volume.step'; delta: number; id?: number }
  | { t: 'mute.toggle'; output?: AudioOutput; id?: number }
  | { t: 'night.toggle'; id?: number }
  | { t: 'night.set'; warmth?: number; enabled?: boolean; id?: number }
  | { t: 'sleep.start'; minutes: number; id?: number }
  | { t: 'sleep.cancel'; id?: number }
  | { t: 'media.control'; action: 'playpause' | 'next' | 'prev' | 'seek' | 'stop'; positionMs?: number; id?: number }
  | { t: 'nowplaying.musicVideo'; enabled: boolean; id?: number }
  | { t: 'nowplaying.videoOverride'; url: string; id?: number }
  | { t: 'player.command'; command: 'pause' | 'play' | 'toggle' | 'seek' | 'stop' | 'sub' | 'audio' | 'next' | 'prev'; value?: number; id?: number }
  | { t: 'theme.accent'; color: string; id?: number }
  | { t: 'open.url'; url: string; id?: number }
  | { t: 'youtube.queue'; url: string; id?: number }
  | { t: 'app.close'; appId: string; id?: number }
  | { t: 'app.edit'; appId: string; hidden?: boolean; move?: -1 | 1; id?: number }
  | { t: 'decor.start'; sceneId?: string; id?: number }
  | { t: 'decor.stop'; id?: number }
  | { t: 'decor.next'; id?: number }
  | { t: 'spotify.transfer'; id?: number }
  | { t: 'game.launch'; name: string; id?: number }
  | { t: 'shell.hello'; hwnd: number | null; pid: number | null; version: string; id?: number }
  | { t: 'shell.screen'; screen: string; childWindow?: string | null }
  | { t: 'shell.heartbeat' }
  | { t: 'shell.activity' }
  | { t: 'shell.media'; media: ShellMedia | null }
  | { t: 'ping'; id?: number };

/** What's playing in a shell child window (YouTube TV), read from its page. */
export interface ShellMedia {
  source: 'youtube';
  title: string;
  artist: string;
  artUrl: string | null;
  positionSec: number;
  durationSec: number;
  paused: boolean;
}

export type ShellCommand =
  | { cmd: 'nav'; action: NavAction }
  | { cmd: 'home' }
  | { cmd: 'quick'; open?: boolean }
  | { cmd: 'screen'; screen: string; params?: Record<string, unknown> }
  | { cmd: 'openWindow'; kind: 'youtube' | 'browser' | 'web'; url: string; appId?: string; userAgent?: string; toolbar?: boolean }
  | { cmd: 'closeWindows'; keep?: string[] }
  | { cmd: 'showPhoto'; url: string; title?: string }
  | { cmd: 'idle'; on: boolean }
  | { cmd: 'notice'; text: string }
  | { cmd: 'ambient'; on: boolean }
  | { cmd: 'capture' }
  | { cmd: 'youtube'; action: 'toggle' | 'play' | 'pause' | 'seek' | 'forward' | 'back'; value?: number }
  | { cmd: 'reload' };

export type ServerMessage =
  | { t: 'hello'; role: Role; deviceId: string; deviceName: string; state: TvState; serverTime: number }
  | { t: 'state'; state: TvState }
  | { t: 'patch'; patch: MergePatch<TvState> }
  | { t: 'reply'; id: number; ok: boolean; data?: unknown; error?: string }
  | { t: 'shell'; command: ShellCommand }
  | { t: 'notice'; level: 'info' | 'warn'; text: string }
  | { t: 'revoked' }
  | { t: 'pong'; id?: number; serverTime: number };

/** Message types a guest token may send. Everything else is owner/shell only. */
export const GUEST_ALLOWED: ReadonlySet<ClientMessage['t']> = new Set<ClientMessage['t']>([
  'remote.key',
  'remote.text',
  'pointer.move',
  'pointer.click',
  'pointer.scroll',
  'media.control',
  'player.command',
  'volume.step',
  'youtube.queue',
  'open.url',
  'ping',
]);

/** Remote keys a guest may not send. */
export const GUEST_BLOCKED_KEYS: ReadonlySet<RemoteKey> = new Set<RemoteKey>(['quick']);

export const SHELL_ONLY: ReadonlySet<ClientMessage['t']> = new Set<ClientMessage['t']>([
  'shell.hello',
  'shell.screen',
  'shell.heartbeat',
  'shell.activity',
  'shell.media',
]);
