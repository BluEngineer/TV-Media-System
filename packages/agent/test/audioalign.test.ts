import { test } from 'node:test';
import assert from 'node:assert/strict';
import { align, onsetEnvelope } from '../src/services/audioalign';

const RATE = 8000;

/** Deterministic pseudo-random numbers (LCG), so the test never flakes. */
function rng(seed: number): () => number {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** A "song": noise bursts (drum hits) at irregular times with varying loudness. */
function song(seconds: number, seed: number): Int16Array {
  const r = rng(seed);
  const pcm = new Int16Array(seconds * RATE);
  let t = 0;
  while (t < pcm.length) {
    const amp = 4000 + r() * 20000;
    const len = Math.floor(RATE * (0.03 + r() * 0.08));
    for (let i = 0; i < len && t + i < pcm.length; i++) pcm[t + i] = Math.round((r() * 2 - 1) * amp * (1 - i / len));
    t += Math.floor(RATE * (0.15 + r() * 0.5));
  }
  return pcm;
}

test('align finds the intro of a music video against the album version', () => {
  const album = song(100, 7);
  const intro = song(12, 99).map((x) => Math.round(x * 0.3)); // a quieter, different intro of 12.5 s
  const introPad = new Int16Array(Math.round(12.5 * RATE));
  introPad.set(intro.subarray(0, introPad.length));
  const video = new Int16Array(introPad.length + album.length);
  video.set(introPad);
  video.set(album, introPad.length);

  const a = align(onsetEnvelope(album), onsetEnvelope(video));
  assert.ok(a, 'expected a match');
  assert.ok(Math.abs(a.offsetMs - 12_500) <= 40, `offset ${a.offsetMs} ms`);
  assert.ok(a.score > 0.8, `score ${a.score}`);
  assert.ok(a.margin > 0.1, `margin ${a.margin}`);
});

test('align reports no intro when the video is the album version', () => {
  const album = song(100, 3);
  const a = align(onsetEnvelope(album), onsetEnvelope(album));
  assert.ok(a);
  assert.equal(a.offsetMs, 0);
});
