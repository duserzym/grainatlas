import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { compileModule } from 'svelte/compiler';
import ts from 'typescript';
import { flush } from 'svelte/internal/client';
import { applyAffine } from './image-edits.ts';
import { matrix, panBy, toMosaic, zoomAt } from './canvas/view.ts';
import { overlayDelta } from './canvas/overlay-camera.ts';

// Execute the actual Canvas outline press/drag branches with their Svelte state.
// The fixture supplies view coordinates, as attachGestures does; the separate
// gesture tests cover pending-camera flush, capture and refreshed host bounds.
const canvas = readFileSync(new URL('../screens/Canvas.svelte', import.meta.url), 'utf8');
const press = canvas.slice(canvas.indexOf('  function press('), canvas.indexOf("    if (app.tool === 'spot' && spotAfterGrain)")) + 'return false; }';
const drag = canvas.slice(canvas.indexOf('  function dragNow('), canvas.indexOf('    if (imageDrag) { imageMove(p); return; }')) + '}';
const info = canvas.slice(canvas.indexOf('  let infoId ='), canvas.indexOf('  onDestroy(() => { if (infoTimer)'));
const source = `
import { outlineHandle } from '${new URL('./outline-vertices.ts', import.meta.url).href}';
export function outline(base, umPerPx) {
  const app={tool:'grain-edit',busy:false,notice:''}, ro=false, isViewer=false;
  const hoverFrame={flush(){}}, dragFrame={flush(){}};
  let lastHover,collapseSpot,dragCrossedSlop,livePrevious,pendingMoveSnap,pressScreen;
  let vertexDrag=$state.raw(null), k=1, editableGrain=base;
  const imagePress=()=>false, saveVertices=()=>{throw new Error('Cancelled drag must not persist');};
  ${press}
  ${drag}
  return { press, drag:dragNow, set k(n){k=n;}, get points(){return vertexDrag?.points??base.polygon_um;}, cancel(){vertexDrag=null;} };
}
export function information() {
  let hoverId=$state.raw(null);
  ${info}
  return { move(id){hoverId=id;updateInfo(id);}, get id(){return infoId;} };
}`;
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).outputText;
const compiled = compileModule(js, { filename: 'canvas-outline-drag.svelte.ts', generate: 'client' }).js.code
  .replaceAll("'svelte/internal/client'", JSON.stringify(import.meta.resolve('svelte/internal/client')));
const { outline, information } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('real outline branches drag and cancel with the live camera while the drawn layer is frozen', () => {
  const p = [6332.61572265625, 1706.6666259765625];
  const base = { polygon_um: [p, [6130, 1950], [5940, 1706], [6130, 1460]] };
  const original = structuredClone(base), um = 2;
  const frozen = { cx: 6144 / um, cy: 1706 / um, zoom: .4, rot: .3, w: 1440, h: 900, image: [-1, 0, 0, 1, 6000, 0] };
  for (const live of [panBy(frozen, 12, 8), zoomAt(frozen, 720, 450, 1.2)]) {
    const model = outline(base, um); model.k = um / live.zoom;
    // The browser's composed CTM displays the handle with the live transform.
    const screen = applyAffine(overlayDelta(live, frozen), applyAffine(matrix(frozen), [p[0] / um, p[1] / um]));
    const start = toMosaic(live, ...screen);
    assert.equal(model.press({ x:start[0], y:start[1], sx:screen[0], sy:screen[1], ev:{} }), true);
    const end = toMosaic(live, screen[0] + 4, screen[1] + 4);
    model.drag({ x:end[0], y:end[1] }); flush();
    assert.notDeepEqual(model.points[0], p);
    assert.deepEqual(model.points[0], end.map(n => n * um));
    model.cancel(); flush();
    assert.deepEqual(model.points, original.polygon_um);
    assert.deepEqual(base, original);
  }
});

test('info card waits for object identity; same-object pointer moves schedule no new work', t => {
  const previous = { setTimeout:globalThis.setTimeout, clearTimeout:globalThis.clearTimeout };
  const jobs = new Map(); let id = 0, scheduled = 0;
  globalThis.setTimeout = (run, ms) => { assert.equal(ms, 250); scheduled++; jobs.set(++id, run); return id; };
  globalThis.clearTimeout = id => jobs.delete(id);
  t.after(() => Object.assign(globalThis, previous));
  const model = information();
  for (let i=0; i<150; i++) model.move('synthetic-grain');
  assert.equal(scheduled, 1); assert.equal(jobs.size, 1); assert.equal(model.id, null);
  const [run] = jobs.values(); jobs.clear(); run(); flush();
  assert.equal(model.id, 'synthetic-grain');
  for (let i=0; i<150; i++) model.move('synthetic-grain');
  assert.equal(scheduled, 1); assert.equal(jobs.size, 0);
  model.move('synthetic-spot'); model.move('synthetic-grain');
  assert.equal(jobs.size, 0, 'returning to the displayed object cancels its pending replacement');
  assert.equal(model.id, 'synthetic-grain');
});
