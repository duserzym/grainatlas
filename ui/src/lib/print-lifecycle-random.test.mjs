import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PrintJobs} from './core/print-jobs.ts';
import {CoreWorkQueue} from './core/work-queue.ts';
import {printSpeedMount} from './print-speed-mount.ts';
import {makePrintEdits} from './strip-edit.ts';
const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
import * as wasm from './core/pkg/grainatlas.js';
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});

test('seeded 300-step real-wasm lifecycle: idle retirement, edits, undo, repack, pages, scale, zoom and late identical loads',{timeout:300000},async t=>{
 const seed=0x50a71e;let state=seed;const random=n=>{state^=state<<13;state^=state>>>17;state^=state<<5;return (state>>>0)%n;};
 const project=printSpeedMount(JSON.parse(wasm.default_params())),ui=project.grainatlas_ui,original=JSON.stringify(project);
 const session=new wasm.Session('Invented randomized lifecycle'),jobs=new PrintJobs(),queue=new CoreWorkQueue();
 session.load_project(original);
 const grains=JSON.stringify(ui.grains),tones=JSON.stringify(ui.tone),params={...printFileParams(defaultPrintSheet(project),'Invented'),printed:'fixed'};
 let base,edits=[],redo=[],current,page=0,restores=0,retired=0;const counts={},loaded=new Set();
 const invoke=(id,action,p,signal)=>queue.run(async()=>session.print_task(id,action,p),false,undefined,signal);
 const idle=(id,action,p,signal,foreground)=>queue.run(async()=>session.print_task(id,action,p),!foreground && action!=='accept',undefined,signal);
 const render=(snapshot,items)=>{
  const plan=items===undefined?base:{...base,params:{...base.params,print_items:items}};
  const r=JSON.parse(base?session.print_plan_lazy(JSON.stringify(plan),JSON.stringify(makePrintEdits(plan,snapshot,plan,[],true)),grains,tones,page):session.print_sheets_lazy(JSON.stringify(params),grains,tones,'',page));
  if(!base)base=r.plan;
  return jobs.remember(r,async local=>{restores++;return render(snapshot,local);});
 };
 const replace=async next=>{
  const old=current,r=render(next);
  if(r.dropped?.length){await jobs.task(r.job_id,'cancel',invoke);return;}
  await jobs.task(r.job_id,'accept',invoke);current=r;edits=next;page=Math.min(page,r.pages.length-1);
  if(old)await jobs.task(old.job_id,'cancel',invoke);
 };
 try {
  await replace([]);assert.equal(current.pages.length,33);
  for(let step=0;step<300;step++) {
   const release=queue.reserveForeground(),controller=new AbortController();
   const id=current.job_id;
   const late=Array.from({length:1+random(3)},()=>jobs.task(id,random(2)?'screen':'notices',idle,random(current.pages.length),controller.signal));
   const outcomes=Promise.allSettled(late);
   const op=random(12);counts[op]=(counts[op]??0)+1;
   if(op===0){redo=[];await replace([...edits,{op:'lock',target:{strips:[current.plan.strips[0].key]},locked:!!random(2)}]);}
   if(op===1 && edits.length){redo.push(edits.at(-1));await replace(edits.slice(0,-1));}
   if(op===2 && redo.length)await replace([...edits,redo.pop()]);
   if(op===3)await replace([...edits,{op:'repack'}]);
   if(op===4)await replace([...edits,{op:'add_sheet',at:current.pages.length}]);
   if(op===5 && current.pages.length>33)await replace([...edits,{op:'remove_sheet',sheet:current.pages.length-1}]);
   if(op===6){page=random(current.pages.length);await jobs.task(current.job_id,'screen',invoke,page);}
   if(op===7){await jobs.task(current.job_id,'screen',invoke,page);if(loaded.has('a0'))await jobs.task(current.job_id,'sharp:3200',invoke,0);}
   if(op===8){const area=project.areas[random(6)],m=area.mosaic;await queue.run(async()=>session.load_bundle_area(area.id,m.w,m.h,new Uint8Array(m.w*m.h).fill(127)));loaded.add(area.id);}
   if(op===9){await queue.run(async()=>session.print_task(jobs.id(current.job_id),'cancel',0));await jobs.task(current.job_id,'screen',invoke,page);}
   if(op===10)await replace([...edits,{op:'scale_section',strips:[current.plan.strips[0].key],um_per_mm:6+random(3)}]);
   if(op===11)await replace([...edits,{op:'rerun'}]);
   if(random(2))controller.abort();
   release();
   for(const result of await outcomes)if(result.status==='rejected'){assert.equal(result.reason.name,'AbortError',`step ${step}: ${result.reason}`);retired++;}
   // Every subsequent visible request starts clean, regardless of idle order.
   await jobs.task(current.job_id,'screen',invoke,page);
  }
  assert.equal(JSON.stringify(project),original);
  assert.ok(restores>0);assert.ok(retired>0);
  for(let op=0;op<12;op++)assert.ok(counts[op]);
  t.diagnostic(JSON.stringify({seed,steps:300,restores,quiet_aborts:retired,counts}));
 }finally{jobs.clear();session.free();}
});

test('queue retirement removes waiting work and suppresses an active late error without blocking the next action',async()=>{
 const queue=new CoreWorkQueue(),jobs=new PrintJobs(),calls=[];
 jobs.remember({job_id:1,pages:[]},async()=>{throw Error('retired work must never restore');});
 const release=queue.reserveForeground();
 const call=(id,action,page,signal)=>queue.run(async()=>{calls.push(action);return new Uint8Array();},action==='screen',undefined,signal);
 const idle=jobs.task(1,'screen',call),done=assert.rejects(idle,{name:'AbortError'});
 await jobs.task(1,'cancel',call);release();await done;
 assert.deepEqual(calls,['cancel']);await assert.rejects(jobs.task(1,'summary',call),{name:'AbortError'});
 const controller=new AbortController();let fail;
 const late=queue.run(()=>new Promise((_,reject)=>fail=reject),false,undefined,controller.signal);
 const caught=assert.rejects(late,{name:'AbortError'});await Promise.resolve();controller.abort();fail(Error('invalid: print job replaced; make sheets again'));await caught;
 assert.equal(await queue.run(async()=>17),17);
});
