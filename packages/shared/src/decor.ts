// Ambient / idle mode and Decor Studio (§5.14, §5.15): wallpapers rendered inside
// the launcher (video loops, web/HTML, photos, built-in generative scenes) or by
// Wallpaper Engine over it (its scenes: clocks, visualisers, particles), playlists,
// scenes with a picture preset, and rules that pick a scene.

/** 'engine': a Wallpaper Engine scene/preset that Wallpaper Engine itself draws over the TV window. */
export type WallpaperKind = 'video' | 'web' | 'image' | 'photos' | 'builtin' | 'engine';

export interface Wallpaper {
  id: string;
  name: string;
  kind: WallpaperKind;
  /** URL the TV loads (served by the agent under /wallpapers/), or the built-in id ('' for photos/engine). */
  src: string;
  thumb: string | null;
  source: 'wallpaper-engine' | 'upload' | 'url' | 'builtin' | 'folder';
  /** Photo-folder wallpapers: which media root/path to show. */
  folder?: { root: number; path: string } | null;
  addedAt: number;
}

export interface PlaylistItem {
  wallpaperId: string;
  /** Seconds on screen; 0 = a video plays to its end once. */
  seconds: number;
}

export interface Playlist {
  id: string;
  name: string;
  items: PlaylistItem[];
  shuffle: boolean;
}

export interface Scene {
  id: string;
  name: string;
  playlistId: string | null;
  /** Single wallpaper when there is no playlist. */
  wallpaperId: string | null;
  /** Picture preset applied while the scene runs (null = leave as is). */
  presetId: string | null;
  clock: 'none' | 'small' | 'large';
  weather: boolean;
}

export type WeatherKind = 'clear' | 'clouds' | 'fog' | 'rain' | 'snow' | 'storm';
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type SunPhase = 'day' | 'night' | 'golden';

export interface RuleConditions {
  /** Local time window "HH:MM"–"HH:MM" (may cross midnight). */
  time?: { from: string; to: string } | null;
  sun?: SunPhase[];
  weekdays?: number[];
  weather?: WeatherKind[];
  seasons?: Season[];
  /** Holiday ids (built-in or custom). */
  holidays?: string[];
}

export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  sceneId: string;
  when: RuleConditions;
}

export interface Holiday {
  id: string;
  name: string;
  /** "MM-DD" inclusive range; for movable feasts the agent computes dates (easter). */
  from: string;
  to: string;
  builtin?: boolean;
}

export interface DecorConfig {
  idle: { enabled: boolean; minutes: number };
  defaultSceneId: string;
  scenes: Scene[];
  playlists: Playlist[];
  rules: Rule[];
  holidays: Holiday[];
  /** Seconds per item when a playlist item says 0 and it isn't a video. */
  defaultSeconds: number;
  /** Extra folder to scan for Wallpaper Engine items (besides the Steam libraries). */
  wallpaperEngineDir: string;
  /** The owner's own pick: plays instead of what the rules pick, until set back to automatic (null). */
  chosenSceneId?: string | null;
  /** Decor without sound: Wallpaper Engine scenes (rain, fireplaces) are muted. */
  muted?: boolean;
}

/** A scene resolved for playback on the TV. */
export interface ResolvedScene {
  id: string;
  name: string;
  items: { wallpaper: Wallpaper; seconds: number }[];
  shuffle: boolean;
  clock: Scene['clock'];
  weather: boolean;
  presetId: string | null;
}

export interface DecorState {
  active: boolean;
  reason: 'idle' | 'manual' | null;
  scene: ResolvedScene | null;
  /** What would play right now (for the Decor tab / phone), and why: the owner's pick, a rule or the default. */
  suggested: { sceneId: string; sceneName: string; rule: string | null; chosen: boolean } | null;
  scenes: { id: string; name: string; thumb: string | null }[];
  idle: { enabled: boolean; minutes: number };
  /** Wallpaper Engine scenes play without sound (the phone's Mute decor). */
  muted: boolean;
  /** Context used by the rules, for display. */
  context: { weather: WeatherKind | null; season: Season; sun: SunPhase; holidays: string[] } | null;
  /** Bumped to ask the TV to advance to the next item. */
  skip: number;
}

export const BUILTIN_WALLPAPERS: Wallpaper[] = [
  { id: 'builtin:drift', name: 'Drift', kind: 'builtin', src: 'drift', thumb: null, source: 'builtin', addedAt: 0 },
  { id: 'builtin:aurora', name: 'Aurora', kind: 'builtin', src: 'aurora', thumb: null, source: 'builtin', addedAt: 0 },
  { id: 'builtin:dusk', name: 'Dusk', kind: 'builtin', src: 'dusk', thumb: null, source: 'builtin', addedAt: 0 },
  { id: 'builtin:clock', name: 'Clock', kind: 'builtin', src: 'clock', thumb: null, source: 'builtin', addedAt: 0 },
];

export function defaultDecor(): DecorConfig {
  return {
    idle: { enabled: true, minutes: 15 },
    defaultSceneId: 'drift',
    defaultSeconds: 60,
    wallpaperEngineDir: '',
    chosenSceneId: null,
    playlists: [
      {
        id: 'calm',
        name: 'Calm',
        shuffle: false,
        items: [
          { wallpaperId: 'builtin:drift', seconds: 120 },
          { wallpaperId: 'builtin:aurora', seconds: 120 },
          { wallpaperId: 'builtin:dusk', seconds: 120 },
        ],
      },
    ],
    scenes: [
      { id: 'drift', name: 'Calm colours', playlistId: 'calm', wallpaperId: null, presetId: 'decor', clock: 'small', weather: true },
      { id: 'clock', name: 'Big clock', playlistId: null, wallpaperId: 'builtin:clock', presetId: 'night', clock: 'none', weather: true },
    ],
    rules: [
      { id: 'late', name: 'Late night', enabled: true, sceneId: 'clock', when: { time: { from: '23:30', to: '06:00' } } },
    ],
    holidays: [],
  };
}

/** WMO weather code (Open-Meteo) → rule category. */
export function weatherKind(code: number | null | undefined): WeatherKind | null {
  if (code === null || code === undefined) return null;
  if (code <= 1) return 'clear';
  if (code <= 3) return 'clouds';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 95) return 'storm';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  return 'rain';
}

export function seasonOf(date: Date, lat: number): Season {
  const m = date.getMonth(); // 0-11, meteorological seasons
  const north: Season = m >= 2 && m <= 4 ? 'spring' : m >= 5 && m <= 7 ? 'summer' : m >= 8 && m <= 10 ? 'autumn' : 'winter';
  if (lat >= 0) return north;
  return ({ spring: 'autumn', summer: 'winter', autumn: 'spring', winter: 'summer' } as const)[north];
}
