import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PendingUpdate, UpdateResult } from '@tvos/shared';
import { applyUpdate, type ApplyOps } from '../src/apply-update';

const pending: PendingUpdate = { root: 'C:\TVOS', from: 23, to: 24, startedAt: 0, backupId: 'b1', commits: [] };

/** Records every step; `healthy` and `failSwitchTo` steer the outcome. */
function fakeOps(opts: { healthy: boolean; failSwitchTo?: number }): { ops: ApplyOps; calls: string[]; results: UpdateResult[] } {
  const calls: string[] = [];
  const results: UpdateResult[] = [];
  const ops: ApplyOps = {
    stopTvos: async () => void calls.push('stop'),
    switchTo: (v) => {
      calls.push(`switch:${v}`);
      if (v === opts.failSwitchTo) throw new Error('link busy');
    },
    syncService: async (v) => void calls.push(`service:${v}`),
    allowFirewall: (v) => void calls.push(`firewall:${v}`),
    startTvos: () => void calls.push('start'),
    waitHealthy: async () => (calls.push('healthy'), opts.healthy),
    restoreSettings: (id) => void calls.push(`restore:${id}`),
    record: (r) => (calls.push(`record:${r.ok ? 'ok' : 'fail'}`), void results.push(r)),
    cleanup: (keep) => void calls.push(`cleanup:${keep.join(',')}`),
    ensureDeps: () => void calls.push('deps'),
  };
  return { ops, calls, results };
}

test('a good update: switch, start, healthy, keep the previous version', async () => {
  const f = fakeOps({ healthy: true });
  const r = await applyUpdate(pending, f.ops, () => 100);
  assert.deepEqual(f.calls, ['stop', 'switch:24', 'service:24', 'firewall:24', 'start', 'healthy', 'record:ok', 'cleanup:24,23', 'deps']);
  assert.deepEqual(r, { from: 23, to: 24, ok: true, at: 100 });
});

test('a version that does not come up: back to the old one, settings restored', async () => {
  const f = fakeOps({ healthy: false });
  const r = await applyUpdate(pending, f.ops, () => 100);
  assert.deepEqual(f.calls, ['stop', 'switch:24', 'service:24', 'firewall:24', 'start', 'healthy', 'stop', 'switch:23', 'service:23', 'restore:b1', 'start', 'record:fail']);
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /did not start/);
});

test('a switch that throws: back to the old one, with the reason', async () => {
  const f = fakeOps({ healthy: true, failSwitchTo: 24 });
  const r = await applyUpdate(pending, f.ops, () => 100);
  assert.deepEqual(f.calls, ['stop', 'switch:24', 'stop', 'switch:23', 'service:23', 'restore:b1', 'start', 'record:fail']);
  assert.match(r.error ?? '', /link busy/);
});

test('cleanup before the switch covers everything under the install folder (versions and the current link)', async () => {
  const { ownedProcessPattern } = await import('../src/apply-update');
  assert.equal(ownedProcessPattern('C:\\TVOS'), 'C:\\TVOS\\*');
  assert.equal(ownedProcessPattern('C:\\TVOS\\'), 'C:\\TVOS\\*');
});
