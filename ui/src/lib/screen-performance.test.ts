import { expect, it } from 'vitest';
import { screenPerformanceMount } from './screen-performance-fixture';
import { diffElements } from './sync';
import { linkIssues } from './link-repair';
import { stringifySavedProject } from './saved-json';
import { FileStorage } from './file-storage';
import { screenTransform } from './canvas/screen-transform';

it('measures real comparison, repair, persistence and CTM work on the generated large mount', async () => {
  const { areas, elements, grains } = screenPerformanceMount();
  const base = structuredClone(elements);
  const edited = { ...elements, grains: elements.grains.map((g,i) => i===0 ? {...g, number: 9999} : g) };
  const precision = Number.prototype.toPrecision;
  let calls = 0;
  Number.prototype.toPrecision = function(n) { calls++; return precision.call(this,n); };
  let start = performance.now();
  const diff = diffElements(base, edited), diffMs = performance.now()-start, precisionCalls = calls;
  Number.prototype.toPrecision = precision;
  expect(precisionCalls).toBeLessThanOrEqual(2);
  expect(diffMs).toBeLessThan((globalThis as typeof globalThis & { process?: { env: { CI?: string } } }).process?.env.CI ? 2000 : 500);
  expect(diff.grains.upsert.map(g=>g.id)).toEqual(['grain-0']);
  expect(diff.spots.upsert).toEqual([]);
  let vertices = 0;
  for (const g of elements.grains) {
    const polygon = g.polygon_um;
    Object.defineProperty(g, 'polygon_um', { enumerable: true, get() { vertices += polygon.length; return polygon; } });
  }
  linkIssues(elements, base, 'invented', new Set(), true);
  vertices = 0; start = performance.now();
  expect(linkIssues({...elements, spots: elements.spots.map((s,i) => i===0 ? {...s, name:'renamed'} : s)},base,'invented',new Set(),true)).toEqual([]);
  const repairMs = performance.now()-start, repairVertexVisits = vertices;
  expect(repairVertexVisits).toBe(340*32);
  const project = { areas, grainatlas_ui: { grains, spots: elements.spots, labels: [] } };
  stringifySavedProject(project); // the initial opened mount warms immutable fragments
  start = performance.now();
  const value = stringifySavedProject(project), journal = JSON.stringify({value});
  let contents = '';
  const files = new FileStorage({list:async()=>({path:'invented',keys:[]}),read:async()=>null,remove:async()=>{},write:async(_key,v)=>{contents=v;}});
  await files.write('grainatlas.project.invented',value,journal.slice(9,-1));
  const persistenceMs = performance.now()-start;
  expect(JSON.parse(journal).value).toBe(value);
  expect(JSON.parse(contents).value).toBe(value);
  let ctmSamples = 0;
  const transform = screenTransform(()=>{ctmSamples++;return [1,0,0,1,0,0];});
  const view = {cx:0,cy:0,zoom:1,w:100,h:100,rot:0};
  start=performance.now();
  for(let i=0;i<1000;i++) transform(view,view,{x:0,y:0,width:100,height:100} as DOMRect);
  expect(ctmSamples).toBe(1);
  console.log(JSON.stringify({diffMs,precisionCalls,repairMs,repairVertexVisits,persistenceMs,bytes:value.length,ctmSamples,ctmMs:performance.now()-start}));
});
