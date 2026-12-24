import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {publication,flushPublication} from './print-publication.test-support.mjs';
import * as wasm from './core/pkg/grainatlas.js';
import {printSpeedMount} from './print-speed-mount.ts';
import {makePrintEdits} from './strip-edit.ts';
const {canonicalPrintPage}=await import('./print-page-canonical.ts');
const {freshPrintPage}=await import('./print-oracle-engine.ts');
const {PrintFrameMerge}=await import('./print-cache.ts');
const {PrintScreen}=await import('./print-screen.ts');
const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
wasm.initSync({module:readFileSync(process.env.OPS6_BASELINE_WASM??new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
test('the item editor waits for the labelled frame instead of measuring its placeholder',async()=>{
 const project=printSpeedMount(JSON.parse(wasm.default_params())),ui=project.grainatlas_ui,session=new wasm.Session('Invented pending frame');
 session.load_project(JSON.stringify(project));let calls=0;
 const core={printTask:async(id,action,page)=>session.print_task(id,action,page),printPageItems:async(plan,data,sheet)=>{calls++;return JSON.parse(session.print_page_items(JSON.stringify(plan),JSON.stringify(data??null),sheet));}};
 const r=JSON.parse(session.print_sheets_lazy(JSON.stringify(printFileParams(defaultPrintSheet(project),'Invented')),JSON.stringify(ui.grains),JSON.stringify(ui.tone),'',0));
 const screen=new PrintScreen(core,r.job_id,()=>{},r);screen.ready=async()=>{};const h=publication(r,screen,core);
 try{
  await h.settle();assert.equal(calls,0,'the current labelled reply already supplies the authoritative measured layer');
  await screen.show(r.pages[0],0,r.pages.length,()=>h.value.set(screen.display(r,0),screen));await h.settle();
  assert.equal(h.value.ready,true);assert.equal(h.value.note,'');assert.ok(calls<=1,'only default-design measurement is needed after the frame arrives');
  assert.equal(canonicalPrintPage(h.value.painted),canonicalPrintPage(freshPrintPage(wasm,{project,automaticPlan:r.plan,style:'sheets',grains:ui.grains,tone:ui.tone,page:0}).svg));
 }finally{h.close();screen.release();session.free();}
});
test('move, crop Enter and Strip label: the painted component agrees with a fresh engine, including the modern label limitation',async()=>{
 const project=printSpeedMount(JSON.parse(wasm.default_params())),ui=project.grainatlas_ui,session=new wasm.Session('Invented publication');session.load_project(JSON.stringify(project));
 const grains=JSON.stringify(ui.grains),tones=JSON.stringify(ui.tone),params=printFileParams(defaultPrintSheet(project),'Invented');
 const core={printTask:async(id,action,page)=>session.print_task(id,action,page),printPageItems:async(plan,data,sheet)=>JSON.parse(session.print_page_items(JSON.stringify(plan),JSON.stringify(data??null),sheet))};
 const merge=new PrintFrameMerge();
 let r=merge.accept(JSON.parse(session.print_sheets_lazy(JSON.stringify(params),grains,tones,'',0)));const base=r.plan;
 const owner=result=>{const screen=new PrintScreen(core,result.job_id,()=>{},result);screen.ready=async()=>{};return screen;};
 let screen=owner(r);await screen.complete(r.pages[0]);let h=publication(screen.display(r,0),screen,core);await flushPublication();
 try{
  const s=r.plan.strips[0],b=s.bands[0],edits=[];
  for(const op of [{op:'move',strip:s.key,sheet:s.sheet,origin_mm:[s.origin_mm[0],s.origin_mm[1]+1]},{op:'crop',band:b.key,mosaic_rect_um:[b.mosaic_rect_um[0]+10,...b.mosaic_rect_um.slice(1)]},{op:'label',strip:s.key,text:'Invented strip'}]){
   edits.push(op);r=merge.accept(JSON.parse(session.print_plan_lazy(JSON.stringify(base),JSON.stringify(makePrintEdits(base,edits,r.plan,[],true)),grains,tones,0)));assert.equal(r.dropped?.length??0,0);
   screen.release();screen=owner(r);h.value.set(screen.display(r,0),screen);await flushPublication();
   await screen.show(r.pages[0],0,r.pages.length,()=>h.value.set(screen.display(r,0),screen));await flushPublication();
   assert.equal(h.value.note,'');assert.equal(h.value.ready,true);
  }
  const freshPage=freshPrintPage(wasm,{project:{...project,print_sheets:makePrintEdits(base,edits,r.plan,[],true)},automaticPlan:base,style:'sheets',grains:ui.grains,tone:ui.tone,page:0});
  const shown=canonicalPrintPage(h.value.painted),expected=canonicalPrintPage(freshPage.svg);
  if(shown!==expected){let at=0;while(shown[at]===expected[at])at++;assert.fail(JSON.stringify({at,shown:shown.slice(at-160,at+250),fresh:expected.slice(at-160,at+250)}));}
  assert.equal(r.plan.strips[0].label,'Invented strip');
  assert.equal(freshPage.svg.includes('Invented strip'),false,'modern main output does not print Strip labels; it must not be invented by the screen');
 }finally{h.close();screen.release();session.free();}
});
