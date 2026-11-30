import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { compileModule } from 'svelte/compiler';
import ts from 'typescript';
import { effect_root, render_effect, flush } from 'svelte/internal/client';
import { matrix, toScreen } from './canvas/view.ts';
import { inverseAffine } from './image-edits.ts';

// Exercise the real Canvas reactive block, including its dependency graph.
const canvas=readFileSync(new URL('../screens/Canvas.svelte',import.meta.url),'utf8');
const block=canvas.slice(canvas.indexOf('  const overlayK ='),canvas.indexOf('  // Missing sizes'));
const source=`
import { matrix } from '${new URL('./canvas/view.ts',import.meta.url).href}';
import { inverseAffine } from '${new URL('./image-edits.ts',import.meta.url).href}';
export function create(initial, umPerPx) {
  let view=$state.raw(initial);
  let overlayView=$state.raw(initial);
  const k=$derived(view?umPerPx/view.zoom:1);
  ${block}
  return { set view(v){view=v;overlayView=v;}, set live(v){view=v;}, set rendered(v){overlayView=v;}, get axes(){return labelAxes;}, get unit(){return overlayK;}, label:screenLabel };
}`;
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
const compiled=compileModule(js,{filename:'canvas-labels.svelte.ts',generate:'client'}).js.code
  .replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')));
const {create}=await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('1,050 grain labels: pan updates no label effect; zoom changes one shared axes value', () => {
  const view={cx:10240,cy:10240,w:1440,h:900,zoom:.04,rot:.2};
  const model=create(view,1);
  let labels=0,axes=0;
  const stop=effect_root(()=>{
    render_effect(()=>{ model.axes; axes++; });
    for(let i=0;i<1050;i++) render_effect(()=>{model.label(i*10,i*20);labels++;});
  });
  try {
    assert.equal(labels,1050); assert.equal(axes,1);
    for(let i=1;i<=60;i++){model.view={...view,cx:view.cx+i,cy:view.cy-i};flush();}
    assert.equal(labels,1050);assert.equal(axes,1);
    model.view={...view,zoom:.1};flush();
    assert.equal(labels,1050);assert.equal(axes,2);
  } finally {stop();}
});

test('shared CSS label matrix matches original SVG axes and anchor under zoom, rotation, flips and calibration', () => {
  for(const umPerPx of [.1,1,3]) for(const zoom of [.0001,.04,1,32]) for(const rot of [0,.7,Math.PI]) for(const flip of [1,-1]) {
    const view={cx:12000,cy:9000,w:1440,h:900,zoom,rot,image:[flip,0,0,1,20480,45]};
    const model=create(view,umPerPx), old=inverseAffine(matrix(view));
    const css=model.axes.slice(7,-1).split(',').map(Number);
    // Both SVG/CSS string serialization normalize signed zero to "0".
    assert.deepEqual(css,[old[0]*umPerPx,old[1]*umPerPx,old[2]*umPerPx,old[3]*umPerPx,0,0].map(n=>Number(String(n))));
    assert.equal(model.label(1234,5678),'translate(1234px,5678px) var(--canvas-label-axes)');
    // The outer mosaic/um transforms still place the anchor at the same pixel;
    // multiplying their linear axes by the shared inverse leaves 1 CSS px.
    const m=matrix(view).map(n=>n/umPerPx);
    assert.ok(Math.abs(m[0]*css[0]+m[2]*css[1]-1)<1e-10);
    assert.ok(Math.abs(m[1]*css[0]+m[3]*css[1])<1e-10);
    assert.ok(Math.abs(m[0]*css[2]+m[2]*css[3])<1e-10);
    assert.ok(Math.abs(m[1]*css[2]+m[3]*css[3]-1)<1e-10);
    const p=toScreen(view,1234/umPerPx,5678/umPerPx);
    assert.ok(p.every(Number.isFinite));
  }
});


test('live gesture zoom leaves 1,050 labels, 350 spot decorations and shared axes unchanged until settling', () => {
  const view={cx:10240,cy:10240,w:1440,h:900,zoom:.04,rot:0};
  const model=create(view,1); let labels=0,axes=0,decorations=0;
  const stop=effect_root(()=>{
    render_effect(()=>{model.axes;axes++;});
    for(let i=0;i<1050;i++)render_effect(()=>{model.label(i*10,i*20);labels++;});
    for(let i=0;i<350;i++)render_effect(()=>{model.unit;decorations++;});
  });
  try {
    for(let i=0;i<180;i++){model.live={...view,zoom:i%2?.04:.05,rot:i*.001};flush();}
    assert.equal(labels,1050);assert.equal(axes,1);assert.equal(decorations,350);
    model.rendered={...view,zoom:.05};flush();
    assert.equal(labels,1050);assert.equal(axes,2);assert.equal(decorations,700);
  }finally{stop();}
});
