import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TVOS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-features-'));
process.env.TVOS_LOG_LEVEL = 'error';

const { allFeatures } = await import('@tvos/shared');
const { StateHub } = await import('../src/hub');
const { JsonStore } = await import('../src/config/store');
const { defaultConfig } = await import('../src/config/schema');
const { visibleEntries } = await import('../src/services/apps');
const { TwitchService } = await import('../src/services/twitch');
const { YouTubeFeedService } = await import('../src/services/youtubefeed');
type Ctx = import('../src/ctx').Ctx;

function ctxWith(change: (c: ReturnType<typeof defaultConfig>) => void) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-f-')), 'config.json');
  const config = new JsonStore(file, defaultConfig);
  config.update(change);
  return { hub: new StateHub(), config } as unknown as Ctx;
}

test('the config has every feature, all on', () => {
  assert.deepEqual(defaultConfig().features, allFeatures());
});

test('tiles of a switched-off feature are not shown; hidden tiles stay hidden', () => {
  const entries = [
    { id: 'stremio', name: 'Stremio', type: 'exe' },
    { id: 'twitch', name: 'Twitch', type: 'internal' },
    { id: 'studio', name: 'Decor Studio', type: 'internal' },
    { id: 'browser', name: 'Browser', type: 'internal' },
    { id: 'youtube', name: 'YouTube', type: 'internal', hidden: true },
  ] as never;
  const ids = visibleEntries(entries, { ...allFeatures(), twitch: false, decor: false }).map((a) => a.id);
  assert.deepEqual(ids, ['stremio', 'browser']);
});

test('Twitch switched off: no checking for live channels, the row stays empty', async () => {
  const ctx = ctxWith((c) => {
    c.features.twitch = false;
    c.integrations.twitch.mock = true; // would otherwise fill the row with sample channels (and need art)
  });
  ctx.hub.update((s) => {
    s.integrations.twitch = 'mock';
  });
  await new TwitchService(ctx).refresh();
  assert.deepEqual(ctx.hub.s.integrations.twitchLive, []);
});

test('YouTube switched off: no reading the recommendations, the row says off', async () => {
  const ctx = ctxWith((c) => {
    c.features.youtube = false;
    c.integrations.youtube.recommendFrom = 'firefox'; // would otherwise go on to run yt-dlp
  });
  await new YouTubeFeedService(ctx).refresh();
  assert.equal(ctx.hub.s.feeds.youtube.status, 'off');
});

/** An art service that records every picture it is asked to make. */
function withArt(ctx: Ctx): string[] {
  const calls: string[] = [];
  (ctx as unknown as { art: unknown }).art = { synthImage: async (kind: string) => (calls.push(kind), '/art/x.jpg'), artFor: () => null };
  return calls;
}

test('Spotify switched off: no Spotify rows are fetched', async () => {
  const { SpotifyService } = await import('../src/services/spotify');
  const ctx = ctxWith((c) => void (c.features.spotify = false));
  ctx.hub.update((s) => void (s.integrations.spotify = 'mock'));
  const art = withArt(ctx);
  await new SpotifyService(ctx).refreshPicks();
  assert.deepEqual(ctx.hub.s.feeds.spotify.rows, []);
  assert.deepEqual(art, []);
});

test('Stremio switched off: no Continue watching or library is fetched', async () => {
  const { StremioService } = await import('../src/services/stremio');
  const ctx = ctxWith((c) => {
    c.features.stremio = false;
    c.integrations.stremio.mock = true;
  });
  const art = withArt(ctx);
  await new StremioService(ctx).refresh();
  assert.deepEqual(ctx.hub.s.continueWatching, []);
  assert.deepEqual(art, []);
});

test('Decor switched off: it never starts by itself when the TV is idle', async () => {
  const { idleStartAllowed } = await import('../src/services/decor');
  const idle = { enabled: true, minutes: 15 };
  assert.equal(idleStartAllowed(allFeatures(), idle), true);
  assert.equal(idleStartAllowed({ ...allFeatures(), decor: false }, idle), false);
  assert.equal(idleStartAllowed(allFeatures(), { enabled: false, minutes: 15 }), false);
});
