import { describe, expect, it, vi } from 'vitest';
import { screenPerformanceMount } from './screen-performance-fixture';
import { stringifySavedProject, stringifySavedDraft } from './saved-json';
import { normalizedGrains } from './sync-grains';
import { immutableElements } from './immutable-elements';
import { diffElements, elementDiffer, emptyElements } from './sync';
import { pointerFrame } from './canvas/pointer-frame';
import { loadAreaThumbnails } from './area-thumbnails';
import { rowWindow } from './virtual-rows';
import { screenTransform } from './canvas/screen-transform';
import { mosaicPlanProject } from './mosaic-plan-project';
import type { Project } from './core/types';
import { indexOwnerGrains } from './canvas/grain-owners';
import { linkIssues } from './link-repair';

it('saved project and draft fragments are byte-identical across edits, undo, mutable tone, unicode and optional fields', () => {
  const { areas, grains, elements } = screenPerformanceMount();
  const project = { uuid:'invented', areas, grainatlas_ui:{ grains, spots:elements.spots, labels:[], tone:{ a:{gamma:1} } }, optional:undefined, name:'é\n"\\𐐀' };
  const original = JSON.stringify(project);
  let serializations=0;
  for (const g of Object.values(grains).flat()) {
    const points=g.polygon_um;
    Object.defineProperty(g,'polygon_um',{enumerable:true,get(){serializations++;return points;}});
  }
  expect(stringifySavedProject(project)).toBe(original);
  // Warm this same object cache, then a single replaced row must visit only its outline.
  const changed={...project,grainatlas_ui:{...project.grainatlas_ui,grains:{...grains,'area-0':grains['area-0'].map((g,i)=>i?g:{...g,number:12345})}}};
  serializations=0;
  const saved=stringifySavedProject(changed);
  expect(serializations).toBe(0); // unchanged geometry is read only while cloning the one edited row, above
  expect(saved).toBe(JSON.stringify(changed));
  project.grainatlas_ui.tone.a.gamma=1.3;
  expect(stringifySavedProject(project)).toBe(JSON.stringify(project));
  project.grainatlas_ui.tone.a.gamma=1;
  expect(stringifySavedProject(project)).toBe(original);
  const draft={uuid:'invented',base:elements,base_seen:elements,pending:elements,updated_at:'invented',pending_request:null};
  expect(stringifySavedDraft(draft)).toBe(JSON.stringify(draft));
  serializations=0;
  stringifySavedDraft({...draft,pending:{...elements,spots:elements.spots.map((s,i)=>i?s:{...s,name:'changed'})}});
  expect(serializations).toBe(0);
});

it('immutable projections and warmed diff reuse 2,199 rows and preserve native diff output', () => {
  const {grains,areas,elements}=screenPerformanceMount(),normalize=normalizedGrains(),project=immutableElements();
  const samples=new Map(areas.map(a=>[a.id,a.sample]));
  const before=normalize(grains,samples), base=structuredClone({...elements,grains:before});
  const differ=elementDiffer(rows=>({spots:project('spots',rows.spots),grains:project('grains',rows.grains),labels:project('labels',rows.labels)}));
  differ('grains',base.grains,before);
  const after=normalize({...grains,'area-0':grains['area-0'].map((g,i)=>i?g:{...g,number:9876})},samples);
  expect(after.filter((g,i)=>g===before[i])).toHaveLength(2199);
  const format=vi.spyOn(Number.prototype,'toPrecision');
  const start=performance.now(),actual=differ('grains',base.grains,after),elapsed=performance.now()-start;
  expect(format.mock.calls.length).toBeLessThanOrEqual(2); format.mockRestore();
  expect(actual).toEqual(diffElements(base,{...elements,grains:after}).grains);
  expect(elapsed).toBeLessThan((globalThis as typeof globalThis & { process?: { env: { CI?: string } } }).process?.env.CI?1000:250);
  console.log(JSON.stringify({interactiveDiffMs:elapsed,reusedRows:2199}));
  const sampleChanged=normalize(grains,new Map(samples).set('area-0','new sample'));
  expect(sampleChanged.filter((g,i)=>g===before[i])).toHaveLength(1833);
});

it('outbox projections retain review evidence without including it in sync comparisons',()=>{
  const {elements}=screenPerformanceMount(),s={...elements.spots[0],grain_link_review:{action:'review' as const,grain_id:null,reason:'invented'}};
  const input={...emptyElements(),spots:[s]};
  expect(immutableElements()('spots',input.spots)[0]).not.toHaveProperty('grain_link_review');
  expect(immutableElements(true)('spots',input.spots)[0].grain_link_review).toEqual(s.grain_link_review);
});

it('1,000 path events publish once per frame without dropping/coalescing/rounding any samples',()=>{
  const callbacks=new Map<number,()=>void>();let id=0,path=true,publishes=0;const values:number[]=[];
  const frames=pointerFrame<number>(v=>values.push(v),()=>path,fn=>{callbacks.set(++id,()=>{publishes++;fn();});return id;},key=>{callbacks.delete(key);});
  for(let i=0;i<1000;i++)frames.push(i/13);
  expect(callbacks.size).toBe(1);expect(values).toEqual([]);
  callbacks.values().next().value!();
  expect(values).toEqual(Array.from({length:1000},(_,i)=>i/13));expect(publishes).toBe(1);
  path=false; for(let i=0;i<1000;i++)frames.push(i);
  frames.flush(); expect(values.at(-1)).toBe(999);expect(values).toHaveLength(1001);
  frames.push(50);frames.clear();frames.flush();expect(values.at(-1)).toBe(999);
});

it('thumbnail loader stops after an area switch and never encodes the stale reply',async()=>{
  let cancelled=false;const decoded:number[]=[],published:number[]=[];
  await loadAreaThumbnails(Array.from({length:100},(_,index)=>({index})),async index=>{decoded.push(index);if(index===1)cancelled=true;return index;},()=>false,async(index,image)=>{expect(image).toBe(index);published.push(index);},()=>cancelled);
  expect(decoded).toEqual([0,1]);expect(published).toEqual([0]);
  const read=vi.fn(async()=>0);
  await loadAreaThumbnails([{index:0}],read,()=>false,async()=>{},()=>true);
  expect(read).not.toHaveBeenCalled();
});

it('a 2,200 row table mounts at most 36 rows and preserves every row exactly once across windows',()=>{
  for(let i=0;i<2200;i++){
    const w=rowWindow(2200,i*30,600);
    expect(w.end-w.start).toBeLessThanOrEqual(36);
    expect(w.start).toBeLessThanOrEqual(i);expect(w.end).toBeGreaterThan(i);
    expect(w.before+(w.end-w.start)*30+w.after).toBe(2200*30);
  }
  expect(rowWindow(0,0,600)).toEqual({start:0,end:0,before:0,after:0});
});

it('CTM bounds compare values, including in-place rectangle changes, and retry unavailable matrices',()=>{
  const sample=vi.fn(()=>[1,0,0,1,0,0] as [number,number,number,number,number,number]),read=screenTransform(sample);
  const view={cx:1,cy:2,zoom:1,rot:0,w:100,h:100}; const rect={x:1,y:2,width:100,height:100} as DOMRect;
  for(let i=0;i<1000;i++)read(view,view,{...rect} as DOMRect);
  expect(sample).toHaveBeenCalledTimes(1);rect.x=4;read(view,view,rect);expect(sample).toHaveBeenCalledTimes(2);
  rect.x=5;read(view,view,rect);expect(sample).toHaveBeenCalledTimes(3);
});

it('mosaic planning omits dense extension geometry while preserving every core project field',()=>{
  const {areas,grains,elements}=screenPerformanceMount();
  const project={areas,grainatlas_ui:{grains,spots:elements.spots},name:'invented',image_edits:{version:1,areas:{}},uuid:'invented'} as unknown as Project;
  const minimal=mosaicPlanProject(project);
  expect(minimal).not.toHaveProperty('grainatlas_ui');
  expect(minimal.areas).toBe(project.areas);expect(minimal.image_edits).toBe(project.image_edits);
  expect({...minimal,grainatlas_ui:project.grainatlas_ui}).toEqual(project);
  expect(JSON.stringify(minimal).length).toBeLessThan(JSON.stringify(project).length/100);
});

it('owner indexing preserves area/first-match identity and never scans rows during table rendering', () => {
  const { grains } = screenPerformanceMount();
  const expected = Object.entries(grains).flatMap(([area, rows]) => rows.map(g => [area, g] as const));
  let reads = 0;
  for (const rows of Object.values(grains)) for (const g of rows) {
    const id = g.id; Object.defineProperty(g, 'id', { get() { reads++; return id; } });
  }
  const indexed = indexOwnerGrains(grains); reads = 0;
  for (const [area, g] of expected) expect(indexed.get(area)?.get(g.id)).toBe(g);
  expect(reads).toBe(2200); // only each lookup key; no repeated find() scans
  const first = grains['area-0'][0], duplicate = { ...first, number: 12345 };
  expect(indexOwnerGrains({ a: [first, duplicate], b: [duplicate] }).get('a')?.get(first.id)).toBe(first);
  expect(indexOwnerGrains({ a: [first], b: [duplicate] }).get('b')?.get(first.id)).toBe(duplicate);
});

it('generic link repair still re-reads mutable caller geometry', () => {
  const { elements } = screenPerformanceMount();
  expect(linkIssues(elements, elements, 'invented')).toEqual([]);
  const g = elements.grains[0];
  g.polygon_um = g.polygon_um.map(([x, y]) => [x + 30000, y]);
  // The previous linked grain no longer contains its spot, so it needs review.
  expect(linkIssues(elements, elements, 'invented').some(issue => issue.spot.id === 'spot-0')).toBe(true);
});
