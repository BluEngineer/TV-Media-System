import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TVOS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-awake-'));
process.env.TVOS_LOG_LEVEL = 'error';

const { initialState } = await import('@tvos/shared');
const { awakeWanted } = await import('../src/services/system');

function tv(power: 'on' | 'off' | 'unknown') {
  const s = initialState();
  s.panel.power = power;
  return s;
}

test('an installed TV stays awake while the TV is on (or its state is unknown)', () => {
  assert.equal(awakeWanted(tv('on'), false), true);
  assert.equal(awakeWanted(tv('unknown'), false), true);
});

test('turning the TV off lets Windows sleep again', () => {
  assert.equal(awakeWanted(tv('off'), false), false);
});

test('the development laptop keeps its own screen-off behaviour', () => {
  assert.equal(awakeWanted(tv('on'), true), false);
});
