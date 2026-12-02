import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPatch, diff, accentForeground, contrastRatio, normalizeHex, hslToHex, hexToHsl } from '../src/index';

test('diff + applyPatch round-trips nested state', () => {
  const a = { panel: { backlight: 50, pip: { on: false, corner: 'br' } }, apps: [1, 2], gone: 1 };
  const b = { panel: { backlight: 60, pip: { on: false, corner: 'tl' } }, apps: [1, 2, 3] };
  const p = diff(a, b);
  assert.deepEqual(p, { panel: { backlight: 60, pip: { corner: 'tl' } }, apps: [1, 2, 3], gone: null });
  assert.deepEqual(applyPatch(a, p), b);
});

test('applyPatch keeps identity of untouched branches', () => {
  const a = { x: { y: 1 }, z: { w: 2 } };
  const out = applyPatch(a, { x: { y: 3 } });
  assert.equal(out.z, a.z);
  assert.notEqual(out.x, a.x);
});

test('diff of equal values is undefined', () => {
  assert.equal(diff({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), undefined);
});

test('accent foreground keeps WCAG 4.5:1 for the presets', () => {
  for (const c of ['#C6F432', '#8FB3FF', '#FF6B3D', '#EDEBE6']) {
    const fg = accentForeground(c);
    assert.ok(contrastRatio(c, fg) >= 4.5, `${c} on ${fg}`);
  }
  assert.equal(accentForeground('#1a237e'), '#ffffff');
});

test('hex normalisation and hsl round trip', () => {
  assert.equal(normalizeHex('c6f432'), '#C6F432');
  assert.equal(normalizeHex('#abc'), '#AABBCC');
  assert.equal(normalizeHex('nope'), null);
  assert.equal(hslToHex(hexToHsl('#FF6B3D')), '#FF6B3D');
});

test('gaming: what starts for a game (scan choice, owner edits)', async () => {
  const { resolveLaunch, processNamesFor, allowedGameUri } = await import('../src/index');
  const steam = {
    id: 'steam:100',
    store: 'steam' as const,
    storeId: '100',
    name: 'Fake Quest',
    installDir: 'C:\\Steam\\common\\FakeQuest',
    exe: 'C:\\Steam\\common\\FakeQuest\\bin\\fake.exe',
    args: '-windowed',
    cwd: 'C:\\Steam\\common\\FakeQuest',
    candidates: [],
    uri: 'steam://rungameid/100',
    defaultMode: 'uri' as const,
    processNames: ['fake.exe'],
  };
  assert.deepEqual(resolveLaunch(steam), { mode: 'uri', uri: 'steam://rungameid/100' }, 'Steam games go through Steam');
  assert.deepEqual(resolveLaunch(steam, { launch: { mode: 'exe' } }), {
    mode: 'exe',
    exe: steam.exe,
    args: '-windowed',
    cwd: steam.cwd,
    env: { SteamAppId: '100', SteamGameId: '100' },
  });
  // Another exe starts plain, in its own folder.
  const other = resolveLaunch(steam, { launch: { mode: 'exe', exe: 'D:\\Mods\\fake-modded.exe' } });
  assert.deepEqual(other, { mode: 'exe', exe: 'D:\\Mods\\fake-modded.exe', args: '', cwd: 'D:\\Mods', env: { SteamAppId: '100', SteamGameId: '100' } });
  assert.deepEqual(processNamesFor(steam, { launch: { mode: 'exe', exe: 'D:\\Mods\\fake-modded.exe' } }).sort(), ['fake-modded.exe', 'fake.exe']);
  const gog = { ...steam, id: 'gog:1', store: 'gog' as const, storeId: '1', uri: null, defaultMode: 'exe' as const };
  assert.deepEqual(resolveLaunch(gog, { launch: { mode: 'exe', args: '--launcher-skip' } }), { mode: 'exe', exe: gog.exe, args: '--launcher-skip', cwd: gog.cwd });
  assert.deepEqual(resolveLaunch(gog, { launch: { mode: 'uri' } }), { mode: 'exe', exe: gog.exe, args: '-windowed', cwd: gog.cwd }, 'no link known: falls back to the exe');
  assert.equal(resolveLaunch({ ...gog, exe: null }), null);
  // Battle.net: through Battle.net by default, which never counts as the game running.
  const bnet = {
    ...gog,
    id: 'battlenet:prometheus',
    store: 'battlenet' as const,
    exe: 'C:\\Overwatch\\_retail_\\Overwatch.exe',
    storeLaunch: { exe: 'C:\\Battle.net\\Battle.net.exe', args: '--exec="launch Pro"' },
    defaultMode: 'store' as const,
    processNames: ['overwatch.exe'],
  };
  assert.deepEqual(resolveLaunch(bnet), { mode: 'exe', exe: 'C:\\Battle.net\\Battle.net.exe', args: '--exec="launch Pro"', cwd: 'C:\\Battle.net' });
  assert.deepEqual(processNamesFor(bnet), ['overwatch.exe']);
  assert.equal((resolveLaunch(bnet, { launch: { mode: 'exe' } }) as { exe: string }).exe, bnet.exe, 'or the game’s own exe');
  assert.ok(allowedGameUri('steam://rungameid/1') && allowedGameUri('com.epicgames.launcher://apps/x'));
  assert.ok(!allowedGameUri('https://example.com') && !allowedGameUri('file:///C:/x.exe'));
});

test('commit message: subject, body, trailers left out', async () => {
  const { parseCommitMessage } = await import('../src/index');
  assert.deepEqual(parseCommitMessage('Fix sound\n\nThe TV speakers stayed muted.\n\nCo-Authored-By: Claude <x@y>'), { subject: 'Fix sound', body: 'The TV speakers stayed muted.' });
  assert.deepEqual(parseCommitMessage('One line'), { subject: 'One line', body: '' });
  assert.deepEqual(parseCommitMessage('Two parts\r\n\r\nFirst.\r\nSecond line.\r\n'), { subject: 'Two parts', body: 'First.\nSecond line.' });
});

test('release tags: v<number> only', async () => {
  const { parseTag } = await import('../src/index');
  assert.equal(parseTag('v24'), 24);
  assert.equal(parseTag('24'), null);
  assert.equal(parseTag('v2x'), null);
  assert.equal(parseTag('v0'), 0);
});

test('a fresh update state is off', async () => {
  const { emptyUpdate, initialState } = await import('../src/index');
  assert.equal(emptyUpdate().phase, 'off');
  assert.deepEqual(initialState().update, emptyUpdate());
});

test('features: every one on unless switched off; tiles belong to their feature', async () => {
  const { FEATURES, allFeatures, featureOn, appFeature } = await import('../src/index');
  const ids = FEATURES.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  assert.ok(Object.values(allFeatures()).every((v) => v === true));
  assert.equal(featureOn(undefined, 'twitch'), true);
  assert.equal(featureOn({ ...allFeatures(), twitch: false }, 'twitch'), false);
  assert.equal(featureOn({} as never, 'decor'), true, 'a feature missing from an older config counts as on');
  assert.equal(appFeature('twitch'), 'twitch');
  assert.equal(appFeature('studio'), 'decor');
  assert.equal(appFeature('browser'), null);
});
