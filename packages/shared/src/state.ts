// The single state snapshot the agent broadcasts to the TV shell and phones.
// Clients receive the full snapshot on connect, then merge patches (see patch.ts).

import type { DecorState } from './decor';
import { emptyGaming, type GamingState } from './gaming';
import { emptyFeeds, type FeedsState } from './feeds';
import { emptyUpdate, type UpdateState } from './update';
import { allFeatures, type Features } from './features';

export type InputSource = 'media' | 'game';
export type AudioOutput = 'speakerset' | 'tv';
export type Corner = 'tl' | 'tr' | 'bl' | 'br';
export type PipSize = 'small' | 'medium' | 'large';
export type ColorTone = 'cool2' | 'cool1' | 'normal' | 'warm1' | 'warm2' | 'off';
export type PowerState = 'on' | 'off' | 'unknown';
export type Role = 'shell' | 'owner' | 'guest';
export type IntegrationStatus = 'unconfigured' | 'disconnected' | 'connecting' | 'connected' | 'error' | 'mock';

export interface PanelState {
  /** MDC link is up and the panel answers. */
  online: boolean;
  /** Connected to the built-in mock panel instead of real hardware. */
  mock: boolean;
  power: PowerState;
  input: InputSource;
  /** Raw MDC input code as reported by the panel, for diagnostics. */
  inputRaw: number | null;
  /** Backlight (MDC manual lamp), 0-100. */
  backlight: number;
  volume: number;
  mute: boolean;
  colorTone: ColorTone;
  /** Colour temperature in hecto-kelvin (e.g. 65 = 6500 K), when the panel reports it. */
  colorTemp: number | null;
  pip: { on: boolean; corner: Corner; size: PipSize };
  /** Software fallback (Windows gamma ramp) is applied because MDC is unreachable. */
  fallback: boolean;
  info: { model: string | null; serial: string | null; firmware: string | null; networkStandby: boolean | null };
}

export interface AudioDevice {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface AudioState {
  /** Helper process for Windows audio endpoints is running. */
  available: boolean;
  output: AudioOutput;
  volumes: Record<AudioOutput, number>;
  muted: Record<AudioOutput, boolean>;
  /** Where the gaming PC's audio goes while HDMI 2 is active (manual switch). */
  gameAudio: AudioOutput;
  devices: AudioDevice[];
  mapped: Record<AudioOutput, string | null>;
  /** "Listen on phone": phones receiving the PC's sound, and whether the room speakers are silenced for them. */
  mirror: { listeners: number; silenced: boolean };
}

export type NightMethod = 'tone' | 'temperature';

export interface NightState {
  /** Automatic schedule enabled. */
  enabled: boolean;
  /** Warm filter currently applied (schedule or manual override). */
  active: boolean;
  warmth: number;
  method: NightMethod;
  /** "sunset" or "HH:MM". */
  from: string;
  /** "sunrise" or "HH:MM". */
  to: string;
  override: { state: 'on' | 'off'; until: string } | null;
  /** Today's resolved window as local "HH:MM" strings. */
  window: { start: string; end: string } | null;
  /** Human label for the warmth value, e.g. "Warm 1" or "4500 K". */
  warmthLabel: string;
  /** One-line description for the Quick panel. */
  note: string;
}

export interface PresetSummary {
  id: string;
  name: string;
  locked: boolean;
  input: InputSource | null;
}

export interface PictureState {
  /** Active preset id (game while HDMI 2 is active). */
  preset: string;
  /** Last media preset, restored when leaving HDMI 2. */
  mediaPreset: string;
  presets: PresetSummary[];
  /** Advanced Settings is live-previewing an unsaved preset. */
  previewing: string | null;
}

export interface TrackRef {
  title: string;
  artist: string;
  artUrl?: string | null;
  durationMs?: number;
}

export interface NowPlaying {
  source: 'spotify' | 'mpv' | null;
  playing: boolean;
  id: string | null;
  title: string;
  artist: string;
  album: string;
  year: string;
  artUrl: string | null;
  progressMs: number;
  durationMs: number;
  /** Agent clock when progressMs was sampled; clients extrapolate while playing. */
  sampledAt: number;
  palette: string[];
  device: string | null;
  /** Playback is on this PC's Spotify Connect device. */
  onThisDevice: boolean;
  upNext: TrackRef[];
  musicVideo: {
    enabled: boolean;
    status: 'off' | 'searching' | 'ready' | 'unavailable' | 'error';
    streamUrl: string | null;
    videoId: string | null;
    /** Video time minus song time (ms): positive when the video has an intro. The TV keeps the video on this. */
    offsetMs: number;
    /** How offsetMs was found: matched against the album audio, guessed from the lengths, set by hand, or not yet. */
    sync: MusicVideoSync;
  };
}

export type MusicVideoSync = 'audio' | 'length' | 'manual' | 'none';

export type MusicVideoArt = 'large' | 'medium' | 'small' | 'hidden';

export interface SleepState {
  active: boolean;
  minutes: number;
  startedAt: number | null;
  endsAt: number | null;
}

export interface ForegroundState {
  /** App id of the foreground app, or "launcher". */
  appId: string | null;
  title: string;
  launcher: boolean;
}

export interface WeatherState {
  tempC: number;
  code: number;
  label: string;
  updatedAt: number;
}

export interface SystemState {
  name: string;
  version: string;
  dev: boolean;
  pcWhenTvOff: 'always' | 'sleep';
  measuredWakeSec: number | null;
  weeklyRestart: { enabled: boolean; day: number; time: string; nextAt: string | null; pending: boolean };
  weather: WeatherState | null;
  location: { name: string; lat: number; lon: number };
  /** URLs the phone can reach the agent on (LAN, Tailscale). */
  urls: { lan: string | null; tailscale: string | null };
  notice: string | null;
  /** For "PC when TV is off = Sleep": a relay URL the phone calls to wake the PC, and its MAC. */
  wake: { url: string; mac: string | null };
  /**
   * Nobody has touched the PC for Windows' screen-off time. The TV pauses its background videos then:
   * a playing video (even muted) keeps Windows from turning the screens off.
   */
  screensIdle: boolean;
}

export interface UiState {
  accent: string;
  nowPlayingAutoOpen: boolean;
  musicVideoDefault: boolean;
  /** How much the music video behind Now Playing is darkened, 0–90 %. */
  musicVideoDim: number;
  /** Album cover size on Now Playing while a music video plays. */
  musicVideoArt: MusicVideoArt;
  /** Full video: while the controls are hidden, Now Playing shows only the video (no text, cover or dimming). */
  musicVideoFull: boolean;
  controllerHints: boolean;
  /** Features this TV uses (Advanced Settings → Features); switched-off ones are hidden everywhere. */
  features: Features;
}

export interface ShellState {
  connected: boolean;
  screen: string;
  lastSeen: number | null;
  /** Electron child window currently in front (youtube, browser, ...). */
  childWindow: string | null;
}

export interface ControllerState {
  /** Agent reads the controller natively and handles Guide/PS globally. */
  globalHome: boolean;
  connected: { kind: 'xinput' | 'dualsense' | 'dualshock4'; index: number }[];
}

export interface AppArt {
  hero: string | null;
  /** 3840×2160 variant, when the source was large enough. */
  hero4k: string | null;
  heroBlur: string | null;
  logo: string | null;
  grid: string | null;
  /** Portrait box art (games). */
  cover: string | null;
  colors: string[];
}

export interface AppTile {
  id: string;
  name: string;
  type: 'exe' | 'url' | 'uwp' | 'internal' | 'web';
  icon: string;
  tint: [string, string];
  available: boolean;
  running: boolean;
  art: AppArt;
}

export interface ContinueItem {
  id: string;
  type: 'movie' | 'series' | string;
  title: string;
  meta: string;
  progress: number;
  backdrop: string | null;
  poster: string | null;
  deepLink: string | null;
  videoId: string | null;
  /** IMDb rating of the film or series ("8.4"). */
  rating?: string | null;
}

export interface TwitchStream {
  userLogin: string;
  userName: string;
  title: string;
  game: string;
  viewers: number;
  thumbnail: string;
  startedAt: string;
}

export interface IntegrationsState {
  spotify: IntegrationStatus;
  stremio: IntegrationStatus;
  twitch: IntegrationStatus;
  steamgriddb: IntegrationStatus;
  tmdb: IntegrationStatus;
  ytdlp: 'ok' | 'missing' | 'updating' | 'error';
  mpv: 'ok' | 'missing';
  twitchLive: TwitchStream[];
  /** Pending OAuth device-code prompts (Twitch) shown in settings. */
  deviceCode: { service: string; userCode: string; verificationUri: string; expiresAt: number } | null;
  moonlight: 'unconfigured' | 'ok' | 'error' | 'missing';
  /** The Spotify desktop app on this PC is visible as a Connect device. */
  spotifyDeviceHere: boolean;
}

export interface AlertItem {
  id: string;
  level: 'info' | 'warn' | 'error';
  source: string;
  message: string;
  at: number;
  resolved: boolean;
}

export interface MediaPlayerState {
  /** A video is playing: mpv (local/NAS files) or YouTube in its TV window. */
  active: boolean;
  source: 'mpv' | 'youtube' | null;
  artUrl: string | null;
  /** YouTube channel, when known. */
  artist: string;
  path: string | null;
  title: string;
  paused: boolean;
  positionSec: number;
  durationSec: number;
  sampledAt: number;
  subtitles: string;
  audioTrack: string;
}

/** A game the gaming PC offers through Moonlight (Sunshine/GeForce Experience apps). */
export interface GameEntry {
  name: string;
  art: string | null;
}

/** Phone mirror (Home's Mirror tile): an Android phone on the TV over Wi-Fi (scrcpy, wireless debugging). */
export interface PhoneMirrorState {
  /** pairing: the TV shows a QR to scan; connecting: looking for the phone; running: it is on the TV; error: message says why. */
  status: 'idle' | 'pairing' | 'connecting' | 'running' | 'error';
  /** QR code (SVG) for the phone's Wireless debugging → Pair device with QR code. */
  qr: string | null;
  message: string | null;
  /** The phone's model, once found. */
  device: string | null;
  /** A phone was paired before (so one that can't be found probably has Wireless debugging off). */
  paired: boolean;
}

export interface TvState {
  panel: PanelState;
  audio: AudioState;
  night: NightState;
  picture: PictureState;
  nowPlaying: NowPlaying;
  player: MediaPlayerState;
  sleep: SleepState;
  foreground: ForegroundState;
  system: SystemState;
  ui: UiState;
  shell: ShellState;
  controller: ControllerState;
  apps: AppTile[];
  continueWatching: ContinueItem[];
  integrations: IntegrationsState;
  alerts: AlertItem[];
  decor: DecorState;
  games: GameEntry[];
  /** The gaming laptop (companion) and its game library. */
  gaming: GamingState;
  /** Media tab rows: Stremio library, YouTube recommendations, Spotify picks. */
  feeds: FeedsState;
  phoneMirror: PhoneMirrorState;
  /** Automatic updates from GitHub (version, what's new, the popup). */
  update: UpdateState;
}

export const DEFAULT_ACCENT = '#C6F432';
export const ACCENT_PRESETS = ['#C6F432', '#8FB3FF', '#FF6B3D', '#EDEBE6'] as const;

export function emptyNowPlaying(): NowPlaying {
  return {
    source: null,
    playing: false,
    id: null,
    title: '',
    artist: '',
    album: '',
    year: '',
    artUrl: null,
    progressMs: 0,
    durationMs: 0,
    sampledAt: 0,
    palette: [],
    device: null,
    onThisDevice: false,
    upNext: [],
    musicVideo: { enabled: false, status: 'off', streamUrl: null, videoId: null, offsetMs: 0, sync: 'none' },
  };
}

export function initialState(): TvState {
  return {
    panel: {
      online: false,
      mock: false,
      power: 'unknown',
      input: 'media',
      inputRaw: null,
      backlight: 70,
      volume: 20,
      mute: false,
      colorTone: 'normal',
      colorTemp: null,
      pip: { on: false, corner: 'br', size: 'small' },
      fallback: false,
      info: { model: null, serial: null, firmware: null, networkStandby: null },
    },
    audio: {
      available: false,
      output: 'speakerset',
      volumes: { speakerset: 30, tv: 20 },
      muted: { speakerset: false, tv: false },
      gameAudio: 'tv',
      devices: [],
      mapped: { speakerset: null, tv: null },
      mirror: { listeners: 0, silenced: false },
    },
    night: {
      enabled: true,
      active: false,
      warmth: 60,
      method: 'tone',
      from: 'sunset',
      to: '07:00',
      override: null,
      window: null,
      warmthLabel: 'Warm 1',
      note: '',
    },
    picture: { preset: 'standard', mediaPreset: 'standard', presets: [], previewing: null },
    nowPlaying: emptyNowPlaying(),
    player: {
      active: false,
      source: null,
      artUrl: null,
      artist: '',
      path: null,
      title: '',
      paused: false,
      positionSec: 0,
      durationSec: 0,
      sampledAt: 0,
      subtitles: '',
      audioTrack: '',
    },
    sleep: { active: false, minutes: 0, startedAt: null, endsAt: null },
    foreground: { appId: 'launcher', title: '', launcher: true },
    system: {
      name: 'TV',
      version: 'dev',
      dev: false,
      pcWhenTvOff: 'always',
      measuredWakeSec: null,
      weeklyRestart: { enabled: true, day: 0, time: '04:00', nextAt: null, pending: false },
      weather: null,
      location: { name: 'Amsterdam', lat: 52.37, lon: 4.89 },
      urls: { lan: null, tailscale: null },
      notice: null,
      wake: { url: '', mac: null },
      screensIdle: false,
    },
    ui: { accent: DEFAULT_ACCENT, nowPlayingAutoOpen: true, musicVideoDefault: false, musicVideoDim: 30, musicVideoArt: 'small', musicVideoFull: false, controllerHints: false, features: allFeatures() },
    shell: { connected: false, screen: 'home', lastSeen: null, childWindow: null },
    controller: { globalHome: false, connected: [] },
    apps: [],
    continueWatching: [],
    integrations: {
      spotify: 'unconfigured',
      stremio: 'unconfigured',
      twitch: 'unconfigured',
      steamgriddb: 'unconfigured',
      tmdb: 'unconfigured',
      ytdlp: 'missing',
      mpv: 'missing',
      twitchLive: [],
      deviceCode: null,
      moonlight: 'unconfigured',
      spotifyDeviceHere: false,
    },
    alerts: [],
    decor: {
      active: false,
      reason: null,
      scene: null,
      suggested: null,
      scenes: [],
      idle: { enabled: true, minutes: 15 },
      muted: false,
      context: null,
      skip: 0,
    },
    games: [],
    gaming: emptyGaming(),
    feeds: emptyFeeds(),
    phoneMirror: { status: 'idle', qr: null, message: null, device: null, paired: false },
    update: emptyUpdate(),
  };
}
