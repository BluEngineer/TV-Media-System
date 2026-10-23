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
