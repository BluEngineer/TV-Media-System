// Shapes and defaults of the JSON files under the data dir (§7).

import type { AudioOutput, CompanionNic, Corner, GameEdit, LaptopDisplay, NightMethod, PipSize, ScannedGame } from '@tvos/shared';
import { DEFAULT_ACCENT, allFeatures, type Features } from '@tvos/shared';
import { DEV } from '../paths';

export interface Config {
  name: string;
  accent: string;
  location: { name: string; lat: number; lon: number };
  language: 'en';
  mdc: {
    /** "mock" runs a built-in fake panel; "panel" talks to the real PH55. */
    mode: 'panel' | 'mock';
    host: string;
    port: number;
    displayId: number;
    tls: boolean;
    pin: string;
    /** MDC input codes. The media PC arrives through an active DP→HDMI adapter, so it is an HDMI input on the panel. */
    inputs: { media: number; game: number };
    /** Set HDMI 2's device name to "Game" (some Samsung firmwares enable game mode for that). Verify on the PH55. */
    gameEditName: boolean;
    /** The app controls the input; keep the panel's auto source switching off. */
    forceAutoSourceOff: boolean;
    pollSec: number;
  };
  audio: {
    output: AudioOutput;
    gameAudio: AudioOutput;
    speakersetDeviceId: string | null;
    tvDeviceId: string | null;
    volumes: Record<AudioOutput, number>;
    step: number;
    /** Output muted by "Listen on phone" (silence the room); unmuted at the next start after a crash. */
    mirrorMuted: string | null;
  };
  picture: {
    preset: string;
    mediaPreset: string;
    /** Daytime colour temperature (hecto-kelvin) for panels that refuse colour tone; read from the panel on first connect. */
    dayColorTemp: number | null;
  };
  power: {
    pcWhenTvOff: 'always' | 'sleep';
    sleepDelayMin: number;
    measuredWakeSec: number | null;
    pauseOnTvOff: boolean;
    /** "TV off" = dark screen with the panel still running (instant on), or a full power-off (~1 min to boot). */
    tvOffMode: 'screen' | 'power';
    /** The panel speakers were muted by a screen-off "TV off"; the next "TV on" unmutes them. */
    screenOffMuted: boolean;
    weeklyRestart: { enabled: boolean; day: number; time: string };
    /** Panel power before a scheduled restart, restored after boot. */
    restoreAfterRestart: { panelPower: 'on' | 'off'; at: number } | null;
    /** Wake relay for Sleep mode (e.g. an HTTP endpoint on the NAS that sends the magic packet). */
    wakeUrl: string;
  };
  watchdog: { restartHungApps: boolean; hungSeconds: number };
  /** Default app ids already offered once (so new defaults appear, removed ones stay removed). */
  seenDefaultApps: string[];
  schedules: { id: string; enabled: boolean; days: number[]; on: string | null; off: string | null }[];
  ui: {
    nowPlayingAutoOpen: boolean;
    musicVideoDefault: boolean;
    /** Darkening of the music video behind Now Playing, 0–90 %. */
    musicVideoDim: number;
    /** Album cover size on Now Playing while a music video plays. */
    musicVideoArt: 'large' | 'medium' | 'small' | 'hidden';
    /** Full video mode on Now Playing (toggled on the TV). */
    musicVideoFull: boolean;
    controllerHints: boolean;
    pip: { corner: Corner; size: PipSize };
  };
  controller: {
    globalHome: boolean;
    xinput: boolean;
    hid: boolean;
    /** Also drive the launcher's navigation from the agent (if the Gamepad API misbehaves). */
    agentNav: boolean;
    repeatDelayMs: number;
    repeatRateMs: number;
  };
  pointer: { speed: number };
  network: { port: number; bind: string; publicUrl: string; tailscaleUrl: string };
  guests: { hours: number };
  sleepTimer: { defaultMinutes: number; options: number[] };
  integrations: {
    spotify: { clientId: string; redirectUri: string; deviceName: string; mock: boolean; keepDesktopRunning: boolean };
    moonlight: { host: string; path: string };
    stremio: { mock: boolean; email: string };
    twitch: { clientId: string; mock: boolean };
    /** recommendFrom: the browser whose YouTube sign-in yt-dlp uses for the Media tab's recommendations ('' = off). */
    youtube: { url: string; userAgent: string; recommendFrom: string };
    /** cacheGb: size cap of the downloaded music-video clips. */
    ytdlp: { path: string; autoUpdate: boolean; format: string; lastUpdate: number | null; cacheGb: number };
    mpv: { path: string; args: string[] };
    ffmpeg: { path: string };
  };
  media: {
    photoRoots: { name: string; path: string }[];
    videoRoots: { name: string; path: string }[];
    slideshowSec: number;
  };
  /** Features this TV uses; switched-off ones are hidden and their background checks stop. */
  features: Features;
  /** Automatic updates from GitHub releases. */
  updates: {
    /** GitHub repository with the releases ("owner/name"). */
    repo: string;
    /** After 3 days of "Later", install by itself at night while the TV is off. */
    autoInstall: boolean;
  };
  /** The gaming laptop (companion). */
  gaming: {
    /**
     * Where its picture shows when a game starts. auto: HDMI 2 ('game'), unless the companion
     * runs on this PC (then the game is raised over the TV window); game: always HDMI 2; none: leave the panel.
     */
    input: 'auto' | 'game' | 'none';
    wakeOnLan: boolean;
    /** MAC to wake; empty: the one the companion reported for the adapter that reaches this PC. */
    mac: string;
    /** How long Play waits for a woken laptop to come online. */
    wakeWaitSec: number;
    /** Projection mode the laptop switches to before a game (Win+P): leave, external (second screen only), clone, extend. */
    display: LaptopDisplay;
    /** When the game closes: back to the media PC's input (or the TV window, when it is this PC). */
    returnOnExit: boolean;
    /** Games on this PC (several screens): make the TV Windows' main display while one runs, so it opens there. */
    tvMain: boolean;
  };
}

export const TV_USER_AGENT =
  'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36';

/** Music video stream: never AV1 (no hardware decode on UHD 630) and a direct HTTPS file, because the
 *  shell's <video> can't play YouTube's HLS playlists. Falls back to any non-AV1 stream. */
/** Up to 1080p is plenty for a dimmed background (owner's call) and downloads ~8x smaller than 4K. */
export const YTDLP_FORMAT = 'bestvideo[vcodec!^=av01][height<=1080][protocol=https]/bestvideo[vcodec!^=av01][height<=1080]';
/** Earlier defaults, upgraded in place when found in a saved config. */
export const YTDLP_FORMATS_OLD = ['bestvideo[vcodec!^=av01][height<=2160]', 'bestvideo[vcodec!^=av01][height<=2160][protocol=https]/bestvideo[vcodec!^=av01][height<=2160]'];

export function defaultConfig(): Config {
  return {
    name: 'Living room',
    accent: DEFAULT_ACCENT,
    location: { name: 'Amsterdam', lat: 52.37, lon: 4.89 },
    language: 'en',
    mdc: {
      mode: DEV ? 'mock' : 'panel',
      host: '10.0.0.2',
      port: 1515,
      displayId: 17, // the PH55's ID; the panel ignores frames for any other ID
      tls: false,
      pin: '',
      inputs: { media: 0x21, game: 0x23 },
      gameEditName: false,
      forceAutoSourceOff: true,
      pollSec: 10,
    },
    audio: {
      output: 'speakerset',
      gameAudio: 'tv',
      speakersetDeviceId: null,
      tvDeviceId: null,
      volumes: { speakerset: 30, tv: 20 },
      step: 2,
      mirrorMuted: null,
    },
    picture: { preset: 'standard', mediaPreset: 'standard', dayColorTemp: null },
    power: {
      pcWhenTvOff: 'always',
      sleepDelayMin: 5,
      measuredWakeSec: null,
      pauseOnTvOff: true,
      tvOffMode: 'screen',
      screenOffMuted: false,
      weeklyRestart: { enabled: true, day: 1, time: '04:00' },
      restoreAfterRestart: null,
      wakeUrl: '',
    },
    watchdog: { restartHungApps: false, hungSeconds: 45 },
    seenDefaultApps: [],
    schedules: [],
    ui: { nowPlayingAutoOpen: true, musicVideoDefault: false, musicVideoDim: 30, musicVideoArt: 'small', musicVideoFull: false, controllerHints: false, pip: { corner: 'br', size: 'small' } },
    controller: { globalHome: true, xinput: true, hid: true, agentNav: false, repeatDelayMs: 380, repeatRateMs: 110 },
    pointer: { speed: 1.6 },
    network: { port: 8420, bind: '0.0.0.0', publicUrl: '', tailscaleUrl: '' },
    guests: { hours: 6 },
    sleepTimer: { defaultMinutes: 30, options: [15, 30, 45, 60, 90] },
    integrations: {
      spotify: { clientId: '', redirectUri: 'http://127.0.0.1:8420/api/spotify/callback', deviceName: '', mock: DEV, keepDesktopRunning: !DEV },
      moonlight: { host: '', path: '' },
      stremio: { mock: DEV, email: '' },
      twitch: { clientId: '', mock: DEV },
      youtube: { url: 'https://www.youtube.com/tv', userAgent: TV_USER_AGENT, recommendFrom: '' },
      ytdlp: { path: '', autoUpdate: true, format: YTDLP_FORMAT, lastUpdate: null, cacheGb: 6 },
      mpv: { path: '', args: [] },
      ffmpeg: { path: '' },
    },
    media: { photoRoots: [], videoRoots: [], slideshowSec: 8 },
    features: allFeatures(),
    updates: { repo: 'BluEngineer/TV-Media-System', autoInstall: true },
    gaming: { input: 'auto', wakeOnLan: true, mac: '', wakeWaitSec: 90, display: 'leave', returnOnExit: true, tvMain: true },
  };
}

/** gaming.json: the paired laptop and the library it reported, plus the owner's edits. */
export interface GamingFile {
  host: GamingHost | null;
  /** Last library the companion sent, kept so the TV shows it while the laptop is off. */
  scanned: ScannedGame[];
  scannedAt: number | null;
  scanErrors: string[];
  manual: ScannedGame[];
  edits: Record<string, GameEdit>;
  /** Last time each game was started from the TV. */
  played: Record<string, number>;
  /** Art auto-fetch attempts per game, so a miss isn't retried at every start. */
  artTried: Record<string, number>;
  /** Descriptions found per game (an empty text: looked, found nothing; tried again after a week). */
  descriptions: Record<string, { text: string; source: string; at: number }>;
  /** The main display before the TV took over for a game (this PC only), put back when it closes. */
  restoreMain: string | null;
}

export interface GamingHost {
  name: string;
  hostname: string;
  tokenHash: string;
  pairedAt: number;
  lastSeen: number | null;
  /** IP it last connected from. */
  address: string | null;
  version: string | null;
  nics: CompanionNic[];
}

export function defaultGaming(): GamingFile {
  return { host: null, scanned: [], scannedAt: null, scanErrors: [], manual: [], edits: {}, played: {}, artTried: {}, descriptions: {}, restoreMain: null };
}

export interface NightConfig {
  enabled: boolean;
  method: NightMethod;
  warmth: number;
  from: string;
  to: string;
  override: { state: 'on' | 'off'; until: string } | null;
}

export function defaultNight(): NightConfig {
  return { enabled: true, method: 'tone', warmth: 60, from: 'sunset', to: '07:00', override: null };
}

export interface Device {
  id: string;
  name: string;
  role: 'owner' | 'guest';
  tokenHash: string;
  createdAt: number;
  lastSeen: number | null;
  expiresAt: number | null;
}

export interface DevicesFile {
  devices: Device[];
}

export interface Secrets {
  spotify?: { accessToken: string; refreshToken: string; expiresAt: number };
  stremio?: { authKey: string; email: string };
  twitch?: { accessToken: string; refreshToken: string; expiresAt: number; userId?: string };
  steamgriddbKey?: string;
  tmdbKey?: string;
}

export interface MusicVideoCache {
  [trackKey: string]: {
    videoId: string | null;
    manual: boolean;
    at: number;
    /** Video time minus song time (ms) for this video, and how it was found. */
    offsetMs?: number;
    sync?: 'audio' | 'length' | 'manual';
    /** The album-audio match ran for this video (with or without a result), so it isn't repeated. */
    alignTried?: boolean;
  };
}
