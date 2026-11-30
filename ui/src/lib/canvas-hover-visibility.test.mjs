import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { compileModule } from 'svelte/compiler';
import ts from 'typescript';
import { flush } from 'svelte/internal/client';

// Exercise the real Canvas visibility derivations while the hover id stays put.
// This reproduces a Review update without synthesizing another pointer move.
const canvas = readFileSync(new URL('../screens/Canvas.svelte', import.meta.url), 'utf8');
const declaration = name => canvas.slice(canvas.indexOf(`  const ${name} =`)).split(';')[0] + ';';
const hover = canvas.slice(canvas.indexOf('  const hoverSpot ='), canvas.indexOf('  const hoverBounds ='));
const source = `
import { shownGrains } from '${new URL('./grain-visibility.ts', import.meta.url).href}';
export function create() {
  let hoverId=$state.raw(null), reviewVisible=$state.raw(null), isViewer=$state(false);
  let areaSpots=$state.raw([{id:'spot-a',grain_id:'grain-a'},{id:'spot-b',grain_id:'grain-b'}]);
  const grains=[{id:'grain-a'},{id:'grain-b'}], artifacts=[{id:'artifact-a',artifact:'speck'}];
  const owners=new Map([['grain-b',{duplicate_of:'grain-a'}]]);
  let app=$state({layers:{spots:true,outlines:true,artifacts:true},showNeighbourGrains:true});
  ${declaration('spots')}
  ${declaration('spotById')}
  ${declaration('visibleGrains')}
  ${declaration('outlinedGrains')}
  ${hover}
  return {
    set hover(id){hoverId=id;}, set review(ids){reviewVisible=ids;}, set viewer(value){isViewer=value;},
    set neighbours(value){app.showNeighbourGrains=value;}, layers(values){Object.assign(app.layers,values);},
    set records(value){areaSpots=value;}, get spots(){return spots;}, get outlined(){return outlinedGrains;},
    get spot(){return hoverSpot;}, get grain(){return hoverGrain;}
  };
}`;
const js = ts.transpileModule(source, { compilerOptions: { target:ts.ScriptTarget.ESNext, module:ts.ModuleKind.ESNext } }).outputText;
const compiled = compileModule(js, { filename:'canvas-hover-visibility.svelte.ts', generate:'client' }).js.code
  .replaceAll("'svelte/internal/client'", JSON.stringify(import.meta.resolve('svelte/internal/client')));
const { create } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('stationary spot hover follows Review exclusion, restoration and record removal', () => {
  const model=create(); model.hover='spot-a';
  assert.equal(model.spot?.id,'spot-a');
  model.review=new Set(['spot-b']); flush();
  assert.deepEqual(model.spots.map(s=>s.id),['spot-b']);
  assert.equal(model.spot,null,'a filtered-out record cannot keep its hover preview');
  model.review=new Set(['spot-a']); flush();
  assert.equal(model.spot?.id,'spot-a');
  model.review=null; model.records=[{id:'spot-b',grain_id:'grain-b'}]; flush();
  assert.equal(model.spot,null,'removing the hovered record also removes its preview');
});

test('spot layer and viewer override still obey the exact Review-filtered set', () => {
  const model=create(); model.hover='spot-a'; model.layers({spots:false}); flush();
  assert.equal(model.spot,null);
  model.viewer=true; flush();
  assert.equal(model.spot?.id,'spot-a','viewer draws spots even when the edit layer is off');
  model.review=new Set(['spot-b']); flush();
  assert.equal(model.spot,null,'viewer does not bypass Review visibility');
});

test('stationary grain and artifact hover use the same outline visibility gates', () => {
  const model=create(); model.hover='grain-b';
  assert.equal(model.grain?.id,'grain-b');
  model.neighbours=false; flush();
  assert.equal(model.grain,null,'hidden neighbouring copies have no hover outline');
  model.neighbours=true; model.review=new Set(['spot-a']); flush();
  assert.equal(model.grain,null,'a grain outside the Review subset stays hidden');
  model.review=null; model.layers({outlines:false}); flush();
  assert.equal(model.grain,null);
  model.viewer=true; flush();
  assert.equal(model.grain?.id,'grain-b','viewer forces normal grain outlines');
  model.hover='artifact-a'; flush();
  assert.equal(model.grain,null,'viewer still requires the artifact outline layer');
  model.layers({outlines:true,artifacts:true}); flush();
  assert.equal(model.grain?.id,'artifact-a');
  model.layers({artifacts:false}); flush();
  assert.equal(model.grain,null);
});
