// Offline assembled-cache measurement with real assembly/hash/cache modules and
// generated codec bytes. Does not estimate actual WebP decode or IDB disk speed.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { assemblePublishedAreas } from './published-assembly.ts';
import { ImageCache } from './tile-cache.ts';
let reads = 0, decodes = 0, readbacks = 0;
globalThis.createImageBitmap = async blob => {
  decodes++; const [width, height, seed] = new Uint16Array(await blob.arrayBuffer());
  return { width, height, seed, close() {} };
};
globalThis.OffscreenCanvas = class {
  getContext() {
    let seed = 0;
    return { clearRect() {}, drawImage(bitmap) { seed = bitmap.seed; }, getImageData(_x, _y, w, h) {
      readbacks++; const data = new Uint8Array(w * h * 4); data.fill(seed); return { data };
    } };
  }
};
const bytes = new Map(), metadata = new Map(); let size = 0;
const cache = new ImageCache(async () => ({ transaction: async (_write, work) => work({
  get: async key => bytes.get(key)?.slice(0), metadata: async key => metadata.get(key),
  touch: async entry => { metadata.set(entry.hash, entry); },
  put: async (entry, value) => { bytes.set(entry.hash, value.slice(0)); metadata.set(entry.hash, entry); },
  size: async () => size, setSize: async n => { size = n; },
  oldest: async () => [...metadata.values()].sort((a, b) => a.lastUsed - b.lastUsed),
  remove: async key => { bytes.delete(key); metadata.delete(key); },
}) }));
const digest = async pixels => Buffer.from(await crypto.subtle.digest('SHA-256', pixels)).toString('hex');
const areas = [];
for (const i of [3, 0, 1, 2, 4, 5]) areas.push({ id: `a${i}`, path: `a${i}`, w: 13500, h: 2000,
  sha256: await digest(new Uint8Array(27_000_000).fill(42 + i)) });
// Fingerprints describe the actual compressed synthetic tile bytes, independently
// of the raw recipe's mosaic hash.
const hashes = new Map();
for (const area of areas) {
  const seed = 42 + Number(area.id.slice(1));
  area.tileHashes = [];
  for (let y = 0; y < Math.ceil(area.h / 256); y++) for (let x = 0; x < Math.ceil(area.w / 256); x++) {
    const values = [Math.min(256, area.w - x * 256), Math.min(256, area.h - y * 256), seed];
    const key = values.join(',');
    if (!hashes.has(key)) hashes.set(key, await digest(new Uint16Array(values).buffer));
    area.tileHashes.push(hashes.get(key));
  }
}
for (const phase of ['cold', 'reopen']) {
  reads = decodes = readbacks = 0;
  const start = performance.now(); let ready = 0;
  await assemblePublishedAreas(areas, 256, async path => {
    reads++; const [, id, x, y] = path.match(/a(\d+)\/0\/(\d+)_(\d+)\.webp$/);
    return new Uint16Array([Math.min(256, 13500 - Number(x) * 256), Math.min(256, 2000 - Number(y) * 256), 42 + Number(id)]).buffer;
  }, async (area, pixels) => {
    assert.equal(await digest(pixels), area.sha256); ready++;
  }, new AbortController(), cache);
  console.log(JSON.stringify({ phase, ms: performance.now() - start, reads, decodes, readbacks, ready, cache_bytes: size }));
  if (phase === 'reopen') assert.deepEqual([reads, decodes, readbacks, ready], [0, 0, 0, 6]);
}
