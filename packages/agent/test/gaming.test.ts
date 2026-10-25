import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { CompanionCommand, ScannedGame } from '@tvos/shared';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-gaming-'));
process.env.TVOS_DATA_DIR = dir;
process.env.TVOS_LOG_LEVEL = 'error';

const { JsonStore } = await import('../src/config/store');
const { StateHub } = await import('../src/hub');
const { defaultConfig, defaultGaming } = await import('../src/config/schema');
const { GamingService, CLOSE_UNPAIRED, artIdFor, cleanGame } = await import('../src/services/gaming');
const { directedBroadcast, magicPacket } = await import('../src/services/wol');

const CYBERPUNK: ScannedGame = {
  id: 'gog:1423049311',
  store: 'gog',
  storeId: '1423049311',
  name: 'Cyberpunk 2077',
  installDir: 'C:\\Program Files\\GOG Galaxy\\Games\\Cyberpunk 2077',
  exe: 'C:\\Program Files\\GOG Galaxy\\Games\\Cyberpunk 2077\\bin\\x64\\Cyberpunk2077.exe',
  args: '',
  cwd: 'C:\\Program Files\\GOG Galaxy\\Games\\Cyberpunk 2077\\bin\\x64',
  candidates: [],
  uri: null,
  defaultMode: 'exe',
  processNames: ['cyberpunk2077.exe'],
};

const noArt = { hero: null, hero4k: null, heroBlur: null, logo: null, grid: null, cover: null, colors: [] };
const picked: { appId: string; kind: string; url: string }[] = [];

function setup() {
  const hub = new StateHub();
  const config = new JsonStore(path.join(dir, `config-${Math.random()}.json`), defaultConfig);
  const gamingStore = new JsonStore(path.join(dir, `gaming-${Math.random()}.json`), defaultGaming);
  const calls = { input: [] as string[], focusLauncher: 0, power: 0 };
  hub.update((s) => {
    s.panel.power = 'on';
    s.panel.input = 'media';
  });
  const ctx = {
    hub,
    config,
    gamingStore,
    art: {
      artFor: () => noArt,
      hasKey: () => true,
      clear: () => undefined,
      fetchGameArt: async () => [],
      gameMatches: async (o: { sgdbId?: number }) => [...(o.sgdbId ? [{ id: o.sgdbId, name: 'Pinned' }] : []), { id: 1, name: 'Cyberpunk 2077' }, { id: 2, name: 'Cyberpunk 2077: Phantom Liberty' }],
      assets: async (gameId: number, kind: string) => [{ id: gameId * 10, url: `https://cdn2.steamgriddb.com/${kind}/${gameId}.png`, thumb: 't', width: 600, height: 900 }],
      artSources: () => ({ cover: 'https://cdn2.steamgriddb.com/cover/1.png' }),
      pick: async (appId: string, kind: string, url: string) => void picked.push({ appId, kind, url }),
    },
    decor: { stopDecor: async () => undefined },
    panel: {
      online: true,
      setInput: async (source: 'media' | 'game') => {
        calls.input.push(source);
        hub.update((s) => {
          s.panel.input = source;
        });
      },
    },
    tv: { power: async () => void calls.power++, focusLauncher: () => (calls.focusLauncher++, true) },
    shell: { hwnd: null },
    foreground: { current: null },
  };
  const svc = new GamingService(ctx as never, async ({ name }) => ({ text: `About ${name}.`, source: 'steam' }));
  (ctx as Record<string, unknown>).gaming = svc;
  return { hub, config, gamingStore, svc, calls };
}

async function listen(svc: InstanceType<typeof GamingService>): Promise<{ server: http.Server; port: number }> {
  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => svc.handleUpgrade(req, socket, head));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { server, port: (server.address() as AddressInfo).port };
}

/** A fake companion: a raw WebSocket speaking the protocol. */
async function companion(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/companion?token=${encodeURIComponent(token)}`);
  const got: CompanionCommand[] = [];
  const waiters: [(c: CompanionCommand) => boolean, (c: CompanionCommand) => void][] = [];
  ws.onmessage = (ev) => {
    const c = JSON.parse(String(ev.data)) as CompanionCommand;
    const w = waiters.find((x) => x[0](c));
    if (!w) return void got.push(c);
    waiters.splice(waiters.indexOf(w), 1);
    w[1](c);
  };
  const closed = new Promise<number>((r) => (ws.onclose = (ev) => r(ev.code)));
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error('connect failed'));
  });
  return {
    ws,
    closed,
    send: (m: unknown) => ws.send(JSON.stringify(m)),
    next<T extends CompanionCommand['t']>(t: T): Promise<Extract<CompanionCommand, { t: T }>> {
      const hit = got.find((c) => c.t === t);
      if (hit) {
        got.splice(got.indexOf(hit), 1);
        return Promise.resolve(hit as Extract<CompanionCommand, { t: T }>);
      }
      return new Promise((resolve) => waiters.push([(c) => c.t === t, resolve as (c: CompanionCommand) => void]));
    },
  };
}

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

test('magic packet and broadcast addresses', () => {
  const p = magicPacket('AA-BB-CC-DD-EE-FF');
  assert.equal(p.length, 102);
  assert.ok(p.subarray(0, 6).every((b) => b === 0xff));
  assert.equal(p.subarray(96).toString('hex'), 'aabbccddeeff');
  assert.equal(directedBroadcast('192.168.2.72', '255.255.255.0'), '192.168.2.255');
  assert.equal(directedBroadcast('10.0.0.1', '255.255.255.252'), '10.0.0.3');
  assert.throws(() => magicPacket('nope'));
});

test('library records from the companion are checked', () => {
  assert.equal(cleanGame({ ...CYBERPUNK, id: 'manual:x' }), null, 'only the companion’s own stores');
  assert.equal(cleanGame({ ...CYBERPUNK, exe: 'C:\\evil.bat' })?.exe, null);
  assert.equal(cleanGame({ ...CYBERPUNK, uri: 'http://example.com' })?.uri, null);
  assert.equal(artIdFor('steam:1091500'), 'game-steam_1091500');
});

test('gaming: pairing, library, Play starts the game and switches to HDMI 2, back on exit', async () => {
  const { hub, config, svc, calls } = setup();
  config.update((c) => {
    c.gaming.input = 'game';
  });
  const { server, port } = await listen(svc);
  try {
    svc.start();
    assert.equal(hub.s.gaming.host.status, 'unpaired');

    const code = svc.createCode();
    assert.equal(svc.redeem('000000' === code.code ? '111111' : '000000', 'x', 'y'), null, 'wrong code');
    const paired = svc.redeem(code.code, 'Gaming laptop', 'LAPTOP-1');
    assert.ok(paired);
    assert.equal(svc.redeem(code.code, 'again', 'y'), null, 'codes are single use');
    await tick();
    assert.equal(hub.s.gaming.host.status, 'offline');

    const bad = await companion(port, 'not the token');
    assert.equal(await bad.closed, CLOSE_UNPAIRED);

    const c = await companion(port, paired!.token);
    c.send({ t: 'hello', name: 'Gaming laptop', hostname: 'LAPTOP-1', version: '0.1.0', nics: [{ name: 'Ethernet', mac: 'aa:bb:cc:dd:ee:ff', address: '192.168.2.40', primary: true }] });
    c.send({ t: 'games', games: [CYBERPUNK, { id: 'evil', name: 'x' }], scannedAt: 1, errors: [] });
    await c.next('watch'); // sent on connect, before the library
    const watch = await c.next('watch');
    await tick(60);
    assert.equal(hub.s.gaming.host.status, 'online');
    // Over loopback it is this PC: nothing to wake.
    assert.equal(hub.s.gaming.host.local, true);
    assert.equal(hub.s.gaming.host.canWake, false);
    assert.deepEqual(hub.s.gaming.games.map((g) => g.id), ['gog:1423049311']);
    assert.deepEqual(watch.games.find((g) => g.id === CYBERPUNK.id)?.names, ['cyberpunk2077.exe']);
    assert.equal(hub.s.gaming.games[0].launchLabel, 'Starts Cyberpunk2077.exe directly');
    await tick(600);
    assert.equal(hub.s.gaming.games[0].description, 'About Cyberpunk 2077.', 'looked up once the library arrives');

    // Play: the companion gets the game's own exe, then the panel goes to HDMI 2.
    (svc as unknown as { local: boolean }).local = false; // a laptop elsewhere on the LAN
    svc.publish();
    await tick();
    assert.equal(hub.s.gaming.host.canWake, true, 'its MAC came with hello');
    const playing = svc.play(CYBERPUNK.id);
    const launch = await c.next('launch');
    assert.deepEqual(launch.spec, { mode: 'exe', exe: CYBERPUNK.exe, args: '', cwd: CYBERPUNK.cwd });
    assert.deepEqual(launch.focus, ['cyberpunk2077.exe']);
    assert.equal(hub.s.gaming.launch?.stage, 'starting');
    c.send({ t: 'reply', id: launch.id, ok: true, data: { pid: 4242, via: 'exe' } });
    assert.deepEqual(await playing, { pid: 4242 });
    assert.deepEqual(calls.input, ['game']);
    await tick();
    assert.equal(hub.s.gaming.launch?.stage, 'started');
    assert.ok(hub.s.gaming.games[0].lastPlayed);

    // Running, then closed after a while: back to the media PC.
    c.send({ t: 'running', games: [{ id: CYBERPUNK.id, pid: 4243, exe: 'cyberpunk2077.exe' }] });
    await tick(60);
    assert.deepEqual(hub.s.gaming.running, [CYBERPUNK.id]);
    assert.equal(hub.s.gaming.games[0].running, true);
    (svc as unknown as { runningSince: Map<string, number> }).runningSince.set(CYBERPUNK.id, Date.now() - 60_000);
    c.send({ t: 'running', games: [] });
    await tick(60);
    assert.deepEqual(calls.input, ['game', 'media']);

    // Owner edits: a store link instead, hidden from the TV.
    svc.setEdit(CYBERPUNK.id, { launch: { mode: 'uri', uri: 'goggalaxy://openGameView/1423049311' } });
    assert.throws(() => svc.setEdit(CYBERPUNK.id, { launch: { mode: 'uri', uri: 'http://example.com' } }));
    const again = svc.play(CYBERPUNK.id);
    const l2 = await c.next('launch');
    assert.deepEqual(l2.spec, { mode: 'uri', uri: 'goggalaxy://openGameView/1423049311' });
    c.send({ t: 'reply', id: l2.id, ok: false, error: 'Not found on the laptop' });
    await assert.rejects(again, /Not found on the laptop/);
    assert.equal(hub.s.gaming.launch?.stage, 'failed');
    svc.setEdit(CYBERPUNK.id, { hidden: true });
    await tick();
    assert.equal(hub.s.gaming.games.length, 0);

    // A game added by hand.
    const manual = svc.addManual({ name: 'Old Game', exe: 'D:\\Games\\Old\\old.exe', args: '-w' });
    assert.equal(manual.cwd, 'D:\\Games\\Old');
    assert.throws(() => svc.addManual({ name: 'x', exe: 'notepad' }));

    // Offline without Wake-on-LAN: Play says so.
    config.update((cfg) => {
      cfg.gaming.wakeOnLan = false;
    });
    c.ws.close();
    await c.closed;
    await tick(60);
    assert.equal(hub.s.gaming.host.status, 'offline');
    await assert.rejects(svc.play(manual.id), /offline/);
  } finally {
    svc.stop();
    server.close();
  }
});

test('art chooser: matches and images, the picked match is remembered (and survives other edits)', async () => {
  const { gamingStore, svc } = setup();
  gamingStore.update((f) => {
    f.scanned = [CYBERPUNK];
  });
  const first = await svc.artOptions(CYBERPUNK.id, 'cover');
  assert.equal(first.sgdbId, 1);
  assert.equal(first.matches.length, 2);
  assert.equal(first.current, 'https://cdn2.steamgriddb.com/cover/1.png', 'the image in use is marked');
  assert.equal(first.options[0].url, 'https://cdn2.steamgriddb.com/cover/1.png');

  const other = await svc.artOptions(CYBERPUNK.id, 'cover', 2);
  await svc.pickArt(CYBERPUNK.id, 'cover', other.options[0].url, 2);
  assert.deepEqual(picked.at(-1), { appId: 'game-gog_1423049311', kind: 'cover', url: 'https://cdn2.steamgriddb.com/cover/2.png' });
  assert.equal(gamingStore.get().edits[CYBERPUNK.id].artGameId, 2);
  assert.equal((await svc.artOptions(CYBERPUNK.id, 'hero')).sgdbId, 2, 'later lookups use the picked match');

  svc.setEdit(CYBERPUNK.id, { name: 'CP2077' });
  assert.equal(gamingStore.get().edits[CYBERPUNK.id].artGameId, 2, 'a rename keeps it');
  svc.setEdit(CYBERPUNK.id, { name: 'CP2077', artQuery: 'cyberpunk' });
  assert.equal(gamingStore.get().edits[CYBERPUNK.id].artGameId, undefined, 'new search words start over');
  await assert.rejects(svc.pickArt(CYBERPUNK.id, 'cover', 'https://example.com/x.png'), /SteamGridDB/);
  svc.stop();
});

test('main display layout: the TV at (0,0), every other screen keeps its place relative to it', async () => {
  const { primaryLayout } = await import('../src/win/displays');
  const screens = [
    { device: '\\\\.\\DISPLAY1', primary: false, x: 2560, y: 0, width: 3840, height: 2160 },
    { device: '\\\\.\\DISPLAY2', primary: true, x: 0, y: 0, width: 2560, height: 1600 },
    { device: '\\\\.\\DISPLAY5', primary: false, x: -1920, y: 506, width: 1920, height: 1080 },
  ];
  assert.deepEqual(primaryLayout(screens, '\\\\.\\display5'), [
    { device: '\\\\.\\DISPLAY1', x: 4480, y: -506, primary: false },
    { device: '\\\\.\\DISPLAY2', x: 1920, y: -506, primary: false },
    { device: '\\\\.\\DISPLAY5', x: 0, y: 0, primary: true },
  ]);
  assert.equal(primaryLayout(screens, '\\\\.\\DISPLAY9'), null);
});
