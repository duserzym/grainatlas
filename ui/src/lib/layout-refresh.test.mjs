import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { render } from 'svelte/server';
import { compile, compileModule } from 'svelte/compiler';
import ts from 'typescript';
import '../../../scripts/perf/store-loader.mjs';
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
const from = layout.indexOf('  async function generateSheets()');
const to = layout.indexOf('  async function registration()', from);
const source = `
import { readPrintEdits, StripHistory } from '${new URL('./strip-edit.ts', import.meta.url).href}';
import { spotDisplay } from '${new URL('./print-labels.ts', import.meta.url).href}';
export function createLayout(app, initial) {
  let sheet=$state(initial), sheets, whole, result, automaticPlan, pending=false, savedDrops=[], refusedDrops=[], pageIdx=0, madeWith='', madeControls, renderedDisplay='', renderedGeometry='';
  const sheetMode='grains', style='sheets', stitchedIds=['a'], spotText='15,20,25,30,35,50', history=new StripHistory();
  const controls=()=>({sheet}), fingerprint=()=>'', geometryKey=()=>'', displayKey=()=>'';
  const showSheets=r=>{sheets=r;result=r;}, beginQuality=()=>{}, replacePages=()=>{};
  ${layout.slice(from,to).replace("import('../lib/actions')", `import('${new URL('./actions.ts', import.meta.url).href}')`)}
  return {generateSheets,get result(){return result;},get base(){return automaticPlan;}};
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
  t.mock.method(app,'run',async(_label,work)=>work());
  const worker=readFileSync(new URL('./core/worker.ts',import.meta.url),'utf8');
  // The shipped worker operations, evaluated against a real wasm Session.
  const ops={};
  for(const op of ['printSheets','printPlanRender']) {
    const line=worker.split('\n').find(line=>line.startsWith(`  ${op}:`));
    ops[op]=new Function('s',`return (${line.trim().slice(op.length+2).replace(/,$/,'')});`)(()=>session);
  }
  app.core=Promise.resolve({blank:async name=>{session.free();session=new Session(name);},loadProject:async json=>session.load_project(json),saveProjectFile:async p=>{savedRecord=JSON.parse(JSON.stringify(p));},checkProject:async(p,labels)=>JSON.parse(session.check_project(JSON.stringify(p),JSON.stringify(labels))),printSheets:async(params,grains,tone)=>ops.printSheets({params,grains,tone}),printPlanRender:async(plan,edits,grains,tone)=>ops.printPlanRender({plan,edits,grains,tone})});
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
  const first=createLayout(app,params);await first.generateSheets();assert.equal(first.result.pages.length,2);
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
