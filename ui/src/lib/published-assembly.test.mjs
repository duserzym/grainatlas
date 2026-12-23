import assert from 'node:assert/strict';
import test from 'node:test';
import { ImageCache } from './tile-cache.ts';
import { assemblePublishedAreas } from './published-assembly.ts';
import { publishedManifests } from './published-manifest.ts';

function database() {
  const values = new Map(), meta = new Map();
  let size = 0;
  return { values, transaction: async (_write, fn) => fn({
    get: async key => values.get(key)?.slice(0), metadata: async key => meta.get(key),
    touch: async entry => { meta.set(entry.hash, entry); },
    put: async (entry, bytes) => { meta.set(entry.hash, entry); values.set(entry.hash, bytes.slice(0)); },
    size: async () => size, setSize: async n => { size = n; },
    remove: async key => { values.delete(key); meta.delete(key); },
    oldest: async () => [...meta.values()].sort((a, b) => a.lastUsed - b.lastUsed),
    clear: async () => { size = 0; values.clear(); meta.clear(); },
  }) };
}
const hash = async pixels => Buffer.from(await crypto.subtle.digest('SHA-256', pixels)).toString('hex');

test('assembled full sources reuse exact hash-verified bytes with zero fetch/decode work', async t => {
  let decodes = 0, reads = 0, readbacks = 0;
  const oldBitmap = globalThis.createImageBitmap, oldCanvas = globalThis.OffscreenCanvas;
  t.after(() => { globalThis.createImageBitmap = oldBitmap; globalThis.OffscreenCanvas = oldCanvas; });
  globalThis.createImageBitmap = async () => { decodes++; return { width: 2, height: 2, close() {} }; };
  globalThis.OffscreenCanvas = class {
    getContext() { return { clearRect() {}, drawImage() {}, getImageData() { readbacks++; return { data: new Uint8Array([1,99,99,255,2,99,99,255,3,99,99,255,4,99,99,255]) }; } }; }
  };
  const expected = new Uint8Array([1, 2, 3, 4]), key = await hash(expected);
  const cache = new ImageCache(async () => database());
  const tileHashes = [await hash(new ArrayBuffer(1))];
  const areas = [{ id: 'a', path: 'a', w: 2, h: 2, sha256: key, tileHashes }, { id: 'b', path: 'b', w: 2, h: 2, sha256: key, tileHashes }];
  const run = async () => {
    const results = [];
    await assemblePublishedAreas(areas, 2, async () => { reads++; return new ArrayBuffer(1); }, async (area, pixels) => {
      results.push(area.id); assert.deepEqual(pixels, expected);
    }, new AbortController(), cache);
    assert.deepEqual(results, ['a', 'b']);
  };
  await run();
  assert.deepEqual([reads, decodes, readbacks], [1, 1, 1], 'identical content is assembled only once even across areas');
  await run();
  assert.deepEqual([reads, decodes, readbacks], [1, 1, 1], 'reopen performs no tile work');
  await cache.clear();
  await run();
  assert.deepEqual([reads, decodes, readbacks], [2, 2, 2], 'clearing prevents reuse');
});

test('unverified tile manifests never get reused; old bare source hashes cannot identify an assembly', async t => {
  let decodes = 0;
  const oldBitmap = globalThis.createImageBitmap, oldCanvas = globalThis.OffscreenCanvas;
  t.after(() => { globalThis.createImageBitmap = oldBitmap; globalThis.OffscreenCanvas = oldCanvas; });
  globalThis.createImageBitmap = async () => { decodes++; return { width: 1, height: 1, close() {} }; };
  globalThis.OffscreenCanvas = class {
    getContext() { return { clearRect() {}, drawImage() {}, getImageData: () => ({ data: new Uint8Array([42,99,99,255]) }) }; }
  };
  const cache = new ImageCache(async () => database());
  const wrong = await hash(new Uint8Array([9]));
  for (let i = 0; i < 2; i++) await assemblePublishedAreas([{ id: 'a', path: 'a', w: 1, h: 1, sha256: wrong, tileHashes: [wrong] }], 1,
    async () => new ArrayBuffer(1), async (_area, pixels) => assert.deepEqual([...pixels], [42]), new AbortController(), cache);
  assert.equal(decodes, 2);
  const oversized = new Uint8Array([42, 42]), key = await hash(oversized);
  await cache.put(key, oversized.buffer);
  await assemblePublishedAreas([{ id: 'a', path: 'a', w: 1, h: 1, sha256: key }], 1,
    async () => new ArrayBuffer(1), async (_area, pixels) => assert.equal(pixels.length, 1), new AbortController(), cache);
  assert.equal(decodes, 3, 'a bare source hash is never an assembly key');
  const wrongSize = new ImageCache(async () => database());
  wrongSize.getAssembly = async () => oversized.buffer;
  await assemblePublishedAreas([{ id: 'a', path: 'a', w: 1, h: 1, tileHashes: [await hash(new ArrayBuffer(1))] }], 1,
    async () => new ArrayBuffer(1), async (_area, pixels) => assert.deepEqual([...pixels], [42]), new AbortController(), wrongSize);
  assert.equal(decodes, 4, 'even a matching manifest must have the exact full dimensions');
});

test('assembly manifests use every tile hash in row order at the requested pyramid level', () => {
  const a = { id: 'a', path: 'area', w: 3, h: 3, level: 2, sha256: 'raw' };
  const files = ['1_1', '0_1', '1_0', '0_0'].map((name, i) => ({ path: `area/2/${name}.webp`, sha256: String(i).repeat(64) }));
  assert.deepEqual(publishedManifests([a], 2, files)[0].tileHashes, files.map(f => f.sha256).reverse());
  assert.equal(publishedManifests([a], 2, files.slice(1))[0].tileHashes, undefined);
  assert.equal(publishedManifests([{ ...a, level: 0 }], 2, files)[0].tileHashes, undefined);
  assert.equal(publishedManifests([a], 2, files.map(f => ({ ...f, sha256: 'invalid' })))[0].tileHashes, undefined);
});

test('publishing a changed tone with the same raw recipe hash reopens the new histogram and exact pixels', async t => {
  const oldBitmap = globalThis.createImageBitmap, oldCanvas = globalThis.OffscreenCanvas;
  t.after(() => { globalThis.createImageBitmap = oldBitmap; globalThis.OffscreenCanvas = oldCanvas; });
  globalThis.createImageBitmap = async blob => ({ width: 2, height: 2, seed: new Uint8Array(await blob.arrayBuffer())[0], close() {} });
  globalThis.OffscreenCanvas = class {
    getContext() {
      let seed;
      return { clearRect() {}, drawImage(bitmap) { seed = bitmap.seed; }, getImageData() {
        return { data: Uint8Array.from([seed,99,99,255,seed,99,99,255,seed,99,99,255,seed,99,99,255]) };
      } };
    }
  };
  const db = database(), cache = new ImageCache(async () => db);
  const oldPixels = new Uint8Array([30,30,30,30]), rawHash = await hash(oldPixels);
  // Older builds left a verified image under the raw mosaic hash. It is the wrong
  // image for v2 even though dimensions and the recipe hash still match.
  await cache.put(rawHash, oldPixels.buffer);
  let reads = 0;
  const load = async seed => {
    const area = { id: 'a', path: 'a', w: 2, h: 2, sha256: rawHash, tileHashes: [await hash(new Uint8Array([seed]))] };
    let output;
    await assemblePublishedAreas([area], 2, async () => { reads++; return new Uint8Array([seed]).buffer; },
      async (_area, pixels) => { output = pixels; }, new AbortController(), cache);
    const histogram = new Uint32Array(256); for (const value of output) histogram[value]++;
    return { pixels: [...output], histogram: [...histogram] };
  };
  const old = await load(30), published = await load(0);
  assert.notDeepEqual(published.histogram, old.histogram);
  assert.deepEqual(published.pixels, [0,0,0,0]);
  assert.equal(published.histogram[0], 4);
  assert.equal(reads, 2);
  assert.deepEqual(await load(0), published);
  assert.equal(reads, 2, 'reopening v2 reuses its own exact source with no tile reads');
  // Restoring v1 cannot substitute the v2 picture either.
  assert.deepEqual(await load(30), old);
  assert.equal(reads, 2);
});
