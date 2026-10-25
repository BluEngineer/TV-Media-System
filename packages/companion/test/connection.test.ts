import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import type { CompanionMessage, LaunchSpec, ScannedGame } from '@tvos/shared';
import { CLOSE_UNPAIRED, Companion } from '../src/connection';

const GAME: ScannedGame = {
  id: 'gog:1423049311',
  store: 'gog',
  storeId: '1423049311',
  name: 'Cyberpunk 2077',
  installDir: 'C:\\Games\\Cyberpunk 2077',
  exe: 'C:\\Games\\Cyberpunk 2077\\bin\\x64\\Cyberpunk2077.exe',
  args: '',
  cwd: 'C:\\Games\\Cyberpunk 2077\\bin\\x64',
  candidates: [],
  uri: null,
  defaultMode: 'exe',
  processNames: ['cyberpunk2077.exe'],
};

const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** Collects what the companion sends, so a test can wait for a message type. */
function inbox(ws: WebSocket) {
  const got: CompanionMessage[] = [];
  const waiters: [(m: CompanionMessage) => boolean, (m: CompanionMessage) => void][] = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString()) as CompanionMessage;
    const w = waiters.find((x) => x[0](m));
    if (!w) return void got.push(m);
    waiters.splice(waiters.indexOf(w), 1);
    w[1](m);
  });
  return {
    next<T extends CompanionMessage['t']>(t: T, where: (m: Extract<CompanionMessage, { t: T }>) => boolean = () => true): Promise<Extract<CompanionMessage, { t: T }>> {
      const hit = got.find((m) => m.t === t && where(m as Extract<CompanionMessage, { t: T }>));
      if (hit) {
        got.splice(got.indexOf(hit), 1);
        return Promise.resolve(hit as Extract<CompanionMessage, { t: T }>);
      }
      return new Promise((resolve) => waiters.push([(m) => m.t === t && where(m as Extract<CompanionMessage, { t: T }>), resolve as (m: CompanionMessage) => void]));
    },
  };
}

test('companion: hello, library, running games, launch and quit over the link', async () => {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => wss.once('listening', r));
  const port = (wss.address() as AddressInfo).port;
  const launched: LaunchSpec[] = [];
  const quit: number[] = [];
  let procs = [{ name: 'explorer.exe', pid: 1 }];
  const companion = new Companion({
    tv: `http://127.0.0.1:${port}`,
    token: 'secret token',
    name: 'Gaming laptop',
    runningMs: 50,
    deps: {
      scan: async () => ({ games: [GAME], errors: [], scannedAt: 1 }),
      launch: async (spec) => {
        launched.push(spec);
        return { pid: 4242, via: 'exe' };
      },
      focus: () => undefined,
      quit: async (pid) => void quit.push(pid),
      processes: async () => procs,
      browse: () => [],
      nics: async () => [{ name: 'Ethernet', mac: 'aa:bb:cc:dd:ee:ff', address: '192.168.2.40', primary: true }],
      log: quiet,
    },
  });
  const conn = new Promise<{ ws: WebSocket; url: string }>((resolve) => wss.once('connection', (ws, req) => resolve({ ws, url: req.url ?? '' })));
  companion.start();
  try {
    const { ws, url } = await conn;
    assert.equal(url, '/ws/companion?token=secret%20token');
    const box = inbox(ws);
    const hello = await box.next('hello');
    assert.equal(hello.name, 'Gaming laptop');
    assert.equal(hello.nics[0].mac, 'aa:bb:cc:dd:ee:ff');
    const games = await box.next('games');
    assert.deepEqual(games.games.map((g) => g.id), ['gog:1423049311']);

    ws.send(JSON.stringify({ t: 'watch', games: [{ id: GAME.id, names: ['cyberpunk2077.exe'] }] }));
    await box.next('running', (m) => m.games.length === 0);
    const spec: LaunchSpec = { mode: 'exe', exe: GAME.exe!, args: '', cwd: GAME.cwd! };
    ws.send(JSON.stringify({ t: 'launch', id: 7, gameId: GAME.id, name: GAME.name, spec, focus: ['cyberpunk2077.exe'], display: 'leave' }));
    const reply = await box.next('reply', (m) => m.id === 7);
    assert.deepEqual(reply, { t: 'reply', id: 7, ok: true, data: { pid: 4242, via: 'exe' } });
    assert.deepEqual(launched, [spec]);

    procs = [...procs, { name: 'cyberpunk2077.exe', pid: 4243 }];
    const running = await box.next('running', (m) => m.games.length === 1);
    assert.deepEqual(running.games, [{ id: GAME.id, pid: 4243, exe: 'cyberpunk2077.exe' }]);

    ws.send(JSON.stringify({ t: 'quit', id: 8, gameId: GAME.id }));
    assert.equal((await box.next('reply', (m) => m.id === 8)).ok, true);
    assert.deepEqual(quit, [4243], 'quits the process that runs, not the launcher pid');

    ws.send(JSON.stringify({ t: 'quit', id: 9, gameId: 'steam:1' }));
    const no = await box.next('reply', (m) => m.id === 9);
    assert.equal(no.ok, false);

    // Told it is unknown: it stops trying for a while instead of hammering the TV.
    const again = new Promise<boolean>((resolve) => {
      const t = setTimeout(() => resolve(false), 1500);
      wss.once('connection', () => {
        clearTimeout(t);
        resolve(true);
      });
    });
    ws.close(CLOSE_UNPAIRED, 'Not paired');
    assert.equal(await again, false);
  } finally {
    companion.stop();
    wss.close();
  }
});
