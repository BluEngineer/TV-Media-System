import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TVOS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-update-svc-'));
process.env.TVOS_LOG_LEVEL = 'error';

const { dirs } = await import('../src/paths');
const { StateHub } = await import('../src/hub');
const { JsonStore } = await import('../src/config/store');
const { defaultConfig } = await import('../src/config/schema');
const { UpdateService } = await import('../src/services/update/service');
const { LATER_MS } = await import('../src/services/update/logic');

type Ctx = import('../src/ctx').Ctx;

const packaged = (version: number) => ({ version, label: String(version), commit: 'c'.repeat(40), date: '2026-12-02T00:00:00Z', packaged: true });

/** A fresh data dir and just enough of the agent for the update service. */
function setup() {
  fs.rmSync(dirs.update, { recursive: true, force: true });
  fs.rmSync(path.join(dirs.data, 'updates.json'), { force: true });
  fs.mkdirSync(dirs.update, { recursive: true });
  const hub = new StateHub();
  const config = new JsonStore(path.join(dirs.data, 'config.json'), defaultConfig);
  const raised: string[] = [];
  const ctx = {
    hub,
    config,
    scheduler: { busyReason: () => null },
    backups: { create: () => ({ id: 'b1', at: 0, label: 'pre-update', files: [] }) },
    health: { raise: (key: string) => raised.push(key), resolve: () => undefined },
  } as unknown as Ctx;
  return { ctx, hub, raised };
}

const commits = [{ sha: 'a1', subject: 'Faster box art', body: '', date: '2026-12-02T00:00:00Z' }];

function markReady(hub: InstanceType<typeof StateHub>, version: number): void {
  hub.update((s) => {
    s.update.phase = 'ready';
    s.update.available = { version, date: '2026-12-02T00:00:00Z', commits, sizeBytes: 1 };
  });
}

test('a development copy: updates are off', async () => {
  const { ctx, hub } = setup();
  const svc = new UpdateService(ctx, { version: { version: null, label: 'dev', commit: null, date: null, packaged: false }, installRoot: null });
  svc.start();
  assert.equal(hub.s.update.phase, 'off');
  await svc.check(true);
  assert.equal(hub.s.update.lastError, 'Updates are off in development mode');
  svc.stop();
});

test('"Later": no popup for 20 hours', () => {
  const { ctx, hub } = setup();
  const svc = new UpdateService(ctx, { version: packaged(24), installRoot: 'C:\\TVOS' });
  svc.start();
  markReady(hub, 25);
  const before = Date.now();
  svc.later();
  const stored = JSON.parse(fs.readFileSync(path.join(dirs.data, 'updates.json'), 'utf8')) as { snoozedUntil: number };
  assert.ok(stored.snoozedUntil >= before + LATER_MS && stored.snoozedUntil <= Date.now() + LATER_MS);
  assert.equal(hub.s.update.prompt, false);
  svc.stop();
});

test('after a good update: "Updated to version N" once, with what was offered', () => {
  const { ctx, hub } = setup();
  fs.writeFileSync(path.join(dirs.update, 'history.jsonl'), JSON.stringify({ from: 23, to: 24, ok: true, at: 5 }) + '\n');
  fs.writeFileSync(path.join(dirs.data, 'updates.json'), JSON.stringify({ offer: { version: 24, commits } }));
  const svc = new UpdateService(ctx, { version: packaged(24), installRoot: 'C:\\TVOS' });
  svc.start();
  assert.deepEqual(hub.s.update.justUpdated, { from: 23, to: 24, commits });
  svc.seen();
  assert.equal(hub.s.update.justUpdated, null);
  svc.stop();
  const again = new UpdateService(ctx, { version: packaged(24), installRoot: 'C:\\TVOS' });
  again.start();
  assert.equal(hub.s.update.justUpdated, null, 'not shown a second time');
  again.stop();
});

test('after a failed update: shown once, and that version is not offered again', () => {
  const { ctx, hub } = setup();
  fs.writeFileSync(path.join(dirs.update, 'history.jsonl'), JSON.stringify({ from: 24, to: 25, ok: false, at: 7, error: 'did not start' }) + '\n');
  const svc = new UpdateService(ctx, { version: packaged(24), installRoot: 'C:\\TVOS' });
  svc.start();
  assert.equal(hub.s.update.failed?.to, 25);
  svc.seen();
  assert.equal(hub.s.update.failed, null);
  svc.stop();
});

test('install: settings backed up, pending.json written, the applier started', async () => {
  const { ctx, hub } = setup();
  const started: string[][] = [];
  const svc = new UpdateService(ctx, { version: packaged(24), installRoot: 'C:\\TVOS', applierDelayMs: 0, spawnApplier: (args) => started.push(args) });
  svc.start();
  markReady(hub, 25);
  await svc.install('user');
  assert.equal(hub.s.update.phase, 'installing');
  const pending = JSON.parse(fs.readFileSync(path.join(dirs.update, 'pending.json'), 'utf8'));
  assert.deepEqual({ ...pending, startedAt: 0 }, { root: 'C:\\TVOS', from: 24, to: 25, startedAt: 0, backupId: 'b1', commits });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(started.length, 1);
  assert.deepEqual(started[0].slice(-4), ['--root', 'C:\\TVOS', '--data', dirs.data]);
  svc.stop();
});

test('install without a ready update is refused', async () => {
  const { ctx } = setup();
  const svc = new UpdateService(ctx, { version: packaged(24), installRoot: 'C:\\TVOS', spawnApplier: () => assert.fail('must not start') });
  svc.start();
  await assert.rejects(svc.install('user'), /No update is ready/);
  svc.stop();
});

test('a program the installer could not install shows up under Health', () => {
  const { ctx, raised } = setup();
  fs.writeFileSync(path.join(dirs.update, 'deps-status.json'), JSON.stringify({ mpv: 'ok', spotify: 'failed: refused' }));
  const svc = new UpdateService(ctx, { version: packaged(24), installRoot: 'C:\\TVOS' });
  svc.start();
  assert.deepEqual(raised, ['dep-spotify']);
  svc.stop();
});

test('the applier never started: after 10 minutes the TV leaves "Updating…" and offers it again', async () => {
  const { ctx, hub } = setup();
  const svc = new UpdateService(ctx, { version: packaged(24), installRoot: 'C:\\TVOS', applierDelayMs: 0, spawnApplier: () => undefined });
  svc.start();
  markReady(hub, 25);
  await svc.install('user');
  const file = path.join(dirs.update, 'pending.json');
  const p = JSON.parse(fs.readFileSync(file, 'utf8'));
  svc.tick();
  assert.equal(hub.s.update.phase, 'installing', 'still waiting within the first minutes');
  fs.writeFileSync(file, JSON.stringify({ ...p, startedAt: Date.now() - 11 * 60_000 }));
  svc.tick();
  assert.equal(hub.s.update.phase, 'ready');
  assert.match(hub.s.update.lastError ?? '', /did not start/);
  assert.ok(!fs.existsSync(file), 'pending.json removed, so the watchdog leaves it alone');
  svc.stop();
});
