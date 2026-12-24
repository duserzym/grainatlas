import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makePrintEdits,StripHistory,snapshotPrintEdit} from './strip-edit.ts';
import {PrintInputTransport,WorkerPrintInputs,PrintRequestJson} from './core/print-transport.ts';
import {projectPrintRecipe} from './project-print.ts';
import {printSpeedMount} from './print-speed-mount.ts';
const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
import * as wasm from './core/pkg/grainatlas.js';
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
const setup=(small=false)=>{
 const project=printSpeedMount(JSON.parse(wasm.default_params()));
 if(small){project.areas=project.areas.slice(0,1);project.areas[0].mosaic={...project.areas[0].mosaic,w:1600,h:500};project.grainatlas_ui.grains={a0:project.grainatlas_ui.grains.a0.slice(0,8)};}
 const ui=project.grainatlas_ui,g=JSON.stringify(ui.grains),t=JSON.stringify(ui.tone),params={...printFileParams(defaultPrintSheet(project),'Invented'),printed:'fixed'};
 const create=()=>{const s=new wasm.Session('Invented checkpoint comparison');s.load_project(JSON.stringify(project));if(small)s.load_bundle_area('a0',1600,500,Uint8Array.from({length:800000},(_,i)=>(i*17+Math.floor(i/1600)*31)%256));return s;};
 const session=create(),initial=JSON.parse(session.print_sheets_lazy(JSON.stringify(params),g,t,'',0));session.print_task(initial.job_id,'accept',0);
 return {project,ui,g,t,params,create,session,base:initial.plan,initial};
};
test('400 saved edits: append replays one edit, undo/redo replay none, encodes stay constant, cache is bounded',()=>{
 const x=setup(),{session:s,base,g,t}=x;
 try{
  assert.equal(x.initial.pages.length,33);
  let edits=Array.from({length:400},(_,i)=>({op:'label',strip:base.strips[0].key,text:`Invented saved edit ${i}`}));
  const render=list=>{const r=JSON.parse(s.print_plan_lazy(JSON.stringify(base),JSON.stringify(makePrintEdits(base,list,base,[],true)),g,t,0));s.print_task(r.job_id,'accept',0);return r;};
  render(edits.slice(0,1));wasm.print_work_counts();render(edits.slice(0,2));
  const smallWork=JSON.parse(wasm.print_work_counts());
  render(edits);const coldWork=JSON.parse(wasm.print_work_counts());assert.ok(coldWork.item_pages<=33);assert.ok(coldWork.label_pages<=33);
  assert.ok(coldWork.plan_encodes<=2*Math.ceil(edits.length/32)+6);
  const next=[...edits,{op:'label',strip:base.strips[0].key,text:'Invented next edit'}];
  render(next);let work=JSON.parse(wasm.print_work_counts());assert.equal(work.edits_applied,1);assert.equal(work.edits_reused,400);const encodes=work.plan_encodes;assert.ok(encodes<=4);assert.equal(encodes,smallWork.plan_encodes);
  render(edits);work=JSON.parse(wasm.print_work_counts());assert.equal(work.edits_applied,0);assert.equal(work.edits_reused,400);
  render(next);work=JSON.parse(wasm.print_work_counts());assert.equal(work.edits_applied,0);assert.equal(work.edits_reused,401);
  // A different suffix at the same count must not reuse the old suffix.
  const branch=[...edits,{op:'label',strip:base.strips[0].key,text:'Invented branch'}];
  const r=render(branch);work=JSON.parse(wasm.print_work_counts());assert.equal(work.edits_applied,1);assert.equal(work.edits_reused,400);assert.equal(work.plan_encodes,encodes);
  const cold=x.create();try{const expected=JSON.parse(cold.print_plan_lazy(JSON.stringify(base),JSON.stringify(makePrintEdits(base,branch,base,[],true)),g,t,0));assert.equal(JSON.stringify(r.plan),JSON.stringify(expected.plan));assert.deepEqual(r.dropped,expected.dropped);}finally{cold.free();}
  const memory=JSON.parse(s.memory_report());assert.ok(memory.print_replay>0);assert.ok(memory.print_replay<=memory.print_replay_budget);assert.equal(memory.print_replay_budget,32*1024*1024);
 }finally{s.free();}
});

test('worker prefix transport and JSON encode only new immutable edits; mutable same-count replacements remain exact',()=>{
 const sender=new PrintInputTransport(),receiver=new WorkerPrintInputs(),json=new PrintRequestJson(),history=new StripHistory();
 const plan={strips:[],params:{printed:'fixed'}},key={area:'invented',grains_hash:'invented',split:0};
 history.load(Array.from({length:400},(_,i)=>({op:'label',strip:key,text:`Invented ${i}`})));
 const frozen=Object.freeze({version:3,params:plan.params,um_per_mm:7,edits:history.edits,anchors:[],base_plan:plan});
 const copied=projectPrintRecipe({print_sheets:frozen});assert.equal(JSON.stringify(copied.print_sheets),JSON.stringify(frozen));
 assert.notEqual(copied.print_sheets.edits,history.edits);assert.equal(copied.print_sheets.edits[399],history.edits[399]);

 const send=()=>{
  const input={plan,edits:{version:3,params:plan.params,um_per_mm:7,edits:history.edits.map(snapshotPrintEdit),anchors:[],base_plan:plan}};
  const p=sender.prepare('printPlanRender',input),wire=structuredClone({args:p.args,reuse:p.reuse});p.commit();
  const args=receiver.receive('printPlanRender',wire.args,wire.reuse);
  assert.equal(json.plan(args.plan),JSON.stringify(input.plan));assert.equal(json.recipe(args.edits),JSON.stringify(input.edits));return {p,args};
 };
 send();let count=json.work.edits;history.push({op:'label',strip:key,text:'Invented append'});
 let {p}=send();assert.equal(p.args.edits.edits.length,1);assert.equal(json.work.edits-count,1);
 count=json.work.edits;history.undo();send();assert.equal(json.work.edits,count);history.redo();send();assert.equal(json.work.edits,count+1,'redo suffix crosses again but retained prefix does not');
 history.undo();history.push({op:'label',strip:key,text:'Invented different branch'});send();
 history.edits[history.edits.length-1]=snapshotPrintEdit({op:'label',strip:key,text:'Invented replacement in same array'});
 assert.equal(send().p.args.edits.edits.length,1,'prefix identity survives neither an in-place array replacement nor different content');
 const mutable={op:'label',strip:{...key},text:'Invented mutable'};const first=snapshotPrintEdit(mutable);assert.equal(snapshotPrintEdit(mutable),first,'unchanged mutable sources reuse normalized contents without encoding');mutable.text='Invented changed';assert.notEqual(snapshotPrintEdit(mutable).text,first.text);
 const changed=snapshotPrintEdit(mutable);mutable.strip.area='Invented changed area';assert.notEqual(snapshotPrintEdit(mutable),changed,'nested changes invalidate the snapshot');assert.equal(mutable.text,'Invented changed','the caller remains mutable');
 assert.ok(Object.isFrozen(first));assert.ok(Object.isFrozen(first.strip));
 const bad=new WorkerPrintInputs();assert.throws(()=>bad.receive('printPlanRender',{edits:{edits:[]}},['edits.edits:400']),/predecessor/);
});

function output(s,r){
 s.print_task(r.job_id,'accept',0);
 const screens=r.pages.map((_,p)=>s.print_task(r.job_id,'screen',p));
 for(let p=0;p<r.pages.length;p++)s.print_task(r.job_id,'quality',p);
 const full=s.print_task(r.job_id,'full',0),summary=s.print_task(r.job_id,'summary',0);
 s.print_task(r.job_id,'pdf_begin',0);for(let p=0;p<r.pages.length;p++)s.print_task(r.job_id,'pdf_prepare',p);for(let p=0;p<r.pages.length;p++)s.print_task(r.job_id,'pdf_page',p);
 return {plan:JSON.stringify(r.plan),dropped:JSON.stringify(r.dropped),screens,full,summary,pdf:s.print_task(r.job_id,'pdf_finish',0)};
}
test('seeded append/undo/redo/branch, refusals, design/metadata/tone/grain/parameter changes and page removal equal full cold replay bytes',()=>{
 const x=setup(true),{session:s,base}=x;let edits=[],future=[],plan=base,g=x.g,t=x.t;
 let seed=0x950a71e;const random=n=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)%n;};
 const snapshot=JSON.stringify(x.project);const counts=new Set();let refused=0,removed=false;
 try{
  for(let step=0;step<45;step++){
   const op=step<15?step:random(15);counts.add(op);
   const strip=base.strips[0],band=strip.bands[0];
   if(op===0){edits=[...edits,{op:'label',strip:strip.key,text:`Invented ${step}`}];future=[];}
   if(op===1 && edits.length){future.push(edits.at(-1));edits=edits.slice(0,-1);}
   if(op===2 && future.length)edits=[...edits,future.pop()];
   if(op===3){edits=[...edits.slice(0,-1),{op:'label',strip:strip.key,text:`Invented branch ${step}`}];future=[];}
   if(op===4)edits=[...edits,{op:'crop',band:band.key,mosaic_rect_um:[0,0,0,0]}];
   if(op===5)plan={...plan,params:{...plan.params,print_items:{...x.project.print_items,added:[{id:'added.invented',kind:'text',scope:'all',x:20,y:100,w:80,h:20,runs:[{text:`Invented design ${step}`}]}]}}};
   if(op===6)plan={...plan,meta:{...plan.meta,comment:`Invented metadata ${step}`}};
   if(op===7)t=JSON.stringify({...x.ui.tone,a0:{...x.ui.tone.a0,gamma:1+step/100}});
   if(op===8)edits=[...edits,{op:'add_sheet',at:1},{op:'remove_sheet',sheet:1}];
   if(op===9)edits=[...edits,{op:'hide',strip:strip.key},{op:'show',strip:strip.key}];
   if(op===10){const gs=structuredClone(x.ui.grains),grain=gs.a0.find(g=>!g.artifact);grain.number=step+90;grain.centroid_um[0]+=.1;grain.bbox_um[0]+=.1;grain.bbox_um[2]+=.1;grain.polygon_um=grain.polygon_um.map(([x,y])=>[x+.1,y]);g=JSON.stringify(gs);}
   if(op===11)plan={...plan,params:{...plan.params,title:`Invented title ${step}`,pad_um:plan.params.pad_um+.1}};
   if(op===12)edits=[...edits,{op:'arrange'}];
   if(op===13)edits=[...edits,{op:'move',strip:strip.key,sheet:0,origin_mm:strip.origin_mm}];
   if(op===14)edits=[...edits,{op:'lock',target:{strips:[strip.key]},locked:false}];
   const recipe=makePrintEdits(plan,edits,base,[],true),args=[JSON.stringify(plan),JSON.stringify(recipe),g,t,0];
   const warm=JSON.parse(s.print_plan_lazy(...args)),cold=x.create();
   try{
    const fresh=JSON.parse(cold.print_plan_lazy(...args));refused+=warm.dropped?.length??0;removed ||= (warm.plan.edit_summary?.sheets_removed??0)>0;
    assert.deepEqual(output(s,warm),output(cold,fresh),`step ${step}, op ${op}`);
    assert.equal(JSON.stringify(makePrintEdits(plan,edits,warm.plan,recipe.anchors,true)),JSON.stringify(makePrintEdits(plan,edits,fresh.plan,recipe.anchors,true)),`anchors/history ${step}`);
   }finally{cold.free();}
  }
  assert.ok(refused>0);assert.ok(removed);assert.equal(counts.size,15);assert.equal(JSON.stringify(x.project),snapshot);
 }finally{s.free();}
});
