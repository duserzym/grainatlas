// Port-free, identical-input comparison against an exported source directory:
// GRAINATLAS_PERF_SOURCE=../perf-release-0.1.18/baseline node scripts/bench-viewer.mjs
// node scripts/bench-viewer.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from '../ui/node_modules/typescript/lib/typescript.js';

const root = resolve(process.env.GRAINATLAS_PERF_SOURCE ?? '.');
const hooks = registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context); }
    catch (error) { if (specifier.startsWith('.') && !/\.[a-z]+$/.test(specifier)) return next(specifier + '.ts', context); throw error; }
  },
  load(url, context, next) {
    if (!url.endsWith('.ts')) return next(url, context);
    return { format: 'module', shortCircuit: true, source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    }).outputText };
  },
});
const moduleAt = file => import(pathToFileURL(resolve(root, 'ui/src/lib', file)).href);
const { ringLuminance, RingPixels } = await moduleAt('canvas/contrast.ts');
const { TileCache } = await moduleAt('canvas/tiles.ts');
let readbacks = 0, readBytes = 0;
const ctx = { getImageData(x, y, w, h) {
  readbacks++; readBytes += w * h * 4;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const p = (j * w + i) * 4, v = ((x + i) * 17 + (y + j) * 11) % 256;
    data[p] = data[p + 1] = data[p + 2] = v; data[p + 3] = 255;
  }
  return { data };
} };
const canvas = { width: 1440, height: 900, getContext: () => ctx };
const rings = Array.from({ length: 120 }, (_, i) => [350 + Math.sin(i / 15) * 45 + i / 6, 230 + Math.sin(i / 11) * 25, 8]);
const expected = rings.map(p => ringLuminance(canvas, ...p, 2));
readbacks = 0; readBytes = 0;
const samples = [], cache = RingPixels ? new RingPixels() : undefined;
for (let round = 0; round < 41; round++) {
  cache?.clear(); const start = performance.now();
  rings.forEach((p, i) => assert.ok(Math.abs(ringLuminance(canvas, ...p, 2, cache) - expected[i]) < 1e-12));
  if (round) samples.push(performance.now() - start);
  if (!round) { readbacks = 0; readBytes = 0; }
}
const contrast = { samples: samples.length, frames: 120, dpr: 2, readbacksPerDrag: readbacks / 40, bytesPerDrag: readBytes / 40,
  p50Ms: samples.toSorted((a,b) => a-b)[19], p95Ms: samples.toSorted((a,b) => a-b)[37], checksum: expected.reduce((a,b) => a+b, 0) };
// Hold synthetic tile replies so concurrency/obsolete work are measured, not a
// machine-dependent disk/network speed. No HTTP requests or image codecs run.
let calls = 0, active = 0, peak = 0, release = [];
const bitmap = async raw => ({ width: raw.w, height: raw.h, close() {} });
globalThis.ImageData = class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
globalThis.createImageBitmap = bitmap;
const tiles = new TileCache({ pyramidTile: async () => {
  calls++; peak = Math.max(peak, ++active);
  await new Promise(done => release.push(done)); active--;
  return { w: 2, h: 2, data: new Uint8Array(4) };
} }, undefined, undefined, bitmap);
const viewport = Array.from({ length: 3000 }, (_, col) => ({ area: 'a', level: 0, col, row: 0 }));
tiles.viewport?.(viewport);
for (const t of viewport) tiles.get(t.area, t.level, t.col, t.row);
const turn = () => new Promise(done => setTimeout(done, 10));
await turn(); const beforeSwitch = calls;
tiles.viewport?.(viewport.slice(-2));
for (let i = 0; i < 4; i++) { for (const done of release.splice(0)) done(); await turn(); }
tiles.clear();
assert.equal(active, 0);
if (RingPixels) { assert.ok(contrast.readbacksPerDrag < 40); assert.equal(peak, 2); assert.equal(calls, 4); }
console.log(JSON.stringify({ source: root, node: process.version, contrast,
  tiles: { requested: 3000, beforeSwitch, peakConcurrent: peak, totalCoreCalls: calls },
  method: 'Actual contrast and TileCache modules; invented displayed RGB blocks and held core promises. Contrast wall time includes JS loops, allocation and assertions, excludes GPU readback/driver cost. Counts are deterministic. No browser rendering, physical paint, real network, disk, codec or worker throughput is measured.' }, null, 2));
hooks.deregister();
