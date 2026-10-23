import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TVOS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-decor-'));
process.env.TVOS_LOG_LEVEL = 'error';

const { easter, holidaysOn, ruleMatches, BUILTIN_HOLIDAYS } = await import('../src/services/decor');
const { weatherKind, seasonOf } = await import('@tvos/shared');

test('easter dates', () => {
  assert.equal(easter(2025).toDateString(), new Date(2025, 3, 20).toDateString());
  assert.equal(easter(2026).toDateString(), new Date(2026, 3, 5).toDateString());
  assert.equal(easter(2027).toDateString(), new Date(2027, 2, 28).toDateString());
});

test('holidays: ranges, New Year wrap, easter monday', () => {
  assert.deepEqual(holidaysOn(new Date(2026, 11, 25), BUILTIN_HOLIDAYS), ['christmas']);
  assert.deepEqual(holidaysOn(new Date(2026, 0, 1), BUILTIN_HOLIDAYS), ['newyear']);
  assert.deepEqual(holidaysOn(new Date(2026, 11, 31), BUILTIN_HOLIDAYS), ['newyear']);
  assert.deepEqual(holidaysOn(new Date(2026, 3, 6), BUILTIN_HOLIDAYS), ['easter']); // Easter Monday 2026
  assert.deepEqual(holidaysOn(new Date(2026, 6, 14), BUILTIN_HOLIDAYS), []);
  const custom = [{ id: 'trip', name: 'Trip', from: '12-30', to: '01-03' }];
  assert.deepEqual(holidaysOn(new Date(2027, 0, 2), custom), ['trip']);
});

test('rule matching: all rows must match, any value within a row', () => {
  const ctx = { now: new Date(2026, 9, 23, 23, 45), weather: 'rain' as const, season: 'autumn' as const, sun: ['night' as const], holidays: [] };
  const base = { id: 'r', name: 'r', enabled: true, sceneId: 's' };
  assert.equal(ruleMatches({ ...base, when: { time: { from: '23:30', to: '06:00' } } }, ctx), true);
  assert.equal(ruleMatches({ ...base, when: { time: { from: '06:00', to: '23:00' } } }, ctx), false);
  assert.equal(ruleMatches({ ...base, when: { weather: ['rain', 'storm'], seasons: ['autumn'] } }, ctx), true);
  assert.equal(ruleMatches({ ...base, when: { weather: ['clear'] } }, ctx), false);
  assert.equal(ruleMatches({ ...base, when: { sun: ['day'] } }, ctx), false);
  assert.equal(ruleMatches({ ...base, when: { weekdays: [5] } }, ctx), true); // Friday
  assert.equal(ruleMatches({ ...base, when: { holidays: ['christmas'] } }, ctx), false);
  assert.equal(ruleMatches({ ...base, when: {} }, ctx), true);
});

test('weather and season mapping', () => {
  assert.equal(weatherKind(0), 'clear');
  assert.equal(weatherKind(3), 'clouds');
  assert.equal(weatherKind(45), 'fog');
  assert.equal(weatherKind(63), 'rain');
  assert.equal(weatherKind(75), 'snow');
  assert.equal(weatherKind(95), 'storm');
  assert.equal(weatherKind(null), null);
  assert.equal(seasonOf(new Date(2026, 9, 23), 52), 'autumn');
  assert.equal(seasonOf(new Date(2026, 9, 23), -33), 'spring');
});
