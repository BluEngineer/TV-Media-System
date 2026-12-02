import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolated data dir before anything reads paths.ts.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-test-'));
process.env.TVOS_DATA_DIR = dir;
process.env.TVOS_LOG_LEVEL = 'error';

const { JsonStore, withDefaults } = await import('../src/config/store');
const { Auth } = await import('../src/auth');
const { NightService } = await import('../src/services/night');
const { StateHub } = await import('../src/hub');
const { defaultConfig, defaultNight } = await import('../src/config/schema');

test('withDefaults fills missing keys without touching set ones', () => {
  const out = withDefaults({ a: 1, nested: { x: 5 } }, { a: 0, b: 2, nested: { x: 0, y: 3 } });
  assert.deepEqual(out, { a: 1, b: 2, nested: { x: 5, y: 3 } });
});

test('JsonStore writes atomically and reloads', () => {
  const file = path.join(dir, 'store-test.json');
  const s = new JsonStore(file, () => ({ n: 1 }));
  s.update((d) => {
    d.n = 2;
  });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).n, 2);
  const again = new JsonStore(file, () => ({ n: 1 }));
  assert.equal(again.get().n, 2);
});

test('pairing: owner code works once, guest tokens expire, revoke works', () => {
  const devices = new JsonStore(path.join(dir, 'devices.json'), () => ({ devices: [] as never[] }));
  const auth = new Auth(devices as never, () => 6);
  const owner = auth.createCode('owner');
  assert.match(owner.code, /^\d{6}$/);
  const paired = auth.redeem(owner.code, 'Pixel');
  assert.ok(paired);
  assert.equal(auth.redeem(owner.code, 'Again'), null, 'owner codes are single use');
  assert.equal(auth.verify(paired!.token)?.role, 'owner');
  assert.equal(auth.verify('nope'), null);
  assert.equal(auth.verify(auth.getShellToken())?.role, 'shell');

  const guest = auth.createCode('guest');
  const g1 = auth.redeem(guest.code, 'Friend 1');
  const g2 = auth.redeem(guest.code, 'Friend 2');
  assert.ok(g1 && g2, 'guest QR works for several phones');
  assert.equal(auth.verify(g1!.token)?.role, 'guest');
  // Expire the guest.
  devices.update((f: { devices: { id: string; expiresAt: number | null }[] }) => {
    const d = f.devices.find((x) => x.id === g1!.device.id)!;
    d.expiresAt = Date.now() - 1000;
  });
  assert.equal(auth.verify(g1!.token), null);
  assert.ok(auth.revoke(paired!.device.id));
  assert.equal(auth.verify(paired!.token), null);
});

function nightCtx(nightOverrides: Partial<ReturnType<typeof defaultNight>> = {}) {
  const config = new JsonStore(path.join(dir, `cfg-${Math.random()}.json`), defaultConfig);
  const nightStore = new JsonStore(path.join(dir, `night-${Math.random()}.json`), () => ({ ...defaultNight(), ...nightOverrides }));
  const applied: unknown[] = [];
  const ctx = {
    config,
    nightStore,
    hub: new StateHub(),
    panel: { setNight: async (c: unknown) => void applied.push(c) },
  };
  return { ctx, applied, service: new NightService(ctx as never) };
}

test('night window: fixed times across midnight', () => {
  const { service } = nightCtx({ from: '22:00', to: '07:00' });
  const at = (h: number, m = 0) => {
    const d = new Date(2026, 0, 15, h, m);
    return d;
  };
  assert.equal(service.isActive(at(23)), true);
  assert.equal(service.isActive(at(3)), true);
  assert.equal(service.isActive(at(7, 30)), false);
  assert.equal(service.isActive(at(15)), false);
  const w = service.window(at(23));
  assert.equal(w.start.getHours(), 22);
  assert.equal(w.end.getDate(), 16);
});

test('night: sunset start resolves with suncalc', () => {
  const { service } = nightCtx({ from: 'sunset', to: '07:00' });
  const w = service.window(new Date(2026, 5, 21, 12, 0)); // Amsterdam midsummer: sunset ~22:0x local = ~20:0x UTC
  // In UTC, so the test passes on any computer's time zone (GitHub's build machines run in UTC).
  assert.ok(w.start.getUTCHours() >= 19 && w.start.getUTCHours() <= 20, `sunset was ${w.start.toISOString()}`);
});

test('night.set only changes what was sent (warmth must not disable the schedule)', () => {
  const { ctx, service } = nightCtx({ enabled: true, warmth: 40 });
  service.set({ warmth: 70, enabled: undefined });
  assert.equal(ctx.nightStore.get().enabled, true);
  assert.equal(ctx.nightStore.get().warmth, 70);
});

test('night colour mapping', () => {
  const { service } = nightCtx();
  assert.deepEqual(service.colorFor(20, 'tone'), { tone: 'warm1', temp: null, label: 'Warm 1' });
  assert.equal(service.colorFor(80, 'tone').tone, 'warm2');
  const t = service.colorFor(100, 'temperature');
  assert.equal(t.tone, 'off');
  assert.equal(t.temp, 28);
});

test('state hub batches mutations into one merge patch', async () => {
  const hub = new StateHub();
  const patches: unknown[] = [];
  hub.on('patch', (p) => patches.push(p));
  hub.update((s) => {
    s.panel.backlight = 33;
  });
  hub.update((s) => {
    s.panel.volume = 12;
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(patches.length, 1);
  assert.deepEqual(patches[0], { panel: { backlight: 33, volume: 12 } });
});
