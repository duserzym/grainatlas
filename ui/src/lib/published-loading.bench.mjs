// Offline real-module harness. Codec/readback is a generated shim, not Chromium.
import { performance } from 'node:perf_hooks';
import { loadPublishedAreas } from './published-progressive.ts';
import { loadPublishedPixels } from './published-pixels.ts';
import { neutralTone } from './bundle-tone.ts';
import { ImageCache } from './tile-cache.ts';
const t = performance.now();
let reads = 0, writes = 0;
const entries = new Map(Array.from({ length: 2544 }, (_, i) => [String(i), { hash: String(i), size: 1, lastUsed: 0 }]));
const db = { async transaction(write, work) { write ? writes++ : reads++; return work({
  get: async () => new Uint8Array([42]).buffer, metadata: async key => entries.get(key),
  touch: async entry => entries.set(entry.hash, entry), size: async () => 2544, setSize: async () => {},
}); } };
const cache = new ImageCache(async () => db);
for (let i = 0; i < 2544; i++) await cache.get(String(i));
if (cache.flush) await cache.flush();
console.log(JSON.stringify({ cache_ms: performance.now() - t, reads, writes }));
const installCodec = () => {
  globalThis.createImageBitmap = async blob => {
    const [width, height] = new Uint16Array(await blob.arrayBuffer());
    return { width, height, close() {} };
  };
  globalThis.OffscreenCanvas = class {
    getContext() { return { clearRect() {}, drawImage() {}, getImageData(_x, _y, w, h) {
      const data = new Uint8Array(w * h * 4); data.fill(42);
      return { data };
    } }; }
  };
};
installCodec();
let mainReadbacks = 0;
const Canvas = globalThis.OffscreenCanvas;
globalThis.OffscreenCanvas = class extends Canvas { getContext() { const ctx = super.getContext(); const get = ctx.getImageData; ctx.getImageData = (...args) => { mainReadbacks++; return get(...args); }; return ctx; } };
// The after harness uses a real Node worker and transfers the same messages.
if (process.env.PUBLISHED_WORKER) {
  const { Worker } = await import('node:worker_threads');
  globalThis.Worker = class {
    constructor() {
      this.worker = new Worker(new URL('./published-loading.node-worker.mjs', import.meta.url));
      this.worker.on('message', data => this.onmessage?.({ data }));
      this.worker.on('error', error => this.onerror?.({ message: error.message }));
    }
    postMessage(data, transfer) {
      this.worker.postMessage(data, transfer);
      if (data.op === 'tile' && data.bytes && data.bytes.byteLength !== 0) throw new Error('Compressed buffers must be transferred');
    }
    terminate() { void this.worker.terminate(); }
  };
}
globalThis.fetch = async url => {
  const [, z, x, y] = new URL(url).pathname.match(/\/(\d+)\/(\d+)_(\d+)\.webp$/);
  const scale = 2 ** Number(z);
  return new Response(new Uint16Array([Math.min(256, Math.ceil(13500 / scale) - Number(x) * 256), Math.min(256, Math.ceil(2000 / scale) - Number(y) * 256)]));
};
const areas = Array.from({ length: 6 }, (_, i) => ({ id: `a${i}`, path: `a${i}`, w: 13500, h: 2000, params: { tone: neutralTone() } }));
const grains = Object.fromEntries(areas.map((a, k) => [a.id, Array.from({ length: k < 4 ? 367 : 366 }, (_, i) => ({ id: `${k}-${i}`, polygon_um: Array.from({ length: 32 }, (_, j) => [i + Math.cos(j), i + Math.sin(j)]) }))]));
const project = { uuid: 'generated', areas, grainatlas_ui: { spots: Array.from({ length: 340 }, (_, i) => ({ name: `spot-${i}`, x_um: i, y_um: i })) } };
let loaded = 0;
const core = { async loadBundleArea(id, w, h, pixels) { if (pixels.length !== w * h || pixels[0] !== 42 || pixels.at(-1) !== 42) throw new Error('pixels'); loaded++; return { w, h, sha256: id }; }, async setGrains() {}, async setPackageDigest() {} };
const app = { remote: { server: 'https://offline.invalid', projectId: 'generated', token: null, access: null, atlas: { tile_size: 256, areas, files: [], package: { content_sha256: 'generated', content_files: 1 } } }, core: Promise.resolve(core), fullProject: () => project, areaId: 'a3', readOnly: false, params: Object.fromEntries(areas.map(a => [a.id, {}])), grains, tone: {}, stitched: {}, bundle: null, pixelsVersion: 0 };
let last = performance.now(), longest = 0;
const interval = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 1);
const start = performance.now();
if (!await loadPublishedPixels(app)) throw new Error(app.pixelsLoad?.error);
await new Promise(resolve => setTimeout(resolve, 1));
clearInterval(interval);
console.log(JSON.stringify({ mount_ms: performance.now() - start, longest_tick_ms: longest, mainReadbacks, loaded }));

if (process.env.PUBLISHED_WORKER) {
  for (const area of areas) area.levels = [{ z: 4, w: 844, h: 125, cols: 4, rows: 1, scale: 16 }];
  const coarseStart = performance.now(); let first = 0, coarseAreas = 0, coarseBytes = 0;
  if (!await loadPublishedAreas(app, event => {
    if (event.kind !== 'coarse') throw new Error('coarse only');
    if (!first) first = performance.now() - coarseStart;
    coarseAreas++; coarseBytes += event.screenPixels.length;
  }, { full: false })) throw new Error('coarse loading');
  console.log(JSON.stringify({ first_coarse_ms: first, all_coarse_ms: performance.now() - coarseStart, coarseAreas, coarseBytes, coarseTiles: 24 }));
}
