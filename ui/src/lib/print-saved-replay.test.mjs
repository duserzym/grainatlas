import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {printBrowserFixture} from '../../../scripts/perf/print-browser-fixture.mjs';
import {PrintRequestJson} from './core/print-transport.ts';
const {PrintFrameMerge}=await import('./print-cache.ts');
const {PrintOpening}=await import('./print-opening.ts');
const {PrintJobs}=await import('./core/print-jobs.ts');
const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
const {makePrintEdits,readPrintEdits,StripHistory}=await import('./strip-edit.ts');
const {presentedPrintEdits,presentedPrintPlan,printPresentationParams,printPresentationReason,printCutMatches}=await import('./print-presentation.ts');
const {spotDisplay,readLabelOptions}=await import('./print-labels.ts');
const {readItems}=await import('./page-items/model.ts');
const {printProject,printProjectJson}=await import('./print-project.ts');
const {freshPrintPage}=await import('./print-oracle-engine.ts');
const {canonicalPrintPage}=await import('./print-page-canonical.ts');
import * as wasm from './core/pkg/grainatlas.js';
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
const source=readFileSync(new URL('../screens/Layout.svelte',import.meta.url),'utf8');
const section=(text,start,end)=>{const a=text.indexOf(start),b=text.indexOf(end,a);assert.ok(a>=0&&b>a,start);return text.slice(a,b);};
// Run the production opening control flow. Only unrelated pixel preflight and
// screen publication are stubbed; planning, replay, history and jobs are real.
const openingCode=section(source,'  async function generateSheets()', '  function outputAreaIds()')
 .replace("const { liveIdle } = await import('../lib/actions');",'const liveIdle=async()=>{};');
const harness=ts.transpileModule(`
 export function opening(app,core,warm=null,previous=null) {
  const Date=class extends globalThis.Date {constructor(){super('2026-12-23T12:00:00.000Z');}};
  const $state={snapshot:v=>v},sheet=printFileParams(defaultPrintSheet(app.project),app.project.package.name);
  const presentationReason='',itemEnginePending=false,stale=false,params={},spotText='15,20,25,30,35,50',style='sheets',sheetMode='grains',stitchedIds=[],destroyed=false;
  let plannedWith='';const planningKey=()=> 'planning';
  const fingerprint=()=> 'accepted',controls=()=>({}),geometryKey=()=> 'geometry';
  const opening=new PrintOpening(),history=new StripHistory(),printUiWork={plans:0,installedPages:0};
  const printAhead=()=>({join:async()=>null}),takeWarmOpening=async()=>warm,preparationKey=()=>'',publishedPrintTones=()=>app.tone,preparePublishedPrintTones=async()=>{};
  const PrintTiming=class {step(){} finish(){}},stopOpening=()=>{},printProject=()=>({});
  const screen=null;let screenRetry=0;
  let displayRequest=0,regenerateRequested=false,result=null,sheets=null,whole=null,automaticPlan=previous,warmedScreen=null,pageIdx=0,madeWith='',madeControls,renderedDisplay,renderedGeometry,savedDrops=[],refusedDrops=[];
  const displayKey=()=> 'display',showSheets=r=>{sheets=result=r;core.printTask(r.job_id,'accept');},beginQuality=()=>{},replacePages=()=>{};
  ${openingCode}
  return {run:generateSheets,history,get result(){return result;},get base(){return automaticPlan;},get error(){return opening.error;},get drops(){return savedDrops;}};
 }
`,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
const createOpening=new Function('PrintOpening','StripHistory','defaultPrintSheet','printFileParams','readPrintEdits','spotDisplay','readItems','printProjectJson','presentedPrintEdits','presentedPrintPlan','printPresentationParams','printPresentationReason','printCutMatches',harness.replace('export function opening','function opening')+'\nreturn opening;')(PrintOpening,StripHistory,defaultPrintSheet,printFileParams,readPrintEdits,spotDisplay,readItems,printProjectJson,presentedPrintEdits,presentedPrintPlan,printPresentationParams,printPresentationReason,printCutMatches);
const worker=readFileSync(new URL('./core/worker.ts',import.meta.url),'utf8');
const operation=(name,session)=>{const line=worker.split('\n').find(line=>line.startsWith(`  ${name}:`));return new Function('s','printGrains','printJson',`return (${line.trim().slice(name.length+2).replace(/,$/,'')});`)(()=>session,{map:JSON.stringify},new PrintRequestJson());};
function engine(project,pixels) {
 const session=new wasm.Session('Invented saved replay'),frames=new PrintFrameMerge(),jobs=new PrintJobs(),calls=[],plans=[];
 session.load_project(JSON.stringify(project));for(const a of project.areas)session.load_bundle_area(a.id,1600,2400,pixels);
 const render=operation('printPlanRender',session),sheets=operation('printSheets',session);
 const core={loadProject:async text=>session.load_project(text),sheetMeta:async()=>JSON.parse(session.sheet_meta()),
  printSheets:async(params,grains,tone,edits,page)=>{plans.push(params);return frames.accept(sheets({params,grains,tone,edits,page}));},
  printPlanRender:async(plan,edits,grains,tone,page)=>{
   calls.push({plan,edits});const r=frames.accept(render({plan,edits,grains,tone,page,frameBase:0}));
   return jobs.remember(r,()=>core.printPlanRender(plan,edits,grains,tone,page));
  },printTask:async(id,action,page=0)=>action==='accept'?session.print_task(id,action,page):jobs.task(id,action,(id,action,p)=>Promise.resolve(session.print_task(id,action,p)),page)};
 return {session,core,calls,plans,jobs,close(){jobs.clear();session.free();}};
}
function fixture() {
 const f=printBrowserFixture(),project=f.project;
 project.print_items={version:1,template:'strip',all:{},sheets:{},added:[]};
 return {...f,project};
}
async function savedFixture() {
 const f=fixture(),h=engine(f.project,f.pixels),ui=f.project.grainatlas_ui;
 try {
  const p={...printFileParams(defaultPrintSheet(f.project),f.project.package.name),printed:'2000-01-01 00:00 UTC',um_per_mm:4};
  const first=await h.core.printSheets(p,ui.grains,ui.tone,undefined,0),base=spotDisplay(first.plan,true,ui.spots,readLabelOptions(ui));
  assert.ok(base.strips.length>=2);
  const band=base.strips[1].bands[0],rect=band.mosaic_rect_um;
  const edits=[{op:'hide',strip:base.strips[0].key},{op:'crop',band:band.key,mosaic_rect_um:[rect[0]+1,rect[1],rect[2],rect[3]]},
   {op:'label',strip:base.strips[1].key,text:'Invented saved label'}, {op:'add_sheet',at:base.sheet_bodies.length},{op:'remove_sheet',sheet:base.sheet_bodies.length}];
  const recipe=makePrintEdits(base,edits,base,[],true),r=await h.core.printPlanRender(base,recipe,ui.grains,ui.tone,0);
  assert.deepEqual(r.dropped??[],[]);assert.equal(r.plan.strips.filter(s=>s.hidden).length,1);
  f.project.print_sheets=makePrintEdits(base,edits,r.plan,recipe.anchors,true);
  return {...f,base};
 } finally {h.close();}
}
const warmSource=readFileSync(new URL('../components/PrintAhead.svelte',import.meta.url),'utf8');
const warmCode=section(warmSource,'        const p={','        const preview=');
const prepareWarm=new Function('core','params','grains','preparedTone','state','spotDisplay','readPrintEdits','presentedPrintEdits','presentedPrintPlan',`return (async()=>{const $state={snapshot:v=>v},signal=new AbortController().signal;${warmCode}\nreturn {core,base,result,screen:{release(){}}};})();`);
async function capture(h,r) {
 const screens=[];for(let page=0;page<r.pages.length;page++)screens.push(new TextDecoder().decode(h.session.print_task(r.job_id,'screen',page)));
 for(let page=0;page<r.pages.length;page++)h.session.print_task(r.job_id,'quality',page);
 const full=JSON.parse(new TextDecoder().decode(h.session.print_task(r.job_id,'full',0)));
 return {plan:r.plan,screens,export:full.pages,registration:full.registration,hidden:r.plan.strips.filter(s=>s.hidden),summary:r.plan.edit_summary};
}
for(const scenario of ['warm minute change','reopen','tone change','template change','metadata change','job loss recovery'])test(`real wasm saved hidden/cropped/labelled strip and removed page: ${scenario}`,async()=>{
 const f=await savedFixture(),project=structuredClone(f.project),ui=project.grainatlas_ui;
 if(scenario==='tone change')ui.tone.a={...ui.tone.a,gamma:1.2};
 if(scenario==='template change')project.print_items={...project.print_items,template:'header'};
 if(scenario==='metadata change')project.sample_metadata={[project.areas[0].sample]:{description:'Invented changed metadata'}};
 const frozen=JSON.stringify(project),h=engine(project,f.pixels),cold=engine(project,f.pixels);
 const app={project,core:Promise.resolve(h.core),spots:ui.spots,printLabels:readLabelOptions(ui),grains:ui.grains,tone:ui.tone,readOnly:false,busy:false,dirty:false,pkg:null};
 try {
  const params=printFileParams(defaultPrintSheet(project),project.package.name);
  const warm=scenario==='warm minute change'?await prepareWarm(h.core,params,ui.grains,ui.tone,app,spotDisplay,readPrintEdits,presentedPrintEdits,presentedPrintPlan):null;
  if(warm){warm.result.plan.params.printed='2000-01-01 00:00 UTC';warm.base={...warm.base,params:{...warm.base.params,printed:'2000-01-01 00:00 UTC'}};}
  const current=createOpening(app,h.core,warm,['tone change','template change'].includes(scenario)?f.base:null);
  await current.run();assert.equal(current.error,'');assert.ok(current.result);
  const expected=createOpening({...app,core:Promise.resolve(cold.core)},cold.core);await expected.run();assert.equal(expected.error,'');
  assert.deepEqual(current.drops??[],[]);assert.deepEqual(current.history.edits,project.print_sheets.edits);assert.deepEqual(current.history,expected.history);
  assert.deepEqual(await capture(h,current.result),await capture(cold,expected.result));
  for(const call of h.calls){assert.ok(!call.plan.edit_summary);assert.ok(call.plan.strips.every(s=>!s.hidden),'engine only accepts automatic bases');}
  if(scenario==='job loss recovery'){
   const before=await h.core.printTask(current.result.job_id,'screen',0);h.session.print_task(current.result.job_id,'cancel',0);
   assert.deepEqual(await h.core.printTask(current.result.job_id,'screen',0),before);
  }
  assert.equal(app.dirty,false);assert.equal(JSON.stringify(project),frozen,'opening never writes the project or history');
 }finally{h.close();cold.close();}
});
test('independent real-wasm oracle follows saved edits, including hidden strips and removed pages',async()=>{
 const f=await savedFixture(),h=engine(f.project,f.pixels),ui=f.project.grainatlas_ui;
 try{
  const app={project:f.project,core:Promise.resolve(h.core),spots:ui.spots,printLabels:readLabelOptions(ui),grains:ui.grains,tone:ui.tone,readOnly:false,busy:false,dirty:false};
  const opened=createOpening(app,h.core);await opened.run();assert.equal(opened.error,'');
  const actual=JSON.parse(new TextDecoder().decode(h.session.print_task(opened.result.job_id,'screen',0)));
  const expected=freshPrintPage(wasm,{project:f.project,automaticPlan:opened.base,style:'sheets',grains:ui.grains,tone:ui.tone,page:0});
  assert.equal(canonicalPrintPage(actual.svg),canonicalPrintPage(expected.svg));assert.deepEqual(actual.items,expected.items);
 }finally{h.close();}
});
test('real wasm StripEditor replay and item-design render use the original base with the complete hidden-strip recipe',async()=>{
 const f=await savedFixture(),h=engine(f.project,f.pixels),ui=f.project.grainatlas_ui;
 const {withItems}=await import('./page-items/adapter.ts');
 try{
  const recipe=f.project.print_sheets,result=await h.core.printPlanRender(f.base,recipe,ui.grains,ui.tone,0);
  const app={project:f.project,core:Promise.resolve(h.core),spots:ui.spots,printLabels:readLabelOptions(ui),grains:ui.grains,tone:ui.tone,run:async(_name,work)=>work()};
  const editor=readFileSync(new URL('../components/StripEditor.svelte',import.meta.url),'utf8');
  const body=section(editor,'  async function replay(', '  async function restore(');
  const callback=section(editor,'      const render=(edits:', '      let edits=history.edits');
  const js=ts.transpileModule(`return (async()=>{const $state={snapshot:v=>v},placement=true,editorState={arrange:false},lazyFrames=true,page=0,disposed=false,stored=readPrintEdits(app.project.print_sheets),renderJob=(_core,request)=>request;${body}\n${callback}\nreturn {replay,render};})();`,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
  const model=await new Function('app','core','base','result','readPrintEdits','readItems','makePrintEdits','withItems',js)(app,h.core,f.base,result,readPrintEdits,readItems,makePrintEdits,withItems);
  const before=JSON.stringify(f.project),replayed=await model.replay(recipe.edits),items=await model.render(recipe.edits,{...f.project.print_items,template:'header'});
  for(const value of [replayed,items]){
   assert.equal(value.dropped?.length??0,0);assert.deepEqual(value.plan.edit_summary,result.plan.edit_summary);
   assert.deepEqual(value.plan.strips.filter(s=>s.hidden),result.plan.strips.filter(s=>s.hidden));
   assert.equal(value.plan.strips.find(s=>s.label==='Invented saved label')?.label,'Invented saved label');
  }
  for(const input of h.calls){assert.ok(input.plan.strips.every(s=>!s.hidden));assert.ok(!input.plan.edit_summary);assert.equal(input.edits.version,3);assert.deepEqual(input.edits.edits,recipe.edits);}
  assert.equal(JSON.stringify(f.project),before);
  assert.throws(()=>h.session.print_plan_lazy(JSON.stringify({...result.plan,edit_summary:undefined}),'[]',JSON.stringify(ui.grains),JSON.stringify(ui.tone),0),/invalid plan or source grains changed/,'the hidden-strip validator stays strict');
 }finally{h.close();}
});
test('real wasm hidden-strip totals agree for materialised/deferred screens and item-only measurement',async()=>{
 const f=await savedFixture(),s=new wasm.Session('Invented hidden totals'),ui=f.project.grainatlas_ui;
 s.load_project(JSON.stringify(f.project));
 const edits=[...f.project.print_sheets.edits,{op:'add_sheet',at:f.base.sheet_bodies.length}],recipe=makePrintEdits(f.base,edits,f.base,f.project.print_sheets.anchors,true);
 const grains=JSON.stringify(ui.grains),tone=JSON.stringify(ui.tone),plan=JSON.stringify(f.base),input=JSON.stringify(recipe);
 const frame=r=>JSON.parse(new TextDecoder().decode(s.print_task(r.job_id,'screen',0)));
 try{
  const direct=JSON.parse(s.print_plan_lazy(plan,input,grains,tone,0)),materialised=frame(direct);
  const other=new wasm.Session('Invented deferred hidden totals');other.load_project(JSON.stringify(f.project));
  let deferred,visited;try{deferred=JSON.parse(other.print_plan_lazy(plan,input,grains,tone,1));visited=JSON.parse(new TextDecoder().decode(other.print_task(deferred.job_id,'screen',0)));}finally{other.free();}
  assert.equal(canonicalPrintPage(materialised.svg),canonicalPrintPage(visited.svg),'the same saved page cannot change its total when reached by navigation');
  const measured=JSON.parse(s.print_page_items(JSON.stringify(direct.plan),JSON.stringify(f.project.print_items),1));
  assert.deepEqual(measured.items,visited.items.items,'item-only measurement uses the same visible plan as print rendering');
  assert.deepEqual(direct.plan.strips.filter(s=>s.hidden),deferred.plan.strips.filter(s=>s.hidden),'screen measurement retains hidden bookkeeping');
 }finally{s.free();}
});

test('real wasm minute boundary makes one retime and no second plan, including a concurrent Make click',async()=>{
 const f=fixture();delete f.project.print_sheets;
 const h=engine(f.project,f.pixels),ui=f.project.grainatlas_ui;
 const app={project:f.project,core:Promise.resolve(h.core),spots:ui.spots,printLabels:readLabelOptions(ui),grains:ui.grains,tone:ui.tone,readOnly:false,busy:false,dirty:false};
 try{
  const warm=await prepareWarm(h.core,printFileParams(defaultPrintSheet(f.project),'Invented'),ui.grains,ui.tone,app,spotDisplay,readPrintEdits,presentedPrintEdits,presentedPrintPlan);
  warm.base.params.printed='2026-12-23 11:59 UTC';warm.result.plan.params.printed=warm.base.params.printed;
  const before=JSON.stringify(app.project),current=createOpening(app,h.core,warm);
  await Promise.all([current.run(),current.run()]);await current.run();
  assert.equal(current.error,'');assert.equal(h.plans.length,1,'printSheets is the only operation counted by __openingCalls');
  assert.equal(h.calls.length,1,'printPlanRender is the separate timestamp-only retime');
  assert.equal(current.base.params.printed,'2026-12-23 12:00 UTC');
  assert.deepEqual(current.base.strips,warm.base.strips);assert.equal(JSON.stringify(app.project),before);assert.equal(app.dirty,false);
 }finally{h.close();}
});
