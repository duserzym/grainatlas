import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { printBrowserFixture } from '../../../scripts/perf/print-browser-fixture.mjs';
import { initSync, Session } from './core/pkg/grainatlas.js';
import { ImmutableGrainJson } from './core/transport.ts';
import { PrintRequestJson } from './core/print-transport.ts';
initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
const worker=readFileSync(new URL('./core/worker.ts',import.meta.url),'utf8');
const operation=(name,session)=>{
 const line=worker.split('\n').find(line=>line.startsWith(`  ${name}:`));
 return new Function('s','printGrains','printJson',`return (${line.trim().slice(name.length+2).replace(/,$/,'')});`)(()=>session,new ImmutableGrainJson(),new PrintRequestJson());
};
// Opening now returns frames. Keep all print assertions on the awaited full result,
// and verify that every staged visible page supplies the same editor geometry.
function ready(session, result) {
 const screens=result.pages.map((_,page)=>JSON.parse(new TextDecoder().decode(session.print_task(result.job_id,'screen',page))));
 for(let page=0;page<result.pages.length;page++)session.print_task(result.job_id,'quality',page);
 const full=JSON.parse(new TextDecoder().decode(session.print_task(result.job_id,'full',0)));
 for(let page=0;page<screens.length;page++)assert.deepEqual(screens[page].items.items,full.items[page].items);
 return full;
}
test('real UI worker and wasm keep duplicate Short names full and restore Full without moving circles',()=>{
 const {project,pixels}=printBrowserFixture(),sample=project.areas[0].sample,gs=project.grainatlas_ui.grains.a;
 const names=[sample+' row 3-28',sample+' row 4-28',sample+' row 3-29'];
 const spots=names.map((name,i)=>({id:`90000000-0000-4000-8000-00000000000${i+1}`,area_id:'a',grain_id:gs[i].id,sample,name,x_um:gs[i].centroid_um[0],y_um:gs[i].centroid_um[1],diameter_um:25,kind:'spot',comment:'',created:'',created_by:'',n:i+1,grain_number:gs[i].number}));
 project.grainatlas_ui.spots=spots;
 const session=new Session('Invented print-name check');
 try {
  session.load_project(JSON.stringify(project));session.load_bundle_area('a',1600,2400,pixels);
  const print=operation('printSheets',session),replay=operation('printPlanRender',session);
  const params={template:'strip',grain_labels:false,spots:'placed',spot_names:'full',um_per_mm:4,enhance:{denoise:false,sharpen:false}};
  const full=ready(session,print({params,grains:{a:gs},tone:{}}));
  const labels=result=>result.plan.item_context.spot_pages.flatMap(p=>p.report.labels).sort((a,b)=>a.spot_id.localeCompare(b.spot_id));
  const markers=result=>result.plan.item_context.spot_pages.flatMap(p=>p.markers);
  assert.deepEqual(labels(full).map(l=>l.name),names);
  const short=ready(session,replay({plan:{...full.plan,params:{...full.plan.params,spot_names:'short'}},edits:[],grains:{a:gs},tone:{}}));
  assert.deepEqual(labels(short).map(l=>l.name),[names[0],names[1],'29']);
  assert.equal(short.plan.params.spot_names,'short');assert.deepEqual(markers(short),markers(full));
  const restored=ready(session,replay({plan:{...short.plan,params:{...short.plan.params,spot_names:'full'}},edits:[],grains:{a:gs},tone:{}}));
  assert.deepEqual(labels(restored).map(l=>l.name),names);assert.deepEqual(markers(restored),markers(full));
  assert.deepEqual(JSON.parse(session.project_json()).grainatlas_ui.spots,spots);
 } finally {session.free();}
});

test('actual worker/wasm returns export-blocking geometry for an impossible body with placed spots',()=>{
 const {project,pixels}=printBrowserFixture(),grain=project.grainatlas_ui.grains.a[0];
 const spot={id:'90000000-0000-4000-8000-000000000001',area_id:'a',grain_id:grain.id,sample:project.areas[0].sample,name:'Invented 1',x_um:grain.centroid_um[0],y_um:grain.centroid_um[1],diameter_um:25,kind:'spot',comment:'',created:'',created_by:'',n:1,grain_number:grain.number};
 project.grainatlas_ui.spots=[spot];
 const session=new Session('Invented invalid body');
 try {
  session.load_project(JSON.stringify(project));session.load_bundle_area('a',1600,2400,pixels);
  const result=ready(session,operation('printSheets',session)({params:{planner_version:3,template:'strip',packing:'lines',spots:'placed',grain_labels:false,um_per_mm:.1,spot_sizes_um:[15,20,25,30,35,50],enhance:{denoise:false,sharpen:false}},grains:project.grainatlas_ui.grains,tone:{}}));
  assert.ok(result.problems.some(problem=>problem.kind==='outside_body'&&problem.message.includes('outside sheet body')));
  assert.ok(result.stats.bands_outside_body>0);assert.equal(result.stats.placed_spots_left_off,1);
  assert.deepEqual(result.plan.item_context.spots_left_off,[spot.id]);
  assert.deepEqual(JSON.parse(session.project_json()).grainatlas_ui.spots,[spot]);
 } finally {session.free();}
});
