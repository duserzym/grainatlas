import assert from 'node:assert/strict';
import test from 'node:test';
import { RingContrasts, RingPixels, ringLuminance } from './canvas/contrast.ts';

test('contrast reads only new or moved/resized rings, preserving hysteresis', () => {
  const cache = new RingContrasts(), reads = [];
  let luma = 0.7;
  const sample = (...geometry) => { reads.push(geometry); return luma; };
  const a = { id: 'a', x: 10, y: 20, r: 5 }, b = { id: 'b', x: 30, y: 20, r: 5 };
  assert.deepEqual(cache.update([a], 0, sample), { a: 'dark' });
  cache.update([{ ...a }], 0, sample);
  assert.equal(reads.length, 1);
  cache.update([a, b], 0, sample);
  assert.equal(reads.length, 2);
  luma = 0.5;
  assert.deepEqual(cache.update([{ ...a, x: 11 }, b], 0, sample), { a: 'dark', b: 'dark' });
  assert.equal(reads.length, 3);
  cache.update([{ ...a, x: 11, r: 6 }, b], 0, sample);
  assert.equal(reads.length, 4);
  luma = 0.2;
  assert.deepEqual(cache.update([a, b], 1, sample), { a: 'light', b: 'light' });
  assert.equal(reads.length, 6, 'a new pixel scene resamples all visible rings');
  cache.update([], 1, sample);
  luma = 0.5;
  assert.deepEqual(cache.update([a], 1, sample), { a: 'light' });
});

test('overlapping rings reuse exact displayed pixels with a bounded cache and paint invalidation', () => {
  let reads = 0, bright = false;
  const ctx = { getImageData(x, y, w, h) {
    reads++;
    return { data: Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) =>
      i % 4 === 3 ? 255 : bright ? 255 : (x + i % (w * 4) + y + Math.floor(i / (w * 4))) % 256) };
  } };
  const canvas = { width: 513, height: 385, getContext: () => ctx };
  const pixels = new RingPixels();
  for (const dpr of [1, 1.5, 2]) for (const [x, y, r] of [[63.4, 65.8, 6], [0, 0, 3], [510, 380, 30], [-4, 26, 7], [200, 200, 100]]) {
    const expected = ringLuminance(canvas, x, y, r, dpr);
    assert.equal(ringLuminance(canvas, x, y, r, dpr, pixels), expected);
  }
  pixels.clear(); reads = 0;
  const values = Array.from({ length: 120 }, (_, i) => ringLuminance(canvas, 150 + i / 10, 150 + i / 20, 6, 1, pixels));
  assert.ok(values.every(Number.isFinite)); assert.equal(reads, 1, 'all rings fit the same 64 px block');
  bright = true;
  pixels.clear();
  assert.ok(ringLuminance(canvas, 150, 150, 6, 1, pixels) > .99);
  const tiny = new RingPixels(1); reads = 0;
  for (const x of [32, 96, 32]) ringLuminance(canvas, x, 32, 3, 1, tiny);
  assert.equal(reads, 3, 'least recently used blocks are evicted');
  assert.equal(ringLuminance(canvas, -200, -200, 6, 1, pixels), null);
  assert.equal(ringLuminance({ ...canvas, getContext: () => ({ getImageData() { throw Error('tainted'); } }) }, 30, 30, 5, 1, new RingPixels()), null);
});
