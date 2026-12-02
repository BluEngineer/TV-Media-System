import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TVOS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-selftest-'));
process.env.TVOS_LOG_LEVEL = 'error';

const { runSelfTest, REQUIRED_FILES } = await import('../src/selftest');

test('an empty folder is reported, file by file', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-st-'));
  const problems = await runSelfTest(root, { packaged: true });
  assert.ok(problems.includes('packages/shell/dist/tv/index.html missing'), problems.join('\n'));
  assert.ok(problems.includes('packages/agent/bin/tvos-helper.exe missing'), problems.join('\n'));
});

test('a development copy with every built file passes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-st-'));
  for (const f of REQUIRED_FILES) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), '');
  }
  assert.deepEqual(await runSelfTest(root, { packaged: false }), []);
});
