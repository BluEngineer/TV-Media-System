import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TVOS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-cmd-restart-'));
process.env.TVOS_LOG_LEVEL = 'error';

const { handle } = await import('../src/server/commands');
type Ctx = import('../src/ctx').Ctx;
type Principal = import('../src/auth').Principal;

function ctxWithSystem() {
  const calls: string[] = [];
  const ctx = { system: { restart: () => calls.push('pc'), restartTvos: () => calls.push('tvos') } } as unknown as Ctx;
  return { ctx, calls };
}
const owner = { role: 'owner', deviceId: 'd1' } as unknown as Principal;

test('restart: "pc" restarts the PC, "tvos" only TV OS', async () => {
  const { ctx, calls } = ctxWithSystem();
  await handle(ctx, owner, { t: 'system.restart', target: 'pc' });
  await handle(ctx, owner, { t: 'system.restart', target: 'tvos' });
  assert.deepEqual(calls, ['pc', 'tvos']);
});

test('restart: anything else is refused and restarts nothing', async () => {
  const { ctx, calls } = ctxWithSystem();
  await assert.rejects(handle(ctx, owner, { t: 'system.restart', target: 'bogus' } as never), /restart/);
  assert.deepEqual(calls, []);
});
