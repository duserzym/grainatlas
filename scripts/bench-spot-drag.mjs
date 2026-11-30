// Port-free execution of the actual selection branch from Canvas.svelte.
// Compare without switching checkouts: node scripts/bench-spot-drag.mjs [8f40157]
// Synchronous JS proxy only: excludes Svelte, layout, canvas readbacks and paint.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import ts from '../ui/node_modules/typescript/lib/typescript.js';
import { SelectionMove } from '../ui/src/lib/selection-move.ts';
import { BoundsGrid } from '../ui/src/lib/canvas-pointer.ts';
import { grainAt } from '../ui/src/lib/spots.ts';
import { denseSpots } from '../ui/e2e/support/dense-spots.ts';
const ref = process.argv[2];
const source = process.env.GRAINATLAS_PERF_SOURCE ? readFileSync(`${process.env.GRAINATLAS_PERF_SOURCE}/ui/src/screens/Canvas.svelte`, 'utf8')
  : ref ? execFileSync('git', ['show', `${ref}:ui/src/screens/Canvas.svelte`], { encoding: 'utf8' })
  : readFileSync(new URL('../ui/src/screens/Canvas.svelte', import.meta.url), 'utf8');
const dragBody = source.split('  function dragNow(p: CanvasPoint) {')[1].split('\n  async function release')[0];
const drag = new Function('env', 'p', `with(env){${ts.transpileModule(dragBody.slice(dragBody.indexOf('    if (!gesture)'), dragBody.lastIndexOf('\n  }')), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}}`);
const releaseBody = source.split('  async function release(p: CanvasPoint) {')[1];
const dropBody = releaseBody.slice(releaseBody.indexOf('    if (gesture?.dirty) {'), releaseBody.indexOf('    if (gesture && !gesture.dirty'));
const drop = new Function('env', `with(env){${ts.transpileModule(dropBody, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}}`);
const { grains, spots } = denseSpots({}, [0, 0, 4000, 3000]);
const grid = new BoundsGrid(grains, g => g.bbox_um);
const indexedGrainAt = (x, y) => grainAt(grid.query([x, y, x, y]), x, y);
const samples = [], drops = [];
let totals;
for (let round = 0; round < 41; round++) {
  const counts = { spotsReplaced: 0, labelsReplaced: 0, checkpoints: 0, persists: 0 };
  let rows = spots, labels = [];
  const app = { grains: { a: grains }, checkpoint() { counts.checkpoints++; }, persist() { counts.persists++; },
    get spots() { return rows; }, set spots(v) { if (v !== rows) counts.spotsReplaced++; rows = v; },
    get labels() { return labels; }, set labels(v) { if (v !== labels) counts.labelsReplaced++; labels = v; } };
  const g = new SelectionMove([spots[0].id], spots[0].x_um, spots[0].y_um, spots, labels, 0);
  const env = { app, gesture: g, pressScreen: [0, 0], dragCrossedSlop: true, moveOffset: [0, 0],
    x: 0, y: 0, pendingMoveSnap: null, snapHint: null, snapped: (x, y) => [x, y],
    grainAt, indexedGrainAt, areaId: 'a', timed: (_phase, run) => run() };
  const start = performance.now();
  for (let frame = 1; frame <= 120; frame++) {
    env.x = g.startX + frame * .75; env.y = g.startY + frame * .125;
    drag(env, { sx: frame, sy: frame, ev: { altKey: true } });
  }
  const elapsed = performance.now() - start, previewCounts = { ...counts };
  const dropped = performance.now(); drop(env); const dropMs = performance.now() - dropped;
  assert.equal(rows[0].x_um, spots[0].x_um + 90);
  assert.equal(rows[0].y_um, spots[0].y_um + 15);
  assert.equal(rows[0].acquisition_id, spots[0].acquisition_id);
  assert.equal(rows[1], spots[1]);
  assert.deepEqual(rows[0].grain_id, indexedGrainAt(rows[0].x_um, rows[0].y_um)?.id ?? null);
  if (!ref) { assert.equal(previewCounts.spotsReplaced, 0); assert.equal(previewCounts.checkpoints, 0); assert.equal(counts.spotsReplaced, 1); }
  if (round) { samples.push(elapsed); drops.push(dropMs); }
  totals = { preview: previewCounts, includingDrop: counts };
}
function dist(values) { const a = values.toSorted((a, b) => a - b); return { n: a.length, p50: a[Math.ceil(a.length * .5)-1], p95: a[Math.ceil(a.length * .95)-1], max: a.at(-1) }; }
console.log(JSON.stringify({ source: process.env.GRAINATLAS_PERF_SOURCE ?? ref ?? 'working-tree', grains: grains.length, spots: spots.length, framesPerDrag: 120,
  note: 'Actual Canvas selection branch; synchronous JS only, no reactive derivations, browser input, DOM or paint. First round warmup excluded.',
  dragLoopMs: dist(samples), dropMs: dist(drops), work: totals }, null, 2));
