import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { render } from 'svelte/server';
import { compile, compileModule } from 'svelte/compiler';
import ts from 'typescript';
import '../../../scripts/perf/store-loader.mjs';
import { ImmutableGrainJson } from './core/transport.ts';
import { PrintRequestJson } from './core/print-transport.ts';
import { printBrowserFixture } from '../../../scripts/perf/print-browser-fixture.mjs';
const { current } = await import('./store.svelte.ts');
const { saveProject } = await import('./actions.ts');
const { openFromServer } = await import('./remote.ts');
const { setMode } = await import('./hosted-actions.ts');
const { appStorage } = await import('./app-storage.ts');
const { flushWrites } = await import('./deferred-writes.ts');
const { readDraft } = await import('./drafts.ts');
const { makePrintEdits, storePrintEdits, unplacedMessage, retainedSheetParameters } = await import('./strip-edit.ts');
const { withoutPrintLabelUI } = await import('./print-labels.ts');
import { initSync, Session } from './core/pkg/grainatlas.js';
initSync({ module: readFileSync(new URL('./core/pkg/grainatlas_bg.wasm', import.meta.url)) });

// Run Layout's real Make sheets action, with its real store and worker operations.
// Only DOM/URL preview installation is replaced. Pixel input is the e2e fixture.
const layout = readFileSync(new URL('../screens/Layout.svelte', import.meta.url), 'utf8');
const from = layout.indexOf('  let regenerateRequested = false;');
const to = layout.indexOf('  async function registration()', from);
const source = `
import { readPrintEdits,makePrintEdits, StripHistory } from '${new URL('./strip-edit.ts', import.meta.url).href}';
import { printProject,printProjectJson } from '${new URL('./print-project.ts', import.meta.url).href}';
import { PrintTiming,printUiWork } from '${new URL('./print-timings.ts', import.meta.url).href}';
import { PrintOpening } from '${new URL('./print-opening.ts', import.meta.url).href}';
import {printPlanningKey} from '${new URL('./print-planning.ts', import.meta.url).href}';
import {printFileParams} from '${new URL('./print-defaults.ts', import.meta.url).href}';
import {revision,printCache} from '${new URL('./print-cache.ts', import.meta.url).href}';
import { printAhead,preparationKey,takeWarmOpening } from '${new URL('./print-ahead.ts', import.meta.url).href}';
import {publishedPrintTones,preparePublishedPrintTones} from '${new URL('./published-print.ts', import.meta.url).href}';
import {requirePublishedAreas} from '${new URL('./published-pixels.ts', import.meta.url).href}';
import {presentedPrintEdits,presentedPrintPlan,printPresentationParams,printPresentationReason,printCutMatches} from '${new URL('./print-presentation.ts', import.meta.url).href}';
import {isSheetsStyle, spotDisplay } from '${new URL('./print-labels.ts', import.meta.url).href}';
export function createLayout(app, initial) {
  app.stitched??={};app.params??={};
  let plannedWith='';
  ${layout.slice(layout.indexOf('  function planningKey('),layout.indexOf('  let madeControls ='))}
  let screen=null,screenRetry=0,warmedScreen=null;let sheet=$state(initial), sheets, whole, result, automaticPlan, pending=false, stale=false, savedDrops=[], refusedDrops=[], pageIdx=0, madeWith='', madeControls, renderedDisplay='', renderedGeometry='';
  let sheetMode='grains',style='sheets',params={},orientation='auto',wholeScale='auto',grid=true,wholeArea='',pick={},editMode=false,editor={},urls=[],quality=null,modeTouched=false,compactEditing=false,editorPending=false,refreshPending=false,displayRequest=0,displayFailure='';const tick=async()=>{};
 const stitchedIds=['a'];let spotText='15,20,25,30,35,50',history=new StripHistory();
  const opening=new PrintOpening(), destroyed=false, stopOpening=()=>opening.cancel();
  const itemEnginePending=false;
  const presentationReason=()=>sheets?printPresentationReason(sheets.plan,sheet,style,app.project?.print_items):'';
  const controls=()=>({params,sheet,style,sheetMode,orientation,wholeScale,grid,wholeArea,spotText}), fingerprint=()=>app.testPrintFingerprint ?? '', geometryKey=()=>'', displayKey=()=>'';
  const showSheets=r=>{sheets=r;result=r;}, beginQuality=()=>{}, replacePages=()=>{};
  ${layout.slice(layout.indexOf('  function restoreCached()'),layout.indexOf('  restoreCached();'))}
  restoreCached();
  ${layout.slice(layout.indexOf('  async function refreshLabels()'),layout.indexOf('  $effect(',layout.indexOf('  async function refreshLabels()')))}
  ${layout.slice(from,to).replaceAll('!presentationReason','!presentationReason()').replace("import('../lib/actions')", `import('${new URL('./actions.ts', import.meta.url).href}')`)}
  return {generateSheets,async refresh(value){style=value;await refreshLabels();},get history(){return history;},get page(){return pageIdx;},setPage(value){pageIdx=value;},cache(){printCache.put(String(app.id),app.id,{fingerprint:fingerprint(),controls:controls(),sheets,whole,result,automaticPlan,plannedWith,history,savedDrops,pageIdx,editMode,editor,urls,quality,screen},1024);},setStyle(value){style=value;},setWrongPlan(plan){sheets={plan};},cancel:stopOpening,opening,setPreview(value){plannedWith=planningKey();screen=value;result={pages:['frame']};},get retries(){return screenRetry;},get result(){return result;},get base(){return automaticPlan;}};
}`;
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).outputText;
const compiled = compileModule(js, { filename: 'layout-refresh.svelte.ts', generate: 'client' }).js.code
  .replaceAll("'svelte/internal/client'", JSON.stringify(import.meta.resolve('svelte/internal/client')));
const { createLayout } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('server reopen and Edit keep new grains above a locked saved base and show the unplaced note', async t => {
  const app = current(), { project, pixels } = printBrowserFixture();
  let session = new Session('Synthetic');
  const atlas = JSON.parse(readFileSync(new URL('../../../target/print-edit-bundle/atlas.json', import.meta.url), 'utf8'));
  const server='https://layout-refresh.test', id=project.uuid, mount=project.upbdb.mount_id;
  const g=project.grainatlas_ui.grains.a[0];
  project.grainatlas_ui.spots=[{id:'50000000-0000-4000-8000-000000000001',area_id:'a',name:'A-1-1',sample:'A1',grain_id:g.id,grain_number:g.number,n:1,x_um:g.centroid_um[0],y_um:g.centroid_um[1],diameter_um:15,kind:'spot',acquisition_id:'60000000-0000-4000-8000-000000000001',comment:'',created:'',created_by:''}];
  let published=structuredClone(project);
  let savedRecord;
  const requests=[];
  t.mock.method(globalThis,'fetch',async input=>{
    const path=new URL(input).pathname;requests.push(path);
    if(path.endsWith('/atlas.json'))return Response.json(atlas);
    if(path.endsWith('/project.json'))return Response.json(withoutPrintLabelUI(published));
    if(path.endsWith('/results'))return Response.json({mount_id:mount,spots:[]});
    if(path.endsWith('/elements'))return Response.json({grains:published.grainatlas_ui.grains.a.map(g=>({...g,sample:g.sample??'A1',area_id:'a',project_uuid:id,retired:false,merged_from:[]})),spots:published.grainatlas_ui.spots.map(s=>({...s,project_uuid:id,acquisition_ids:[]})),labels:[],mount_id:mount,revision:1,hashes:{grains:`grains-${published.grainatlas_ui.grains.a.length}`,spots:'spots-1',labels:'labels-1'},project_uuids:[id],current_project_uuid:id});
    if(path===`/v1/atlas/projects/${id}`)return Response.json({project_uuid:id,mount_id:mount,revision:1,atlas_version:1,can_edit:true,hashes:{grains:'grains-1',spots:'spots-1',labels:'labels-1'}});
    throw new Error(`Unexpected synthetic request: ${path}`);
  });
  const storage=new Map();
  t.mock.method(appStorage,'getItem',key=>storage.get(key)??null);
  t.mock.method(appStorage,'setItem',(key,value)=>storage.set(key,value));
  t.mock.method(appStorage,'track',(_owner,_kind,write)=>write());
  t.mock.method(app,'run',async(_label,work)=>work(()=>{}));
  const worker=readFileSync(new URL('./core/worker.ts',import.meta.url),'utf8');
  // The shipped worker operations, evaluated against a real wasm Session.
  const ops={}, printGrains=new ImmutableGrainJson();
  for(const op of ['printSheets','printPlanRender']) {
    const line=worker.split('\n').find(line=>line.startsWith(`  ${op}:`));
    ops[op]=new Function('s','printGrains','printJson',`return (${line.trim().slice(op.length+2).replace(/,$/,'')});`)(()=>session,printGrains,new PrintRequestJson());
  }
  app.core=Promise.resolve({printTask:async(job,action,page=0)=>session.print_task(job,action,page),blank:async name=>{session.free();session=new Session(name);},loadProject:async json=>session.load_project(json),saveProjectFile:async p=>{savedRecord=JSON.parse(JSON.stringify(p));},checkProject:async(p,labels)=>JSON.parse(session.check_project(JSON.stringify(p),JSON.stringify(labels))),printSheets:async(params,grains,tone)=>ops.printSheets({params,grains,tone}),printPlanRender:async(plan,edits,grains,tone)=>ops.printPlanRender({plan,edits,grains,tone})});
  app.stopNumbering();app.loadingProject=false;app.link.token='';app.link.syncAutomatically=false;app.link.syncOnSave=false;
  t.after(()=>{app.sync.dispose();session.free();});
  async function enterPrint() {
    assert.equal(await openFromServer(server,id,null,'synthetic-access',mount,app),true);
    await setMode(app,'edit',true);flushWrites();
    const mosaic=JSON.parse(session.load_bundle_area('a',1600,2400,pixels));
    session.set_grains('a',JSON.stringify(app.grains.a));
    const raw=published.areas[0].params.tone;
    app.stitched={a:{...app.stitched.a,mosaic}};
    app.bundle={a:{rawCurve:structuredClone(raw),rawDisplay:structuredClone(raw),sha256:mosaic.sha256}};
    app.tone={a:structuredClone(raw)};
    assert.equal(app.sync.error,'');
  }
  async function save() {
    savedRecord=null;
    let done=false;
    const saving=saveProject(app).finally(()=>{done=true;});
    for(let i=0;i<100&&!done;i++) {
      await new Promise(resolve=>setImmediate(resolve));
      app.checkPrompt?.answer(true);
    }
    assert.equal(done,true,'Save project completes through the real checks action');
    await saving;assert.ok(savedRecord);return savedRecord;
  }
  await enterPrint();
  const params={planner_version:3,header:'compact',paper:'tabloid',landscape:true,packing:'lines',um_per_mm:3,enhance:{denoise:false,sharpen:false}};
  const unchanged={project:JSON.stringify(app.project),grains:JSON.stringify(app.grains),spots:JSON.stringify(app.spots),dirty:app.dirty};
  const noCheckpoint=t.mock.method(app,'checkpoint',()=>{throw Error('opening must not checkpoint');});
  const noPersist=t.mock.method(app,'persist',()=>{throw Error('opening must not persist');});
  const first=createLayout(app,params);await first.generateSheets();assert.equal(first.result.pages.length,2);
  assert.deepEqual({project:JSON.stringify(app.project),grains:JSON.stringify(app.grains),spots:JSON.stringify(app.spots),dirty:app.dirty},unchanged);
  noCheckpoint.mock.restore();noPersist.mock.restore();
  const edits=[{op:'scale_section',strips:[first.base.strips[0].key],um_per_mm:5},...first.base.sheet_bodies.map((_,sheet)=>({op:'lock',target:{sheet},locked:true}))];
  const frozen=await (await app.core).printPlanRender(first.base,makePrintEdits(first.base,edits,first.base,[],true),app.grains,{});
  storePrintEdits(app,first.base,edits,frozen.plan,true);app.persist();flushWrites();
  published=await save();
  const savedRecipe=JSON.parse(JSON.stringify(app.project.print_sheets));
  const rescaled=createLayout(app,{...params,um_per_mm:5});await rescaled.generateSheets();
  assert.deepEqual(rescaled.result.dropped,[],'v3 preserves edits instead of dropping them for a changed automatic scale');
  assert.deepEqual(rescaled.result.registration.bands,frozen.registration.bands,'saved per-section scale and positions replay exactly');
  assert.deepEqual(JSON.parse(JSON.stringify(app.project.print_sheets)),savedRecipe,'remaking never silently replaces the saved recipe');
  const retained=retainedSheetParameters(rescaled.result.plan,rescaled.base);
  assert.deepEqual(retained,['scale']);
  // Render Layout's actual status snippet, rather than a duplicate warning.
  const start=layout.indexOf('{#snippet droppedNotice('),end=layout.indexOf('{#snippet qualityProgress()',start);
  const notice=compile(`<script lang="ts">let {retainedParameters,droppedEdits=[],savedDrops=[],refusedDrops=[]}=$props();</script>${layout.slice(start,end)}{@render droppedNotice(true)}`,{filename:'retained-parameters.svelte',generate:'server'}).js.code
    .replaceAll("'svelte/internal/server'",JSON.stringify(import.meta.resolve('svelte/internal/server')));
  const {default:Notice}=await import(`data:text/javascript;base64,${Buffer.from(notice).toString('base64')}`);
  const shown=render(Notice,{props:{retainedParameters:retained}}).body;
  assert.match(shown,/data-testid="retained-edits"/);assert.match(shown,/Parameters changed \(scale\)/);
  assert.match(shown,/Edited pages keep their saved scale and positions/);
  assert.equal(readDraft(id).pending,null,'image intent is independent of registered rows');
  assert.equal(readDraft(id).pixels_changed,true,'exercise restoration of a real image draft');
  assert.ok(readDraft(id).print_recipe.print_sheets.base_plan);
  for(let i=0;i<3;i++)published.grainatlas_ui.grains.a.push({...g,id:`40000000-0000-4000-8000-${String(100+i).padStart(12,'0')}`,number:100+i,label:`new-${i}`,bbox_um:[1200,2100+i*90,1280,2180+i*90],polygon_um:[[1200,2100+i*90],[1280,2100+i*90],[1280,2180+i*90],[1200,2180+i*90]],centroid_um:[1240,2140+i*90]});
  // A navigation creates a fresh sync session but retains the durable draft.
  const { SyncSession }=await import('./sync-session.svelte.ts');app.sync.dispose();app.sync=new SyncSession(app);
  await enterPrint();
  assert.equal(app.grains.a.length,33,'fresh /elements rows reach the editable store');
  assert.equal(readDraft(id).pending,null,'server additions stay acknowledged independently of the image draft');
  const reopened=createLayout(app,app.project.print_sheets.params);await reopened.generateSheets();
  assert.equal(reopened.result.plan.unplaced.length,3);
  assert.equal(unplacedMessage(reopened.result.plan),'3 new grains not placed yet');
  const hooks=registerHooks({load(url,context,next){
    if(url.endsWith('.svelte'))return {format:'module',shortCircuit:true,source:compile(readFileSync(new URL(url),'utf8'),{filename:new URL(url).pathname,generate:'server'}).js.code};
    return next(url,context);
  }});
  t.after(()=>hooks.deregister());
  const { default:Controls }=await import('../components/StripControls.svelte');
  const {body}=render(Controls,{props:{result:reopened.result,edits,selected:undefined,selections:[],count:edits.length,canUndo:false,canRedo:false,pairs:[],page:0,target:{},droppedNotice:()=>{},fitBands:()=>{},edit:()=>{},undo:()=>{},redo:()=>{},automatic:()=>{},select:()=>{},setSplit:()=>{},setAxis:()=>{}}});
  assert.match(body,/data-testid="unplaced-grains"/);
  assert.match(body,/3 new grains not placed yet/);
  assert.deepEqual(reopened.result.registration.bands,frozen.registration.bands);
  const newIds=reopened.result.plan.unplaced.map(g=>g.grain);
  const placedEdits=[...app.project.print_sheets.edits,{op:'move_grains',area:'a',grains:newIds,to:{sheet:reopened.result.pages.length}}];
  const placed=await (await app.core).printPlanRender(reopened.base,makePrintEdits(reopened.base,placedEdits,reopened.result.plan,app.project.print_sheets.anchors,true),app.grains,{});
  storePrintEdits(app,reopened.base,placedEdits,placed.plan,true);app.persist();flushWrites();
  published=await save();
  published.grainatlas_ui.grains.a[0].bbox_um=[0,0,1600,2400];
  published.grainatlas_ui.grains.a[0].polygon_um=[[0,0],[1600,0],[1600,2400],[0,2400]];
  app.sync.dispose();app.sync=new SyncSession(app);
  await enterPrint();
  assert.deepEqual(app.grains.a[0].bbox_um,[0,0,1600,2400],'next database outline is not hidden by the image draft');
  const changed=createLayout(app,app.project.print_sheets.params);await changed.generateSheets();
  assert.ok(changed.result.problems.some(p=>p.kind==='grain_cut'));
  const geometry=bands=>bands.filter(b=>b.sheet===1).map(({sheet,row,area,sample,mosaic_rect_um,sheet_rect_mm,frame_rect_mm,image_rect_mm,transform,paper_to_mount})=>({sheet,row,area,sample,mosaic_rect_um,sheet_rect_mm,frame_rect_mm,image_rect_mm,transform,paper_to_mount}));
  assert.deepEqual(geometry(changed.result.registration.bands),geometry(frozen.registration.bands));
  assert.equal(requests.filter(p=>p.endsWith('/elements')).length,6);
});

test('opening action owns preflight failures, cancellation, repeated clicks and read-only records', async t => {
  const {project} = printBrowserFixture();
  const params={planner_version:3,template:'strip',spots:'placed',um_per_mm:3};
  const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
  for(const fail of ['core','loadProject','printSheets','printPlanRender',null]) {
    const record=structuredClone(project); if(fail==='printPlanRender') record.print_sheets={version:1,params,um_per_mm:3,edits:[{op:'add_sheet',at:1}]};
    let calls=0,writes=0;
    const core={loadProject:async()=>{if(fail==='loadProject')throw Error('failed loadProject');},printSheets:async()=>{calls++;if(fail==='printSheets')throw Error('failed printSheets');return {ownership:{},plan:{params,meta:{},strips:[],sheet_bodies:[]},pages:['<svg/>'],registration:{},stats:{}};},printPlanRender:async()=>{throw Error('failed printPlanRender');}};
    const app={core:fail==='core'?Promise.reject(Error('failed core')):Promise.resolve(core),project:record,grains:record.grainatlas_ui.grains,spots:record.grainatlas_ui.spots,printLabels:{size_mm:'auto',pins:{}},tone:{},live:{},busy:null,error:null,readOnly:false,checkpoint:()=>writes++,persist:()=>writes++,run:async(_label,work)=>{try{return await work(()=>{});}catch(e){app.error=e.message;}}};
    // Observe the synthetic rejected core before action's first asynchronous import.
    void app.core.catch(()=>{});
    app.run=()=>{throw Error('opening must not show global Busy or toast');};
    const before=JSON.stringify(record),screen=createLayout(app,params);
    await Promise.all([screen.generateSheets(),screen.generateSheets()]);
    assert.equal(writes,0);assert.equal(JSON.stringify(record),before);
    assert.equal(app.busy,null);assert.equal(app.error,null,'opening owns its errors without a global toast');
    if(fail)assert.match(screen.opening.error,new RegExp(fail));else {assert.ok(screen.result);assert.equal(calls,1);await screen.generateSheets();assert.equal(calls,1,'ready result is reused');}
  }
  const wait=deferred();let made=0;
  const app={core:wait.promise,project:structuredClone(project),grains:project.grainatlas_ui.grains,spots:[],printLabels:{size_mm:'auto',pins:{}},tone:{},live:{},error:null,busy:null,run:async(_label,work)=>{try{return await work(()=>{});}catch(e){app.error=e.message;}}};
  const screen=createLayout(app,params),run=screen.generateSheets();
  assert.equal(screen.opening.busy,true,'busy before dynamic import or core wait');
  await new Promise(r=>setTimeout(r,10));screen.cancel();await run;
  assert.equal(screen.opening.stopped,true);assert.equal(screen.result,undefined);
  wait.resolve({loadProject:async()=>{},printSheets:async()=>{made++;}});
  await new Promise(r=>setTimeout(r,0));assert.equal(made,0,'cancelled preflight never starts rendering');
  // A retry clears the displayed stopped flag, but must not revive the old
  // liveIdle waiter. Count actual live-state reads after the retry reaches load.
  let reads=0,loading=false,entry={seq:2,settled:1,settling:new Promise(()=>{})};
  const load=deferred(),live={get a(){reads++;return entry;}};
  const retryApp={...app,live,core:Promise.resolve({loadProject:async()=>{loading=true;await load.promise;},printSheets:async()=>{made++;}})};
  const retryScreen=createLayout(retryApp,params),old=retryScreen.generateSheets();
  for(let n=0;n<1000&&!reads;n++)await new Promise(r=>setTimeout(r,1));assert.ok(reads,'first attempt waits for tone');
  retryScreen.cancel();await old;entry={seq:2,settled:2,settling:null};
  const retry=retryScreen.generateSheets();for(let n=0;n<1000&&!loading;n++)await new Promise(r=>setTimeout(r,1));assert.ok(loading,'retry reaches project loading');
  const settledReads=reads;await new Promise(r=>setTimeout(r,60));
  assert.equal(reads,settledReads,'cancelled tone wait stays cancelled after retry');
  retryScreen.cancel();await retry;load.resolve();
});

test('Make print sheets resumes a stopped or failed matching screen instead of returning silently',async()=>{
 for(const state of [{stopped:true,error:''},{stopped:false,error:'Failed image'}]) {
  const layout=createLayout({busy:null,tone:{},grains:{}},{});layout.setPreview(state);
  await layout.generateSheets();assert.equal(layout.retries,1);
 }
});
test('a replaced session cancels both the superseded and late replay jobs without writing records',async()=>{
 const {project}=printBrowserFixture(),params={planner_version:3,template:'strip',spots:'placed',um_per_mm:3};
 project.print_sheets={version:1,params,um_per_mm:3,edits:[{op:'add_sheet',at:1}]};
 let finish,entered=false;const cancelled=[];
 const core={loadProject:async()=>{},printTask:async(id,action)=>{if(action==='cancel')cancelled.push(id);},
  printSheets:async()=>({job_id:11,ownership:{},plan:{params,meta:{},strips:[],sheet_bodies:[]},pages:['frame'],registration:{},stats:{}}),
  printPlanRender:async()=>{entered=true;return new Promise(resolve=>finish=resolve);}};
 const app={busy:null,core:Promise.resolve(core),project,readOnly:false,grains:project.grainatlas_ui.grains,spots:[],printLabels:{size_mm:'auto',pins:{}},tone:{},live:{}};
 const before=JSON.stringify(project),layout=createLayout(app,params),pending=layout.generateSheets();
 for(let i=0;i<100&&!entered;i++)await new Promise(resolve=>setTimeout(resolve,1));assert.ok(entered);
 app.core=Promise.resolve({});finish({job_id:12});await pending;await new Promise(resolve=>setTimeout(resolve,0));
 assert.deepEqual([...new Set(cancelled)].sort(),[11,12]);assert.equal(JSON.stringify(project),before);assert.equal(layout.result,undefined);
});


test('a superseded display refresh releases its reply without a stale global error',async()=>{
  const from=layout.indexOf('  async function refreshLabels()'),to=layout.indexOf('  $effect',from);
  const action=ts.transpileModule(layout.slice(from,to),{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
  const cancelled=[];let resolve,signal,entered=false;
  const started=new Promise(r=>signal=r);
  const core={printPlanRender:()=>{entered=true;signal();return new Promise(r=>resolve=r);},printTask:async(id,action)=>{cancelled.push([id,action]);throw Error('print job replaced');}};
  const app={busy:null,core:Promise.resolve(core),project:{sample_metadata:{}},spots:[],printLabels:{},grains:{},tone:{},error:null};
  const {presentedPrintEdits,presentedPrintPlan,printCutMatches}=await import('./print-presentation.ts');
  const harness=new Function('app','presentedPrintPlan','printCutMatches','presentedPrintEdits',`let destroyed=false,editorPending=false,refreshPending=false,displayFailure='',result={},sheets={plan:{meta:{sample_metadata:{}}}},pageIdx=0,style='sheets',sheetMode='grains',automaticPlan={meta:{sample_metadata:{}},params:{template:'strip',planner_version:3}},renderedGeometry='',displayRequest=0,sheet={template:'strip',planner_version:3,spots:'placed',spot_names:'full',grain_labels:false},history={count:0};const tick=async()=>{};
    const isSheetsStyle=()=>true,geometryKey=()=>'',displayKey=()=>'',controls=()=>({}),fingerprint=()=>'',spotDisplay=p=>p,readItems=()=>null,readPrintEdits=()=>null,showSheets=()=>{throw Error('installed stale reply');};
    const publishedPrintTones=state=>state.tone;const $state={snapshot:v=>v};${action}return {run:refreshLabels,leave:()=>destroyed=true};`)(app,presentedPrintPlan,printCutMatches,presentedPrintEdits);
  const running=harness.run();await Promise.race([running,started]);assert.equal(entered,true,app.error);harness.leave();resolve({job_id:7});await running;
  assert.deepEqual(cancelled,[[7,'cancel']]);assert.equal(app.error,null);
});


test('a Make click during opening retains the last sharp result and restarts with the newest inputs',async()=>{
 const {project}=printBrowserFixture();let finish,started;const entered=new Promise(resolve=>started=resolve);
 let plans=0,loads=0,writes=0;const cancelled=[];
 const params={planner_version:3,template:'strip',spots:'placed',um_per_mm:3};
 const reply=(job,pages)=>({job_id:job,ownership:{},plan:{params,meta:{},strips:[],sheet_bodies:[]},pages:Array(pages).fill('<svg/>'),registration:{},stats:{}});
 const core={loadProject:async()=>loads++,printTask:async(id,action)=>{cancelled.push([id,action]);return new Uint8Array();},printSheets:async()=>{
   plans++;if(plans===1){started();return new Promise(resolve=>finish=resolve);}return reply(22,2);
 }};
 const app={testPrintFingerprint:'original',core:Promise.resolve(core),project,grains:project.grainatlas_ui.grains,spots:[],printLabels:{pins:{},size_mm:'auto'},tone:{},live:{},busy:null,error:null,readOnly:false,checkpoint:()=>writes++,persist:()=>writes++};
 const screen=createLayout(app,params);screen.setPreview({stopped:false,error:''});const previous=screen.result;
 const run=screen.generateSheets();await entered;
 app.testPrintFingerprint='new paper and scale';await screen.generateSheets();
 assert.equal(screen.result,previous,'the old page remains available during replanning');
 finish(reply(21,1));await run;
 assert.equal(plans,2);assert.equal(loads,2);assert.equal(screen.result.pages.length,2);assert.equal(screen.opening.error,'');assert.equal(writes,0);assert.equal(app.error,null);
 assert.ok(cancelled.some(([id,action])=>id===21&&action==='cancel'),'obsolete job released');
});

test('real foreground action joins the idle plan once across property order and minute changes',async()=>{
 const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
 const {preparationKey,warmPrintOpening}=await import('./print-ahead.ts');
 const {printProject}=await import('./print-project.ts');
 const {publishedPrintTones}=await import('./published-print.ts');
 const {project}=printBrowserFixture();delete project.print_sheets;delete project.print_items;
 let calls=0,renders=0;
 const core={printPlanRender:async plan=>{renders++;return {...result,job_id:192,plan};},loadProject:async()=>{},printSheets:async()=>{calls++;throw Error('Duplicate foreground planning');},printTask:async()=>new Uint8Array()};
 const app={id:912,busy:null,core:Promise.resolve(core),project,readOnly:false,grains:project.grainatlas_ui.grains,spots:[],printLabels:{size_mm:'auto',pins:{}},tone:{},live:{}};
 const params=defaultPrintSheet(project),p=printFileParams(params,project.package.name);
 const result={job_id:191,ownership:{},plan:{params:{...p,printed:'2000-01-01 00:00 UTC'},meta:{},strips:[],sheet_bodies:[]},pages:['<svg/>'],registration:{},stats:{}};
 const key=preparationKey(printProject(project,app.spots,app.printLabels),Object.fromEntries(Object.entries(p).reverse()),app.grains,publishedPrintTones(app));
 const warm=warmPrintOpening(app,key,async()=>{calls++;return {core,base:result.plan,result,screen:{release(){}}};});
 const layout=createLayout(app,params);await Promise.all([warm,layout.generateSheets(),layout.generateSheets()]);
 assert.equal(layout.opening.error,'');assert.ok(layout.result);assert.equal(calls,1);
 assert.notEqual(layout.result.plan.params.printed,'2000-01-01 00:00 UTC');
 assert.equal(renders,1,'only the old timestamp frame is rebound; planning is not repeated');
});

test('cancelling a timestamp-only warm refresh releases both the owned screen and its late job',async()=>{
 const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
 const {preparationKey,warmPrintOpening}=await import('./print-ahead.ts');
 const {printProject}=await import('./print-project.ts');
 const {publishedPrintTones}=await import('./published-print.ts');
 const {project}=printBrowserFixture();delete project.print_sheets;delete project.print_items;
 let finish,started,releases=0;const began=new Promise(resolve=>started=resolve),cancelled=[];
 const core={printPlanRender:async()=>{started();return new Promise(resolve=>finish=resolve);},printTask:async(job,action)=>{if(action==='cancel')cancelled.push(job);return new Uint8Array();}};
 const app={id:913,busy:null,core:Promise.resolve(core),project,readOnly:false,grains:project.grainatlas_ui.grains,spots:[],printLabels:{size_mm:'auto',pins:{}},tone:{},live:{}};
 const params=defaultPrintSheet(project),p=printFileParams(params,project.package.name);
 const result={job_id:193,ownership:{},plan:{params:{...p,printed:'2000-01-01 00:00 UTC'},meta:{},strips:[],sheet_bodies:[]},pages:['<svg/>'],registration:{},stats:{}};
 const key=preparationKey(printProject(project,app.spots,app.printLabels),p,app.grains,publishedPrintTones(app));
 await warmPrintOpening(app,key,async()=>({core,base:result.plan,result,screen:{release(){releases++;}}}));
 const layout=createLayout(app,params),pending=layout.generateSheets();await began;layout.cancel();await pending;
 assert.equal(releases,1);assert.ok(cancelled.includes(193));
 finish({...result,job_id:194});await new Promise(resolve=>setImmediate(resolve));
 assert.ok(cancelled.includes(194));assert.equal(layout.result,undefined);assert.equal(layout.opening.error,'');
});

test('OPS10: Make repairs a matching fingerprint with a wrong design; spots-first sheets are replanned',async()=>{
 const {defaultPrintSheet}=await import('./print-defaults.ts');
 const {printPresentationReason}=await import('./print-presentation.ts');
 const {project}=printBrowserFixture();delete project.print_sheets;delete project.print_items;
 const session=new Session('Invented Make repair');session.load_project(JSON.stringify(project));
 const grains=project.grainatlas_ui.grains;let plans=0;
 const app={busy:null,project,grains,spots:project.grainatlas_ui.spots,printLabels:{size_mm:'auto',pins:{}},tone:{},live:{},readOnly:false};
 app.core=Promise.resolve({loadProject:async text=>session.load_project(text),printTask:async(id,op,page=0)=>session.print_task(id,op,page),
  printSheets:async p=>{plans++;return JSON.parse(session.print_sheets_lazy(JSON.stringify(p),JSON.stringify(grains),'{}','',0));},
  printPlanRender:async(p,e)=>JSON.parse(session.print_plan_lazy(JSON.stringify(p),JSON.stringify(e),JSON.stringify(grains),'{}',0))});
 try {
  const sheet=defaultPrintSheet(project),model=createLayout(app,sheet),unchanged=JSON.stringify(project);
  await model.generateSheets();assert.equal(model.opening.error,'');assert.equal(plans,1);
  const wrong={...model.result.plan,params:{...model.result.plan.params,template:undefined,planner_version:2}};
  assert.match(printPresentationReason(wrong,sheet,'sheets',undefined),/Page design/);
  model.setWrongPlan(wrong);await model.generateSheets();
  assert.equal(plans,1,'Make repairs from the retained valid cut without cold planning');assert.equal(model.result.plan.params.planner_version,3);assert.equal(printPresentationReason(model.result.plan,sheet,'sheets',undefined),'');
  const firstSpots=createLayout(app,sheet);firstSpots.setStyle('spots');await firstSpots.generateSheets();
  assert.equal(firstSpots.base.params.planner_version,2);
  firstSpots.setStyle('sheets');await firstSpots.generateSheets();
  assert.equal(firstSpots.base.params.planner_version,3);assert.equal(firstSpots.base.params.template,'strip');
  assert.equal(plans,3,'spots-first has no valid sheets cut and plans again');
  assert.equal(printPresentationReason(firstSpots.result.plan,sheet,'sheets',undefined),'');
  assert.equal(JSON.stringify(project),unchanged);
 } finally {session.free();}
});

test('OPS10: real-wasm warm minute refresh and cached tab return preserve cut, selected page, undo and project',async()=>{
 const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
 const {preparationKey,warmPrintOpening}=await import('./print-ahead.ts');
 const {printProject}=await import('./print-project.ts');
 const {publishedPrintTones}=await import('./published-print.ts');
 const {printPresentationReason}=await import('./print-presentation.ts');
 const {project}=printBrowserFixture();delete project.print_sheets;delete project.print_items;
 const session=new Session('Invented warm minute');session.load_project(JSON.stringify(project));
 const ui=project.grainatlas_ui,g=JSON.stringify(ui.grains),tone=JSON.stringify(ui.tone);let plans=0;
 const sheet=defaultPrintSheet(project),p=printFileParams(sheet,project.package.name);
 const first=JSON.parse(session.print_sheets_lazy(JSON.stringify({...p,printed:'2000-01-01 00:00 UTC'}),g,tone,'',0));
 const base=structuredClone(first.plan),app={id:1010,busy:null,project,readOnly:false,grains:ui.grains,spots:ui.spots,printLabels:{size_mm:'auto',pins:{}},tone:ui.tone,live:{},dirty:false};
 const core={loadProject:async text=>session.load_project(text),printSheets:async()=>{plans++;throw Error('warm/cached style changes must not cold-plan');},printTask:async(id,op,page=0)=>session.print_task(id,op,page),printPlanRender:async(plan,edits,_grains,_tone,page=0)=>JSON.parse(session.print_plan_lazy(JSON.stringify(plan),JSON.stringify(edits),g,tone,page))};
 app.core=Promise.resolve(core);const before=JSON.stringify(project);
 const key=preparationKey(printProject(project,app.spots,app.printLabels),p,app.grains,publishedPrintTones(app));
 try {
  await warmPrintOpening(app,key,async()=>({core,base,result:first,screen:{release(){}}}));
  let model=createLayout(app,sheet);await model.generateSheets();assert.equal(model.opening.error,'');
  assert.notEqual(model.base.params.printed,base.params.printed,'old minute is rebound');assert.deepEqual(model.base.strips,base.strips);
  const accepted=structuredClone(model.base);model.history.push({op:'label',strip:base.strips[0].key,text:'Invented undo entry'});model.history.undo();
  const history=JSON.stringify(model.history);model.setPage(1);
  await model.refresh('spots');assert.equal(app.error,undefined);assert.equal(model.result.plan.params.planner_version,2);
  model.cache();model=createLayout(app,sheet);assert.equal(model.page,1);assert.deepEqual(model.base,accepted);
  assert.equal(JSON.stringify(model.history),history);
  await model.refresh('sheets');assert.equal(app.error,undefined);assert.equal(model.page,1);
  assert.deepEqual(model.base,accepted);assert.equal(JSON.stringify(model.history),history);
  assert.equal(printPresentationReason(model.result.plan,sheet,'sheets',undefined),'');
  assert.equal(plans,0);assert.equal(JSON.stringify(project),before);assert.equal(app.dirty,false);
 } finally {session.free();}
});

test('OPS10: actual export guards refuse wrong sheets design for PDF, print and registration with a plain reason',async()=>{
 const {printPresentationReason}=await import('./print-presentation.ts');
 const {isSheetsStyle}=await import('./print-labels.ts');
 const start=layout.indexOf('  const itemEnginePending ='),end=layout.indexOf('  function controls()',start);
 const ast=ts.createSourceFile('layout.ts',layout.slice(layout.indexOf('>')+1,layout.indexOf('</script>')),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 const handlers=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&['pdf','browserPrint','registration'].includes(n.name?.text)).map(n=>n.getText(ast)).join('\n');
 const body=ts.transpileModule(layout.slice(start,end)+handlers,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
 const model=new Function('printPresentationReason','isSheetsStyle',`
  const $derived=v=>v,app={project:{},busy:null},sheet={template:'strip',planner_version:3,grain_labels:false},style='sheets',sheetMode='grains';
  const sheets={plan:{params:{planner_version:2,grain_labels:true}},items:[],problems:[]},result={},viewportReady=true,openingState={busy:false},stale=false,madeWith='matching',fingerprint=()=>madeWith,pending=false,wantsStripEditing=false;
  ${body}
  return {exportBlocked,exportReason,pdf,browserPrint,registration};
 `)(printPresentationReason,isSheetsStyle);
 assert.equal(model.exportBlocked,true);assert.match(model.exportReason,/Page design.*make print sheets again/);
 // Each production handler must return before touching pixels, a job or files.
 await model.pdf();await model.browserPrint();await model.registration();
});


test('OPS11: display refresh and cached return never advance the cut planning inputs',async()=>{
 const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
 const {preparationKey,warmPrintOpening}=await import('./print-ahead.ts');
 const {printProject}=await import('./print-project.ts');
 for(const entry of ['cold','cached','warm']) {
  const {project}=printBrowserFixture();delete project.print_sheets;delete project.print_items;
  const session=new Session('Invented details Make'),ui=project.grainatlas_ui,g=JSON.stringify(ui.grains);let plans=0;
  const app={id:entry==='cached'?1111:1112,busy:null,project,grains:ui.grains,spots:ui.spots,printLabels:{size_mm:'auto',pins:{}},tone:ui.tone,live:{},readOnly:false};
  const core={loadProject:async text=>session.load_project(text),printTask:async(id,op,page=0)=>session.print_task(id,op,page),
   printSheets:async p=>{plans++;return JSON.parse(session.print_sheets_lazy(JSON.stringify(p),g,JSON.stringify(app.tone),'',0));},
   printPlanRender:async(p,e)=>JSON.parse(session.print_plan_lazy(JSON.stringify(p),JSON.stringify(e),g,JSON.stringify(app.tone),0))};
  app.core=Promise.resolve(core);
  try {
   const sheet=defaultPrintSheet(project);
   if(entry==='warm') {
    await core.loadProject(JSON.stringify(project));
    const p=printFileParams(sheet,project.package.name),result=await core.printSheets(p);
    const key=preparationKey(printProject(project,app.spots,app.printLabels),p,app.grains,app.tone);
    await warmPrintOpening(app,key,async()=>({core,base:result.plan,result,screen:{release(){}}}));
   }
   let model=createLayout(app,sheet);
   await model.generateSheets();assert.equal(model.opening.error,'');assert.equal(plans,1);
   const accepted=structuredClone(model.base),sample=project.areas[0].sample;
   project.sample_metadata={[sample]:{mineral:'Invented long mineral '.repeat(6),location:'Invented location '.repeat(6),note:'Invented note '.repeat(6)}};
   await model.refresh('spots');await model.refresh('sheets');assert.equal(app.error,undefined);
   assert.deepEqual(model.base,accepted,'display refresh retains the accepted cut');assert.equal(plans,1,'details never automatically replan');
   if(entry==='cached'){model.cache();model=createLayout(app,sheet);}
   await model.generateSheets();assert.equal(model.opening.error,'');assert.equal(plans,2,'explicit Make must cold-plan changed details');
   const fresh=await core.printSheets(model.result.plan.params);
   assert.deepEqual(model.base,fresh.plan,'Make equals fresh engine generation');
   const count=plans;await model.generateSheets();assert.equal(plans,count,'unchanged Make stays instant');
  } finally {session.free();}
 }
});

test('OPS11: a late display refresh cannot overwrite the newer explicit Make cut',async()=>{
 const {defaultPrintSheet}=await import('./print-defaults.ts'),{project}=printBrowserFixture();delete project.print_sheets;
 const session=new Session('Invented late details'),ui=project.grainatlas_ui,g=JSON.stringify(ui.grains);let release,entered;
 const started=new Promise(resolve=>entered=resolve);
 const app={busy:null,project,grains:ui.grains,spots:ui.spots,printLabels:{size_mm:'auto',pins:{}},tone:ui.tone,live:{},readOnly:false};
 const core={loadProject:async text=>session.load_project(text),printTask:async(id,op,page=0)=>session.print_task(id,op,page),
  printSheets:async p=>JSON.parse(session.print_sheets_lazy(JSON.stringify(p),g,JSON.stringify(app.tone),'',0)),
  printPlanRender:async(p,e)=>{const r=JSON.parse(session.print_plan_lazy(JSON.stringify(p),JSON.stringify(e),g,JSON.stringify(app.tone),0));entered();await new Promise(resolve=>release=resolve);return r;}};
 app.core=Promise.resolve(core);
 try{
  const model=createLayout(app,defaultPrintSheet(project));await model.generateSheets();
  project.sample_metadata={[project.areas[0].sample]:{mineral:'Invented mineral '.repeat(12)}};
  const refresh=model.refresh('sheets');await started;
  await model.generateSheets();assert.equal(model.opening.error,'');const made=model.result;
  release();await refresh;assert.equal(model.result,made,'the newest planned cut remains shown');
 }finally{session.free();}
});
