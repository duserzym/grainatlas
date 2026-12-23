import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileModule } from 'svelte/compiler';
import ts from 'typescript';
import { flush } from 'svelte/internal/client';
import '../../../scripts/perf/store-loader.mjs';
import { toneWork } from './tone-work.ts';
const inset=readFileSync(new URL('../components/MountInset.svelte',import.meta.url),'utf8');
const editor=readFileSync(new URL('./EditorMountInset.svelte',import.meta.url),'utf8');
const editorEffect=editor.slice(editor.indexOf('  $effect(()=>{'),editor.indexOf('  const mountLabel'));
const pictureEffect=inset.slice(inset.indexOf('  const pictureWork ='),inset.indexOf('  const pictures ='));
const source=`
import { toneWork } from '${new URL('./tone-work.ts',import.meta.url).href}';
import { tick } from '${import.meta.resolve('svelte')}';
import { displayToneTable } from '${new URL('./tone-table.svelte.ts',import.meta.url).href}';
import { toneTables } from '${new URL('./tone-table.ts',import.meta.url).href}';
import { processingTone } from '${new URL('./tone-table.ts',import.meta.url).href}';
import { neutralTone } from '${new URL('./bundle-tone.ts',import.meta.url).href}';
export function tableModel(core) {
  let active=$state(true),tone=$state(neutralTone()),renders=0;
  const painted=[];
  const destroy=$effect.root(()=>{
    displayToneTable(()=>({core,tone,active}),lut=>painted.push(lut[0]));
    $effect(()=>{processingTone(tone);renders++;});
  });
  return {destroy,painted,get renders(){return renders;},set exposure(v){tone.exposure=v;},set clahe(v){tone.clahe=v;},set active(v){active=v;}};
}
export function editorModel(core) {
  let held=$state(toneWork.held),active=$state(true),collapsed=$state(false),lut=$state.raw(new Uint8Array([0]));
  const unsubscribe=toneWork.subscribe(()=>{held=toneWork.held;});
  const pictureActive=$derived(active&&!held),props={current:'a',get lut(){return lut;}};
  const tones=$state({a:neutralTone(),b:neutralTone()});
  const app={core:Promise.resolve(core),screen:'canvas',mountInset:{get collapsed(){return collapsed;}},tone:tones};
  const recipes={areas:{}},resolved=new Map(),pictureWork={},owners=new Map();
  const emptyImageEdits=()=>({}),levelsLut=lut=>lut;
  let luts=$state({});
  const destroy=$effect.root(()=>{${editorEffect}});
  return {destroy(){unsubscribe();destroy();},get picture(){return luts.b?.[0];},set active(v){active=v;},set collapsed(v){collapsed=v;},set tone(v){app.tone.b.exposure=v;lut=new Uint8Array([v]);}};
}
export function insetModel(bitmap, document) {
  let active=$state(true),held=$state(toneWork.held),lut=$state.raw(new Uint8Array(256));
  const unsubscribe=toneWork.subscribe(()=>{held=toneWork.held;});
  const pictureActive=$derived(active&&!held);
  const luts={},current='a',rawVersion=1;
  const mosaics={a:{sha256:'pixels',levels:[{}]}},raw={w:1,h:1,data:new Uint8Array([128])};
  const raws=new Map([['a/pixels/0',raw]]),encoded=new Map();
  const tileBitmap=bitmap, pictureURLs=new Set();
  const URL={createObjectURL:blob=>blob,revokeObjectURL(){}};
  let hrefs=$state({});
  ${inset.slice(inset.indexOf('  function publishPictures('),inset.indexOf('  /** Object URLs'))}
  const destroy=$effect.root(()=>{${pictureEffect}});
  return {destroy(){unsubscribe();destroy();},get picture(){return hrefs.a?.href;},set active(v){active=v;},set tone(v){lut=new Uint8Array(256).fill(v);}};
}`;
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
const compiled=compileModule(js,{filename:'tone-drag-components.svelte.ts',generate:'client'}).js.code
  .replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')));
const {tableModel,insetModel,editorModel}=await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const microtasks=async()=>{for(let i=0;i<8;i++)await Promise.resolve();flush();};
test('actual screen table binding coalesces input, suspends inactive screens, and leaves processing-key scans untouched',async t=>{
  const old={request:globalThis.requestAnimationFrame,cancel:globalThis.cancelAnimationFrame};
  const callbacks=new Map();let next=0;
  globalThis.requestAnimationFrame=run=>{callbacks.set(++next,run);return next;};globalThis.cancelAnimationFrame=id=>callbacks.delete(id);
  const calls=[],model=tableModel({toneLut:async tone=>{calls.push(tone.exposure);return new Uint8Array([tone.exposure]);}});
  t.after(()=>{model.destroy();globalThis.requestAnimationFrame=old.request;globalThis.cancelAnimationFrame=old.cancel;});
  flush();const scans=model.renders;
  for(let i=1;i<=60;i++){model.exposure=i;flush();}
  assert.equal(callbacks.size,1);assert.equal(model.renders,scans,'display edits must not invalidate mosaic processing-key scans');
  for(const run of [...callbacks.values()]){callbacks.clear();run(0);}await microtasks();assert.deepEqual(calls,[60]);assert.deepEqual(model.painted,[60]);
  model.active=false;flush();for(let i=61;i<120;i++){model.exposure=i;flush();}
  assert.equal(callbacks.size,0);assert.deepEqual(calls,[60]);
  model.active=true;flush();for(const run of [...callbacks.values()]){callbacks.clear();run(0);}await microtasks();assert.deepEqual(calls,[60,119]);
  model.clahe=true;flush();assert.equal(model.renders,scans+1,'a real processing edit remains live');
});
function fakeDocument() {
  let pictures=0;
  return {createElement:()=>({getContext:()=>({drawImage(){}}),toBlob:callback=>callback(`picture-${++pictures}`)})};
}
test('actual MountInset retains its picture across 60 changes, then maps once; collapsed/inactive maps do no work',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});let maps=0;
  const model=insetModel(async()=>{maps++;return {close(){}};},fakeDocument());
  t.after(()=>{model.destroy();toneWork.end();toneWork.flush();});
  flush();t.mock.timers.tick(120);await microtasks();assert.equal(maps,1);assert.equal(model.picture,'picture-1');
  toneWork.begin();flush();for(let i=1;i<=60;i++){model.tone=i;flush();}
  t.mock.timers.tick(2000);await microtasks();assert.equal(maps,1);assert.equal(model.picture,'picture-1');
  toneWork.end();flush();t.mock.timers.tick(120);await microtasks();assert.equal(maps,2);assert.equal(model.picture,'picture-2');
  model.active=false;flush();model.tone=61;flush();t.mock.timers.tick(1000);await microtasks();assert.equal(maps,2);
  model.active=true;flush();t.mock.timers.tick(120);await microtasks();assert.equal(maps,3);
});
test('actual MountInset closes a late bitmap when hidden, retaining the previous picture',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});let release,closes=0;
  const model=insetModel(()=>new Promise(resolve=>{release=resolve;}),fakeDocument());
  t.after(()=>{model.destroy();toneWork.end();toneWork.flush();});
  flush();t.mock.timers.tick(120);model.active=false;flush();
  release({close(){closes++;}});await microtasks();assert.equal(closes,1);assert.equal(model.picture,undefined);
});

test('actual editor inset requests only latest noncurrent tone at idle, cancelling collapsed and inactive work',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const old={request:globalThis.requestAnimationFrame,cancel:globalThis.cancelAnimationFrame};
  const frames=new Map();let next=0;
  globalThis.requestAnimationFrame=run=>{frames.set(++next,run);return next;};globalThis.cancelAnimationFrame=id=>frames.delete(id);
  const calls=[],model=editorModel({toneLut:async tone=>{calls.push(tone.exposure);return new Uint8Array([tone.exposure]);}});
  t.after(()=>{model.destroy();toneWork.end();toneWork.flush();globalThis.requestAnimationFrame=old.request;globalThis.cancelAnimationFrame=old.cancel;});
  const paint=async()=>{for(const run of [...frames.values()]){frames.clear();run(0);}await microtasks();};
  flush();t.mock.timers.tick(120);await microtasks();await paint();assert.deepEqual(calls,[0]);assert.equal(model.picture,0);
  toneWork.begin();flush();for(let i=1;i<=60;i++){model.tone=i;flush();}
  t.mock.timers.tick(2000);await microtasks();await paint();assert.deepEqual(calls,[0]);assert.equal(model.picture,0);
  toneWork.end();flush();t.mock.timers.tick(120);await microtasks();await paint();assert.deepEqual(calls,[0,60]);assert.equal(model.picture,60);
  model.tone=61;flush();t.mock.timers.tick(120);await microtasks();assert.equal(frames.size,1);
  model.collapsed=true;flush();await paint();assert.deepEqual(calls,[0,60]);assert.equal(model.picture,60);
  model.tone=62;model.active=false;flush();t.mock.timers.tick(1000);await microtasks();await paint();assert.deepEqual(calls,[0,60]);
  model.active=true;model.collapsed=false;flush();t.mock.timers.tick(120);await microtasks();await paint();assert.deepEqual(calls,[0,60,62]);assert.equal(model.picture,62);
});
