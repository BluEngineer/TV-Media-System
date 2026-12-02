// Service container. main.ts fills it in; services only reach for each other
// at runtime (never in constructors), which keeps import cycles harmless.

import type { AppEntry, DecorConfig, Preset, ShellCommand } from '@tvos/shared';
import type { DecorService } from './services/decor';
import type { GamesService } from './services/games';
import type { GamingService } from './services/gaming';
import type { PhoneMirrorService } from './services/phonemirror';
import type { YouTubeFeedService } from './services/youtubefeed';
import type { StateHub } from './hub';
import type { JsonStore } from './config/store';
import type { Config, DevicesFile, GamingFile, MusicVideoCache, NightConfig } from './config/schema';
import type { SecretStore } from './secrets';
import type { Backups } from './config/backups';
import type { Auth } from './auth';
import type { PanelService } from './services/panel';
import type { AudioService } from './services/audio';
import type { AudioMirrorService } from './services/mirror';
import type { NightService } from './services/night';
import type { AppService } from './services/apps';
import type { ForegroundService } from './services/foreground';
import type { ControllerService } from './services/controller';
import type { SleepService } from './services/sleep';
import type { TvService } from './services/tv';
import type { Scheduler } from './services/scheduler';
import type { WeatherService } from './services/weather';
import type { ArtService } from './services/art';
import type { SpotifyService } from './services/spotify';
import type { MusicVideoService } from './services/musicvideo';
import type { StremioService } from './services/stremio';
import type { TwitchService } from './services/twitch';
import type { MediaService } from './services/media';
import type { MpvService } from './services/mpv';
import type { DropService } from './services/drop';
import type { HealthService } from './services/health';
import type { SystemService } from './services/system';
import type { UpdateService } from './services/update/service';

export interface ShellBridge {
  connected: boolean;
  hwnd: number | null;
  pid: number | null;
  send(command: ShellCommand): void;
}

export interface Ctx {
  hub: StateHub;
  config: JsonStore<Config>;
  appsStore: JsonStore<AppEntry[]>;
  presetsStore: JsonStore<Preset[]>;
  nightStore: JsonStore<NightConfig>;
  devices: JsonStore<DevicesFile>;
  musicVideos: JsonStore<MusicVideoCache>;
  decorStore: JsonStore<DecorConfig>;
  gamingStore: JsonStore<GamingFile>;
  secrets: SecretStore;
  backups: Backups;
  auth: Auth;
  shell: ShellBridge;
  panel: PanelService;
  audio: AudioService;
  mirror: AudioMirrorService;
  night: NightService;
  apps: AppService;
  foreground: ForegroundService;
  controller: ControllerService;
  sleep: SleepService;
  tv: TvService;
  scheduler: Scheduler;
  weather: WeatherService;
  art: ArtService;
  spotify: SpotifyService;
  musicVideo: MusicVideoService;
  stremio: StremioService;
  twitch: TwitchService;
  media: MediaService;
  mpv: MpvService;
  drop: DropService;
  health: HealthService;
  system: SystemService;
  decor: DecorService;
  games: GamesService;
  gaming: GamingService;
  youtubeFeed: YouTubeFeedService;
  phoneMirror: PhoneMirrorService;
  update: UpdateService;
}
