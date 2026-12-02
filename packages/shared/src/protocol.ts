// WebSocket protocol between the agent and its clients (TV shell, phones, admin).
// Every message is a JSON object with a `t` discriminator. Messages that carry an
// `id` expect a `reply` with the same id.

import type { AudioOutput, Corner, InputSource, MusicVideoArt, PipSize, Role, TvState } from './state';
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
  /** target: the Spotify screens say 'spotify'; without it the screen in front, then what's playing, decides. */
  | { t: 'media.control'; action: 'playpause' | 'next' | 'prev' | 'seek' | 'stop'; positionMs?: number; target?: 'spotify' | 'player'; id?: number }
  | { t: 'nowplaying.musicVideo'; enabled: boolean; id?: number }
  | { t: 'nowplaying.videoOverride'; url: string; id?: number }
  /** Shifts the music video against the song (positive = video later); remembered per track. */
  | { t: 'nowplaying.videoOffset'; deltaMs: number; id?: number }
  /** The TV couldn't play the stream: fetch a fresh link, avoiding `itag` when it was a format (code 3/4) error. */
  | { t: 'nowplaying.videoRetry'; itag?: string | null; code?: number; id?: number }
  /** Full video mode on Now Playing; saved. */
  | { t: 'nowplaying.fullVideo'; enabled: boolean; id?: number }
  /** Live preview of the music video look while it is tuned in Advanced Settings (Save keeps it). */
  | { t: 'nowplaying.videoLook'; dim?: number; art?: MusicVideoArt; id?: number }
  | { t: 'player.command'; command: 'pause' | 'play' | 'toggle' | 'seek' | 'stop' | 'sub' | 'audio' | 'next' | 'prev'; value?: number; id?: number }
  | { t: 'theme.accent'; color: string; id?: number }
  | { t: 'open.url'; url: string; id?: number }
  | { t: 'youtube.queue'; url: string; id?: number }
  | { t: 'app.close'; appId: string; id?: number }
  | { t: 'app.edit'; appId: string; hidden?: boolean; move?: -1 | 1; id?: number }
  | { t: 'decor.start'; sceneId?: string; id?: number }
  | { t: 'decor.stop'; id?: number }
  /** Decor's sound off/on (Wallpaper Engine scenes); kept until changed. */
  | { t: 'decor.mute'; muted: boolean; id?: number }
  | { t: 'decor.next'; id?: number }
  /** Pick the scene yourself (null: back to the rules); a running scene switches right away. */
  | { t: 'decor.choose'; sceneId: string | null; id?: number }
  /** Decor starts by itself after this many idle minutes on Home (TV Settings). */
  | { t: 'decor.idle'; enabled?: boolean; minutes?: number; id?: number }
  | { t: 'spotify.transfer'; id?: number }
  /** Plays a track, album or playlist (spotify:… URI) on this PC and opens Now Playing. */
  | { t: 'spotify.play'; uri: string; id?: number }
  /** Fetch a Media tab row again now. */
  | { t: 'feeds.refresh'; source: 'youtube' | 'spotify' | 'stremio'; id?: number }
  | { t: 'game.launch'; name: string; id?: number }
  /** Gaming laptop: wake it if needed, start the game there, then show its HDMI input (or raise it, when it is this PC). */
  | { t: 'gaming.play'; gameId: string; id?: number }
  /** Ends the game running on the laptop (all of it, unsaved progress is lost). */
  | { t: 'gaming.quit'; gameId: string; id?: number }
  | { t: 'gaming.wake'; id?: number }
  | { t: 'gaming.rescan'; id?: number }
  /** Phone mirror: show the pairing QR on the TV / stop pairing or looking for the phone. */
  | { t: 'mirror.pair'; id?: number }
  | { t: 'mirror.cancel'; id?: number }
  | { t: 'shell.hello'; hwnd: number | null; pid: number | null; version: string; id?: number }
  | { t: 'shell.screen'; screen: string; childWindow?: string | null }
  | { t: 'shell.heartbeat' }
  | { t: 'shell.activity' }
  | { t: 'shell.media'; media: ShellMedia | null }
  /** A diagnostic from the TV page (e.g. a video that won't play) for the agent's log. */
  | { t: 'shell.log'; level: 'info' | 'warn'; msg: string; data?: Record<string, unknown> }
  /** Ambient mode reached a Wallpaper Engine wallpaper (or left it: null); the agent shows it over the TV. */
  | { t: 'shell.engine'; id: string | null }
  /** Updates (owner and TV only): check now, install the ready one, ask again tomorrow, retry a failed one, close the "Updated" card. */
  | { t: 'update.check' | 'update.install' | 'update.later' | 'update.retry' | 'update.seen'; id?: number }
  /** Restart the whole PC, or only the TV OS software. */
  | { t: 'system.restart'; target: 'pc' | 'tvos'; id?: number }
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
  'shell.log',
  'shell.engine',
]);
