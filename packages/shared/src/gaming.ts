// The gaming laptop: a small companion program on that PC scans its installed games
// and starts them; the agent keeps the library (art, the owner's edits) and switches
// the panel to the laptop's HDMI input. Types shared by agent, companion and the UIs.

import type { AppArt } from './state';

export type GameStore = 'steam' | 'gog' | 'epic' | 'battlenet' | 'manual';

/** How a game starts on the laptop: its executable, or a store link (steam://rungameid/…). */
export type LaunchSpec =
  | { mode: 'exe'; exe: string; args: string; cwd: string; env?: Record<string, string> }
  | { mode: 'uri'; uri: string };

/** A game as the companion found it on the laptop (manual entries use the same shape). */
export interface ScannedGame {
  /** Stable id: "steam:1091500", "gog:1423049311", "epic:Fortnite", "manual:k3x9". */
  id: string;
  store: GameStore;
  storeId: string;
  name: string;
  installDir: string;
  /** The game's own executable, chosen past launchers (REDprelauncher etc.); null when none was found. */
  exe: string | null;
  args: string;
  cwd: string | null;
  /** Other executables worth offering in Advanced Settings (the store's own entry, launchers). */
  candidates: string[];
  /** Store link that starts it through the store's client. */
  uri: string | null;
  /** The store app's own command that starts it (Battle.net.exe --exec="launch Pro"), for games that only start through it. */
  storeLaunch?: { exe: string; args: string } | null;
  /**
   * How it starts unless the owner picks otherwise: Steam games through Steam (uri), Battle.net games
   * through Battle.net (store), others their own exe.
   */
  defaultMode: 'exe' | 'uri' | 'store';
  /** Process names that mean "running" (lower case, e.g. "cyberpunk2077.exe"). */
  processNames: string[];
}

export interface GameLaunchEdit {
  /** default: what the scan chose; exe / uri: the owner's own. */
  mode: 'default' | 'exe' | 'uri';
  exe?: string;
  args?: string;
  cwd?: string;
  uri?: string;
}

/** The owner's changes to a game (Advanced Settings → Gaming). */
export interface GameEdit {
  name?: string;
  hidden?: boolean;
  /** Search words for SteamGridDB, when the name finds the wrong game. */
  artQuery?: string;
  /** The owner's own description (else the one found on Steam or Wikipedia). */
  description?: string;
  /** The SteamGridDB game the owner picked art from: later lookups use it too. */
  artGameId?: number;
  launch?: GameLaunchEdit;
}

/** One image to choose from (SteamGridDB). */
export interface ArtOption {
  id: number;
  url: string;
  thumb: string;
  width: number;
  height: number;
  style?: string;
  author?: string;
}

export type GameArtKind = 'cover' | 'hero' | 'logo';

/** What an art chooser shows for a game: the SteamGridDB games it may be, and that game's images. */
export interface GameArtOptions {
  matches: { id: number; name: string; year?: number }[];
  /** The match the images are from. */
  sgdbId: number | null;
  options: ArtOption[];
  /** URL of the image in use, when it came from SteamGridDB. */
  current: string | null;
  /** SteamGridDB has more on the next page. */
  more: boolean;
}

/** Windows projection mode the laptop switches to before a game starts (DisplaySwitch.exe). */
export type LaptopDisplay = 'leave' | 'external' | 'clone' | 'extend';

export interface CompanionNic {
  name: string;
  mac: string;
  address: string;
  /** This interface reaches the TV PC: its MAC is the one Wake-on-LAN needs. */
  primary: boolean;
}

export interface BrowseEntry {
  name: string;
  path: string;
  kind: 'drive' | 'dir' | 'exe';
  size?: number;
}

/** Companion → agent (over /ws/companion). */
export type CompanionMessage =
  | { t: 'hello'; name: string; hostname: string; version: string; nics: CompanionNic[] }
  | { t: 'games'; games: ScannedGame[]; scannedAt: number; errors: string[] }
  | { t: 'running'; games: RunningGame[] }
  | { t: 'reply'; id: number; ok: boolean; data?: unknown; error?: string }
  | { t: 'ping' };

export interface RunningGame {
  id: string;
  pid: number;
  exe: string;
}

/** Agent → companion. Messages with an id expect a reply. */
export type CompanionCommand =
  | { t: 'scan'; id: number }
  /** focus: process names whose window the companion brings to the front (null: the agent does it). */
  | { t: 'launch'; id: number; gameId: string; name: string; spec: LaunchSpec; focus: string[] | null; display: LaptopDisplay }
  | { t: 'quit'; id: number; gameId: string }
  | { t: 'browse'; id: number; path: string }
  /** Which process names mean which game is running. */
  | { t: 'watch'; games: { id: string; names: string[] }[] }
  | { t: 'pong' };

export interface GamingHostState {
  status: 'unpaired' | 'offline' | 'waking' | 'online';
  name: string | null;
  /** The companion runs on this PC (one PC for TV and games): games show on the media input. */
  local: boolean;
  /** A MAC is known and Wake-on-LAN is on. */
  canWake: boolean;
  lastSeen: number | null;
  scanning: boolean;
  version: string | null;
}

export interface GameTile {
  id: string;
  name: string;
  store: GameStore;
  /** hero (backdrop), cover (portrait box art), logo, colours. */
  art: AppArt;
  running: boolean;
  lastPlayed: number | null;
  /** Something to start was found (an exe or a store link). */
  playable: boolean;
  /** A sentence or two about the game (Steam's store text, Wikipedia, or the owner's). */
  description: string | null;
  /** How it starts: "Starts through Steam", "Starts Cyberpunk2077.exe". */
  launchLabel: string;
}

export interface GamingLaunch {
  gameId: string;
  name: string;
  stage: 'waking' | 'starting' | 'switching' | 'started' | 'failed';
  message: string;
  at: number;
}

export interface GamingState {
  host: GamingHostState;
  /** Visible games, most recently played first. */
  games: GameTile[];
  /** Ids of games running on the laptop. */
  running: string[];
  launch: GamingLaunch | null;
}

export function emptyGaming(): GamingState {
  return {
    host: { status: 'unpaired', name: null, local: false, canWake: false, lastSeen: null, scanning: false, version: null },
    games: [],
    running: [],
    launch: null,
  };
}

export const STORE_NAMES: Record<GameStore, string> = { steam: 'Steam', gog: 'GOG', epic: 'Epic Games', battlenet: 'Battle.net', manual: 'Added by hand' };

/** Folder of a Windows path ("C:\\Games\\x\\game.exe" → "C:\\Games\\x"); works in browsers too. */
export function winDirname(p: string): string {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
  return i > 0 ? p.slice(0, i) : p;
}

export function winBasename(p: string): string {
  return p.slice(Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/')) + 1);
}

/** What actually starts for a game: the scan's choice, or the owner's edit. Null when there is nothing to start. */
export function resolveLaunch(game: ScannedGame, edit?: GameEdit): LaunchSpec | null {
  const l = edit?.launch;
  const mode = l && l.mode !== 'default' ? l.mode : game.defaultMode;
  if (mode === 'store' && game.storeLaunch) return { mode: 'exe', exe: game.storeLaunch.exe, args: game.storeLaunch.args, cwd: winDirname(game.storeLaunch.exe) };
  const uri = (l?.mode === 'uri' && l.uri?.trim()) || game.uri;
  if (mode === 'uri' && uri) return { mode: 'uri', uri };
  const exe = (l?.mode === 'exe' && l.exe?.trim()) || game.exe;
  if (!exe) return uri ? { mode: 'uri', uri } : null;
  const own = l?.mode === 'exe';
  // The scan's arguments and folder belong to the scan's exe; another exe starts plain in its own folder.
  const sameExe = exe.toLowerCase() === (game.exe ?? '').toLowerCase();
  const args = own && l.args !== undefined ? l.args : sameExe ? game.args : '';
  const cwd = (own && l.cwd?.trim()) || (sameExe && game.cwd) || winDirname(exe);
  const spec: LaunchSpec = { mode: 'exe', exe, args, cwd };
  // Started outside Steam, Steamworks games still find their app id (and Steam, when it runs).
  if (game.store === 'steam') spec.env = { SteamAppId: game.storeId, SteamGameId: game.storeId };
  return spec;
}

/** Process names that mean a game runs: the exe that starts plus what the scan knows. */
export function processNamesFor(game: ScannedGame, edit?: GameEdit): string[] {
  const spec = resolveLaunch(game, edit);
  const names = new Set(game.processNames.map((n) => n.toLowerCase()));
  // The store app (Battle.net) stays open after the game: it never means "running".
  const viaStore = !!game.storeLaunch && spec?.mode === 'exe' && spec.exe === game.storeLaunch.exe;
  if (spec?.mode === 'exe' && !viaStore) names.add(winBasename(spec.exe).toLowerCase());
  return [...names].filter((n) => n.endsWith('.exe'));
}

/** Store links the companion may open (anything else is refused). */
export const GAME_URI_SCHEMES = ['steam:', 'com.epicgames.launcher:', 'goggalaxy:', 'uplay:', 'origin:', 'origin2:', 'battlenet:', 'eadesktop:', 'heroic:', 'itch:', 'xbox:', 'ms-xbl-'];

export function allowedGameUri(uri: string): boolean {
  const u = uri.trim().toLowerCase();
  return GAME_URI_SCHEMES.some((s) => u.startsWith(s));
}
