import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TVOS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-update-logic-'));
process.env.TVOS_LOG_LEVEL = 'error';

const { initialState } = await import('@tvos/shared');
const { shouldPrompt, nightInstallDue, isBad, readHistory, LATER_MS, AUTO_INSTALL_AFTER_MS } = await import('../src/services/update/logic');

/** The TV on its own Home screen, nothing playing, an update ready. */
function idleTv() {
  const s = initialState();
  s.update.phase = 'ready';
  s.shell.connected = true;
  s.shell.screen = 'home';
  s.foreground.launcher = true;
  s.panel.power = 'on';
  return s;
}

const NOW = Date.UTC(2026, 11, 2, 12);

test('popup: an idle TV with a ready update asks', () => {
  assert.equal(shouldPrompt(idleTv(), NOW, null), true);
});

test('popup: never over a film, a game, Decor, Now Playing, an app or a dark TV', () => {
  const cases: [string, (s: ReturnType<typeof idleTv>) => void][] = [
    ['not ready', (s) => (s.update.phase = 'downloading')],
    ['TV screen not connected', (s) => (s.shell.connected = false)],
    ['an app in front', (s) => (s.foreground.launcher = false)],
    ['YouTube window', (s) => (s.shell.childWindow = 'youtube')],
    ['Decor', (s) => (s.decor.active = true)],
    ['Now Playing', (s) => (s.shell.screen = 'nowplaying')],
    ['video playing', (s) => ((s.player.active = true), (s.player.paused = false))],
    ['game running', (s) => (s.gaming.running = ['steam_1'])],
    ['TV off', (s) => (s.panel.power = 'off')],
  ];
  for (const [name, change] of cases) {
    const s = idleTv();
    change(s);
    assert.equal(shouldPrompt(s, NOW, null), false, name);
  }
});

test('popup: "Later" keeps it away until the snooze ends', () => {
  assert.equal(shouldPrompt(idleTv(), NOW, NOW + 1000), false);
  assert.equal(shouldPrompt(idleTv(), NOW, NOW - 1000), true);
  assert.equal(LATER_MS, 20 * 3600_000);
});

test('night install: after 3 days of waiting, 03:00–05:00, nothing busy', () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 5, h, m);
  const threeDaysAgo = at(3, 30).getTime() - AUTO_INSTALL_AFTER_MS;
  assert.equal(nightInstallDue(at(3, 30), threeDaysAgo, true, null), true);
  assert.equal(nightInstallDue(at(4, 59), threeDaysAgo, true, null), true);
  assert.equal(nightInstallDue(at(2, 59), threeDaysAgo, true, null), false);
  assert.equal(nightInstallDue(at(5, 0), threeDaysAgo, true, null), false);
  assert.equal(nightInstallDue(at(3, 30), at(3, 30).getTime() - 2 * 24 * 3600_000, true, null), false);
  assert.equal(nightInstallDue(at(3, 30), threeDaysAgo, true, 'TV is on'), false);
  assert.equal(nightInstallDue(at(3, 30), threeDaysAgo, false, null), false);
  assert.equal(nightInstallDue(at(3, 30), null, true, null), false);
});

test('a version that failed is not offered again, unless retried', () => {
  const history = [{ from: 23, to: 24, ok: false, at: 1, error: 'did not start' }];
  assert.equal(isBad(24, history, []), true);
  assert.equal(isBad(24, history, [24]), false);
  assert.equal(isBad(25, history, []), false);
});

test('history: JSON lines, broken lines skipped, last 20 kept', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-h-')), 'history.jsonl');
  const lines = Array.from({ length: 22 }, (_, i) => JSON.stringify({ from: i, to: i + 1, ok: true, at: i }));
  lines.splice(5, 0, '{ broken');
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const h = readHistory(file);
  assert.equal(h.length, 20);
  assert.equal(h[h.length - 1].to, 22);
  assert.deepEqual(readHistory(path.join(path.dirname(file), 'missing.jsonl')), []);
});

test('popup: a TV page without its own window (development preview) counts as in front', () => {
  const s = idleTv();
  s.foreground.launcher = false; // another app (or this browser) is the foreground window
  assert.equal(shouldPrompt(s, NOW, null), false);
  assert.equal(shouldPrompt(s, NOW, null, true), true);
});
