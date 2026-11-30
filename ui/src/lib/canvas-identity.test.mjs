import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileModule } from 'svelte/compiler';
import ts from 'typescript';
import { effect_root, render_effect, flush } from 'svelte/internal/client';
import { denseSpots } from '../../e2e/support/dense-spots.ts';
import { SelectionMove } from './selection-move.ts';

// Actual Canvas derivations, with real spatial indexes and Svelte dependency
// tracking. A spot commit must not invalidate 1,200 outlines or their indexes.
const canvas = readFileSync(new URL('../screens/Canvas.svelte', import.meta.url), 'utf8');
const declaration = name => canvas.slice(canvas.indexOf(`  const ${name} =`)).split(';')[0] + ';';
const source = `
import { BoundsGrid, SnapIndex, SpotIndex } from '${new URL('./canvas-pointer.ts', import.meta.url).href}';
import { shownGrains } from '${new URL('./grain-visibility.ts', import.meta.url).href}';
export function create(fixture) {
  let rows=$state.raw(fixture.spots), grainRows=$state.raw({a:fixture.grains}), reviewVisible=$state.raw(null);
  const app={get spots(){return rows;},get grains(){return grainRows;},diameter:20,showNeighbourGrains:true};
  const areaId='a', owners=new Map(), builds={};
  const timed=(phase,run)=>{builds[phase]=(builds[phase]??0)+1;return run();};
  ${['detections','grains','outlinePoints','areaSpots','spots','spotIndex','grainIndex','snapIndex','visibleGrains','outlinedGrains'].map(declaration).join('\n')}
  return { set spots(v){rows=v;}, set grains(v){grainRows={a:v};}, set review(v){reviewVisible=v;},
    get outlines(){return outlinePoints;}, get shown(){return outlinedGrains;},
    get spotIndex(){return spotIndex;}, get grainIndex(){return grainIndex;}, get snapIndex(){return snapIndex;}, builds };
}`;
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).outputText;
const compiled = compileModule(js, { filename: 'canvas-identity.svelte.ts', generate: 'client' }).js.code
  .replaceAll("'svelte/internal/client'", JSON.stringify(import.meta.resolve('svelte/internal/client')));
const { create } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('drop, undo, redo and placement preserve static outline identity; actual grain edits invalidate it', () => {
  const fixture = denseSpots({}, [0, 0, 4000, 3000]), model = create(fixture);
  const before = { outlines: model.outlines, shown: model.shown, grains: model.grainIndex, snap: model.snapIndex };
  let outlineReads = 0;
  const stop = effect_root(() => {
    for (const grain of fixture.grains) render_effect(() => { model.outlines.get(grain.id); outlineReads++; });
    render_effect(() => { model.spotIndex; model.grainIndex; model.snapIndex; });
  });
  try {
    const first = fixture.spots[0];
    const move = new SelectionMove([first.id], first.x_um, first.y_um, fixture.spots, [], 0);
    const committed = move.commit(45, 25, () => fixture.grains[0]).spots;
    for (const rows of [committed, fixture.spots, committed, [...committed, { ...first, id: 'placed' }]]) {
      model.spots = rows; flush();
      assert.equal(model.outlines, before.outlines); assert.equal(model.shown, before.shown);
      assert.equal(model.grainIndex, before.grains); assert.equal(model.snapIndex, before.snap);
      assert.equal(outlineReads, 1200);
    }
    assert.equal(model.builds['drag.spot-index'], 5);
    assert.equal(model.builds['drag.outline-points'], 1);
    assert.equal(model.builds['drag.grain-index'], 1); assert.equal(model.builds['drag.snap-index'], 1);
    // Review still changes the visible grain set, and a true outline edit rebuilds geometry.
    model.review = new Set([first.id]); flush(); assert.notEqual(model.shown, before.shown);
    model.grains = fixture.grains.map((g, i) => i ? g : { ...g, polygon_um: [[0, 0], [20, 0], [0, 20]] });
    flush(); assert.notEqual(model.outlines, before.outlines); assert.notEqual(model.grainIndex, before.grains);
    assert.equal(outlineReads, 2400);
  } finally { stop(); }
});
