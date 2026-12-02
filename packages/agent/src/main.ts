// TV OS agent entry point. Runs in the interactive user session (not as a
// service) so it can inject input and move window focus (§4).

import path from 'node:path';
import { DEFAULT_APPS, DEFAULT_PRESETS, defaultDecor, type AppEntry, type DecorConfig, type Preset } from '@tvos/shared';
import { DecorService } from './services/decor';
import { GamesService } from './services/games';
import { GamingService } from './services/gaming';
import { PhoneMirrorService } from './services/phonemirror';
import { YouTubeFeedService } from './services/youtubefeed';
import { DEV, REPO_ROOT, dirs, ensureDirs } from './paths';
import { VERSION_INFO } from './version';
import { runSelfTest } from './selftest';
import { createLog, errMsg } from './log';
import { JsonStore } from './config/store';
import { Backups } from './config/backups';
import { defaultConfig, defaultGaming, defaultNight, type Config, type DevicesFile, type GamingFile, type MusicVideoCache, type NightConfig } from './config/schema';
import { StateHub } from './hub';
import { SecretStore } from './secrets';
import { Auth } from './auth';
import { helper } from './win/helper';
import { resetGamma } from './win/gamma';
import type { Ctx } from './ctx';
import { WsHub } from './server/ws';
import { createServer } from './server/http';
import { PanelService } from './services/panel';
import { AudioService } from './services/audio';
import { AudioMirrorService } from './services/mirror';
import { NightService } from './services/night';
import { AppService } from './services/apps';
import { ForegroundService } from './services/foreground';
import { ControllerService } from './services/controller';
import { SleepService } from './services/sleep';
import { TvService } from './services/tv';
import { Scheduler } from './services/scheduler';
import { WeatherService } from './services/weather';
import { ArtService } from './services/art';
import { SpotifyService } from './services/spotify';
import { MusicVideoService } from './services/musicvideo';
import { StremioService } from './services/stremio';
import { TwitchService } from './services/twitch';
import { MediaService } from './services/media';
import { MpvService } from './services/mpv';
import { DropService } from './services/drop';
import { HealthService } from './services/health';
import { SystemService } from './services/system';
import { UpdateService } from './services/update/service';

const log = createLog('main');
const VERSION = VERSION_INFO.label;

async function main(): Promise<void> {
  ensureDirs();
  log.info('TV OS agent starting', { version: VERSION, dev: DEV, data: dirs.data, pid: process.pid });

  const file = (name: string) => path.join(dirs.data, name);
  const config = new JsonStore<Config>(file('config.json'), defaultConfig);
  const appsStore = new JsonStore<AppEntry[]>(file('apps.json'), () => DEFAULT_APPS.map((a, i) => ({ ...a, order: i })), { mergeDefaults: false });
  const presetsStore = new JsonStore<Preset[]>(file('presets.json'), () => DEFAULT_PRESETS, { mergeDefaults: false });
  const nightStore = new JsonStore<NightConfig>(file('nightlight.json'), defaultNight);
  const devices = new JsonStore<DevicesFile>(file('devices.json'), () => ({ devices: [] }));
  const musicVideos = new JsonStore<MusicVideoCache>(file('music-videos.json'), () => ({}), { mergeDefaults: false });
  const decorStore = new JsonStore<DecorConfig>(file('decor.json'), defaultDecor);
  const gamingStore = new JsonStore<GamingFile>(file('gaming.json'), defaultGaming);
  const backups = new Backups([config, appsStore, presetsStore, nightStore, devices, musicVideos, decorStore, gamingStore] as JsonStore<unknown>[]);

  if (helper.start()) {
    const ok = await helper.waitReady(6000);
    log.info(ok ? 'Native helper ready' : 'Native helper did not start in time');
  }
  const secrets = new SecretStore();
  await secrets.load();

  const hub = new StateHub();
  const cfg = config.get();
  hub.update((s) => {
    s.system.version = VERSION;
    s.system.dev = DEV;
    s.system.name = cfg.name;
    s.system.pcWhenTvOff = cfg.power.pcWhenTvOff;
    s.system.measuredWakeSec = cfg.power.measuredWakeSec;
    s.ui.accent = cfg.accent;
    s.ui.nowPlayingAutoOpen = cfg.ui.nowPlayingAutoOpen;
    s.ui.musicVideoDefault = cfg.ui.musicVideoDefault;
    s.ui.musicVideoDim = cfg.ui.musicVideoDim;
    s.ui.musicVideoArt = cfg.ui.musicVideoArt;
    s.ui.musicVideoFull = cfg.ui.musicVideoFull;
    s.ui.controllerHints = cfg.ui.controllerHints;
  });

  const ctx = { hub, config, appsStore, presetsStore, nightStore, devices, musicVideos, decorStore, gamingStore, secrets, backups } as Ctx;
  ctx.auth = new Auth(devices, () => config.get().guests.hours);
  const ws = new WsHub(ctx);
  ctx.shell = ws;
  ctx.health = new HealthService(ctx);
  ctx.system = new SystemService(ctx);
  ctx.art = new ArtService(ctx);
  ctx.apps = new AppService(ctx);
  ctx.foreground = new ForegroundService(ctx);
  ctx.panel = new PanelService(ctx);
  ctx.audio = new AudioService(ctx);
  ctx.mirror = new AudioMirrorService(ctx);
  ctx.night = new NightService(ctx);
  ctx.controller = new ControllerService(ctx);
  ctx.sleep = new SleepService(ctx);
  ctx.tv = new TvService(ctx);
  ctx.scheduler = new Scheduler(ctx);
  ctx.weather = new WeatherService(ctx);
  ctx.spotify = new SpotifyService(ctx);
  ctx.musicVideo = new MusicVideoService(ctx);
  ctx.stremio = new StremioService(ctx);
  ctx.twitch = new TwitchService(ctx);
  ctx.media = new MediaService(ctx);
  ctx.mpv = new MpvService(ctx);
  ctx.drop = new DropService(ctx);
  ctx.decor = new DecorService(ctx);
  ctx.games = new GamesService(ctx);
  ctx.gaming = new GamingService(ctx);
  ctx.youtubeFeed = new YouTubeFeedService(ctx);
  ctx.phoneMirror = new PhoneMirrorService(ctx);
  ctx.update = new UpdateService(ctx);

  // HTTP first, so phones and the shell can connect while services warm up.
  const app = await createServer(ctx, ws);
  const { bind } = cfg.network;
  const port = Number(process.env.TVOS_PORT) || cfg.network.port;
  await app.listen({ port, host: bind });
  log.info(`Listening on http://${bind}:${port}  (TV: /tv/  phone: /  settings: /admin/)`);

  const step = async (name: string, fn: () => unknown) => {
    const t0 = performance.now();
    try {
      await fn();
    } catch (e) {
      log.error(`Service ${name} failed to start`, { error: errMsg(e) });
    }
    const ms = performance.now() - t0;
    if (ms > 300) log.info(`Service ${name} took ${Math.round(ms)} ms to start`);
  };
  await step('system', () => ctx.system.start());
  await step('art', () => ctx.art.start());
  await step('apps', () => ctx.apps.start());
  await step('foreground', () => ctx.foreground.start());
  await step('panel', () => ctx.panel.start());
  await step('audio', () => ctx.audio.start());
  await step('mirror', () => ctx.mirror.start());
  await step('night', () => ctx.night.start());
  await step('controller', () => ctx.controller.start());
  await step('scheduler', () => ctx.scheduler.start());
  await step('weather', () => ctx.weather.start());
  await step('spotify', () => ctx.spotify.start());
  await step('musicvideo', () => ctx.musicVideo.start());
  await step('stremio', () => ctx.stremio.start());
  await step('twitch', () => ctx.twitch.start());
  await step('media', () => ctx.media.start());
  await step('drop', () => ctx.drop.start());
  await step('decor', () => ctx.decor.start());
  await step('games', () => ctx.games.start());
  await step('gaming', () => ctx.gaming.start());
  await step('phone mirror', () => ctx.phoneMirror.start());
  await step('youtube-feed', () => ctx.youtubeFeed.start());
  await step('health', () => ctx.health.start());
  await step('update', () => ctx.update.start());
  backups.ensureDaily();

  // A stalled event loop means laggy remote input; make it visible in the logs.
  let lastTick = performance.now();
  setInterval(() => {
    const now = performance.now();
    const lag = now - lastTick - 1000;
    lastTick = now;
    if (lag > 250) log.warn('Event loop stalled', { ms: Math.round(lag) });
  }, 1000).unref();

  const lan = ctx.system.lanAddress();
  if (lan) log.info(`Phone remote: http://${lan}:${port}/`);
  if (DEV) log.info(`Dev mode: open http://localhost:${port}/tv/?as=shell for the TV UI in a browser`);

  const shutdown = async (signal: string) => {
    log.info('Shutting down', { signal });
    resetGamma();
    for (const s of [ctx.panel, ctx.audio, ctx.night, ctx.foreground, ctx.controller, ctx.scheduler, ctx.weather, ctx.spotify, ctx.stremio, ctx.twitch, ctx.health, ctx.apps, ctx.decor, ctx.games, ctx.gaming, ctx.youtubeFeed, ctx.update]) {
      try {
        s.stop();
      } catch {
        /* ignore */
      }
    }
    helper.stop();
    await app.close().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

process.on('unhandledRejection', (e) => log.error('Unhandled rejection', { error: errMsg(e) }));
process.on('uncaughtException', (e) => {
  log.error('Uncaught exception, exiting so the watchdog restarts us', { error: errMsg(e), stack: e.stack });
  resetGamma();
  process.exit(1);
});

if (process.argv.includes('--self-test')) {
  // No dirs, no ports, no settings: only "can this version start?" (release packager, updater).
  void runSelfTest(REPO_ROOT, { packaged: VERSION_INFO.packaged }).then((problems) => {
    console.log(problems.length ? problems.join('\n') : 'self-test ok');
    process.exit(problems.length ? 1 : 0);
  });
} else {
  void main().catch((e) => {
    log.error('Fatal startup error', { error: errMsg(e) });
    process.exit(1);
  });
}
