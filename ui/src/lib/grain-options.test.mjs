import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { compileModule } from 'svelte/compiler';
import ts from 'typescript';
import { flush } from 'svelte/internal/client';
const component = readFileSync(new URL('../components/GrainToneControls.svelte', import.meta.url), 'utf8');
const body = component.slice(component.indexOf('  const usable ='), component.indexOf('  function edit<'));
const source = `export function create(initial, reference) {
  let grains=$state.raw(initial),tone=$state({grain_norm:{reference}}),disabled=false,api;
  const destroy=$effect.root(()=>{${body}
    api={get shown(){return shown;},get preparing(){return preparing;},set rows(value){grains=value;}};
  });
  return Object.assign(api,{destroy});
}`;
const compiled = compileModule(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).outputText,
  { filename: 'grain-options.svelte.ts', generate: 'client' }).js.code.replaceAll("'svelte/internal/client'", JSON.stringify(import.meta.resolve('svelte/internal/client')));
const { create } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('native grain options arrive in bounded groups with the chosen reference present and exact final order after area changes', t => {
  let id=0;
  const tasks=new Map();
  t.mock.method(globalThis,'setTimeout',fn=>{tasks.set(++id,fn);return id;});
  t.mock.method(globalThis,'clearTimeout',key=>tasks.delete(key));
  const grains=Array.from({length:2200},(_,i)=>({id:`g${i}`,polygon_um:[[0,0],[1,0],[0,1]],artifact:i===2?'manual':undefined}));
  const model=create(grains,'g2199');t.after(()=>model.destroy());flush();
  assert.equal(model.shown.length,65);assert.equal(model.shown.at(-1).id,'g2199');assert.equal(model.preparing,true);
  let slices=0;
  while(tasks.size){
    const [key,run]=tasks.entries().next().value;tasks.delete(key);
    const before=model.shown.length;run();flush();slices++;
    assert.ok(model.shown.length-before<=64);
    assert.ok(model.shown.some(g=>g.id==='g2199'));
  }
  assert.equal(slices,34);assert.equal(model.preparing,false);
  assert.deepEqual(model.shown,grains.filter(g=>!g.artifact));
  model.rows=grains.slice(0,200);flush();assert.equal(tasks.size,1);
  model.rows=[grains[7],grains[3]];flush();
  assert.equal(tasks.size,0,'the old area cannot append stale options');
  assert.equal(model.preparing,false);assert.deepEqual(model.shown,[grains[7],grains[3]]);
});
