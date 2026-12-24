import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
import {PrintJobs,restoredPrintItems} from './core/print-jobs.ts';
import {printSpeedMount} from './print-speed-mount.ts';
const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
import {initSync,Session,default_params} from './core/pkg/grainatlas.js';
initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
test('real wasm restores a displayed job and its local item design after source reload, without changing the recipe or output',async()=>{
 const project=printSpeedMount(JSON.parse(default_params()));project.areas=project.areas.slice(0,1);
 const ui=project.grainatlas_ui,grains={a0:ui.grains.a0.slice(0,3)},tone={a0:ui.tone.a0},session=new Session('Invented recovery'),jobs=new PrintJobs();
 project.areas[0].mosaic={...project.areas[0].mosaic,w:1600,h:500};
 project.grainatlas_ui={...ui,grains,spots:[]};
 const raw=JSON.stringify(project),params={...printFileParams(defaultPrintSheet(project),'Invented'),printed:'2026-01-01 00:00 UTC'},before=JSON.stringify({project,grains,tone});
 const load=()=>{session.load_project(raw);session.load_bundle_area('a0',1600,500,new Uint8Array(800000).fill(127));};
 const call=async(id,action,page)=>session.print_task(id,action,page);
 const render=async(items)=>jobs.remember(JSON.parse(session.print_sheets_lazy(JSON.stringify(items===undefined?params:{...params,print_items:items}),JSON.stringify(grains),JSON.stringify(tone),'',0)),render);
 try {
  load();const result=await render();await jobs.task(result.job_id,'accept',call);
  const design={version:1,template:'strip',all:{'mount.name':{hidden:true}},sheets:{},added:[]};
  await jobs.items(design,async()=>JSON.parse(session.print_page_items('',JSON.stringify(design),1)),id=>jobs.task(id,'accept',call));
  const screen=await jobs.task(result.job_id,'screen',call);
  for(let page=0;page<result.pages.length;page++)await jobs.task(result.job_id,'quality',call,page);
  const full=await jobs.task(result.job_id,'full',call),summary=await jobs.task(result.job_id,'summary',call);
  const pdf=async(reload=false)=>{
   await jobs.task(result.job_id,'pdf_begin',call);
   for(let page=0;page<result.pages.length;page++)await jobs.task(result.job_id,'pdf_prepare',call,page);
   if(reload)load();
   for(let page=0;page<result.pages.length;page++)await jobs.task(result.job_id,'pdf_page',call,page);
   return jobs.task(result.job_id,'pdf_finish',call);
  };
  const expectedPdf=await pdf();assert.equal(hash(await pdf(true)),hash(expectedPdf));
  load();
  assert.equal(hash(await jobs.task(result.job_id,'screen',call)),hash(screen));
  assert.equal(hash(await jobs.task(result.job_id,'full',call)),hash(full));
  assert.equal(hash(await jobs.task(result.job_id,'summary',call)),hash(summary));
  load();
  const pages=await jobs.task(result.job_id,'full',async(id,action,page)=>{
   const bytes=session.print_task(id,action,page);
   return action==='full'?JSON.parse(new TextDecoder().decode(bytes)).pages:[];
  });
  assert.equal(JSON.stringify(pages),JSON.stringify(JSON.parse(new TextDecoder().decode(full)).pages),'recovery keeps the worker-parsed page transport');
  load();
  const measured=await jobs.items(design,async()=>JSON.parse(session.print_page_items('',JSON.stringify(design),1)),id=>jobs.task(id,'accept',call));
  assert.ok(measured.items.length);assert.equal(hash(await jobs.task(result.job_id,'screen',call)),hash(screen));
  assert.equal(JSON.stringify({project,grains,tone}),before);
 }finally{session.free();}
});
test('one recovery serves concurrent requests; cancellation during replay cannot revive or accept a closed job',async()=>{
 const jobs=new PrintJobs(),writes=[],missing=()=>{throw Error('invalid: print job replaced; make sheets again');};let finish;
 const restore=()=>new Promise(resolve=>finish=()=>resolve(jobs.remember({job_id:2,pages:[]},restore)));
 jobs.remember({job_id:1,pages:[]},restore);
 const call=async(id,action)=>{writes.push([id,action]);if(id===1 && action!=='cancel')missing();return new Uint8Array();};
 const a=jobs.task(1,'screen',call),b=jobs.task(1,'summary',call);
 const doneA=assert.rejects(a,/closed/),doneB=assert.rejects(b,/closed/);await Promise.resolve();await Promise.resolve();
 await jobs.task(1,'cancel',call);finish();await Promise.all([doneA,doneB]);
 assert.equal(writes.filter(([,action])=>action==='accept').length,0);assert.ok(writes.some(([id,action])=>id===2 && action==='cancel'));
});
test('worker restart may reuse the old numeric id; accepted recipes and independent errors stay intact',async()=>{
 const jobs=new PrintJobs();let restores=0,alive=true;
 const restore=async()=>{restores++;alive=true;return jobs.remember({job_id:1,pages:[]},restore);};
 const call=async(_id,action)=>{if(!alive)throw Error('invalid: print job replaced; make sheets again');if(action==='bad')throw Error('invalid sheet index');return new Uint8Array([7]);};
 await restore();await jobs.task(1,'accept',call);jobs.lost();alive=false;
 assert.deepEqual(await jobs.task(1,'screen',call),new Uint8Array([7]));assert.equal(restores,2);
 await assert.rejects(jobs.task(1,'bad',call),/invalid sheet index/);assert.equal(restores,2);
});
test('restoration overlays items throughout a replay envelope without mutating its saved bytes',()=>{
 const input={params:{print_items:{old:true}},base_plan:{params:{print_items:{old:true}}},edits:[]},before=JSON.stringify(input),items={all:{},sheets:{},added:[]};
 const value=restoredPrintItems(input,items);assert.equal(value.params.print_items,items);assert.equal(value.base_plan.params.print_items,items);assert.equal(JSON.stringify(input),before);
 assert.equal(restoredPrintItems(input,undefined),input);assert.equal(restoredPrintItems([],items).length,0);
});

test('a failed restoration is bounded and the next action starts a fresh restoration',async()=>{
 const jobs=new PrintJobs();let restores=0,alive=false;
 const restore=async()=>{if(++restores===1)throw Error('Invented restore failure');alive=true;return jobs.remember({job_id:2,pages:[]},restore);};
 jobs.remember({job_id:1,pages:[]},restore);
 const call=async(id,action)=>{if(!alive || id===1)throw Error('invalid: print job replaced; make sheets again');return new Uint8Array([7]);};
 await assert.rejects(jobs.task(1,'screen',call),/could not be restored/);
 assert.deepEqual(await jobs.task(1,'summary',call),new Uint8Array([7]));assert.equal(restores,2);
});

test('ARR1: recovery keeps historical dropped edits exactly and rejects changed refusals',async()=>{
 const historical=[{index:2,reason:'Invented historical refusal'}];
 for(const dropped of [historical,[],[...historical,{index:3,reason:'Invented new refusal'}],[{index:2,reason:'Invented changed refusal'}]]){
  const jobs=new PrintJobs(),calls=[];
  const restore=async()=>({job_id:2,pages:[],dropped:structuredClone(dropped)});
  jobs.remember({job_id:1,pages:[],dropped:historical},restore);
  const call=async(id,action)=>{calls.push([id,action]);if(id===1)throw Error('invalid: print job replaced; make sheets again');return new Uint8Array([7]);};
  if(dropped===historical){
   assert.deepEqual(await jobs.task(1,'screen',call),new Uint8Array([7]));
   assert.ok(calls.some(([id,action])=>id===2 && action==='accept'));
  }else{
   await assert.rejects(jobs.task(1,'screen',call),/could not be restored/);
   assert.ok(calls.some(([id,action])=>id===2 && action==='cancel'));
   assert.ok(!calls.some(([,action])=>action==='accept'));
  }
 }
});
