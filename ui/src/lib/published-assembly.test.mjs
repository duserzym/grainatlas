import assert from 'node:assert/strict';
import test from 'node:test';
import { ImageCache } from './tile-cache.ts';
import { assemblePublishedAreas } from './published-assembly.ts';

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
  const areas = [{ id: 'a', path: 'a', w: 2, h: 2, sha256: key }, { id: 'b', path: 'b', w: 2, h: 2, sha256: key }];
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

test('wrong assembled hashes never get reused; dimension mismatch falls back to tiles', async t => {
  let decodes = 0;
  const oldBitmap = globalThis.createImageBitmap, oldCanvas = globalThis.OffscreenCanvas;
  t.after(() => { globalThis.createImageBitmap = oldBitmap; globalThis.OffscreenCanvas = oldCanvas; });
  globalThis.createImageBitmap = async () => { decodes++; return { width: 1, height: 1, close() {} }; };
  globalThis.OffscreenCanvas = class {
    getContext() { return { clearRect() {}, drawImage() {}, getImageData: () => ({ data: new Uint8Array([42,99,99,255]) }) }; }
  };
  const cache = new ImageCache(async () => database());
  const wrong = await hash(new Uint8Array([0]));
  for (let i = 0; i < 2; i++) await assemblePublishedAreas([{ id: 'a', path: 'a', w: 1, h: 1, sha256: wrong }], 1,
    async () => new ArrayBuffer(1), async (_area, pixels) => assert.deepEqual([...pixels], [42]), new AbortController(), cache);
  assert.equal(decodes, 2);
  const oversized = new Uint8Array([42, 42]), key = await hash(oversized);
  await cache.put(key, oversized.buffer);
  await assemblePublishedAreas([{ id: 'a', path: 'a', w: 1, h: 1, sha256: key }], 1,
    async () => new ArrayBuffer(1), async (_area, pixels) => assert.equal(pixels.length, 1), new AbortController(), cache);
  assert.equal(decodes, 3, 'cache entries must match full dimensions');
});
