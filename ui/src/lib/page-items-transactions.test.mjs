import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { compileModule } from 'svelte/compiler';
import ts from 'typescript';
import '../../../scripts/perf/store-loader.mjs';
import { syncFixture } from '../../../scripts/perf/sync-fixture.ts';
import { emptyItems, patchItems } from './page-items/model.ts';
const { current } = await import('./store.svelte.ts');
const source = readFileSync(new URL('../components/StripEditor.svelte', import.meta.url), 'utf8');
const section = (start, end) => {
  const a=source.indexOf(start),b=source.indexOf(end,a);
  assert.ok(a>=0&&b>a,start);return source.slice(a,b);
};
const harness = `
import {tick} from '${import.meta.resolve('svelte')}';
import {isCancellation} from '${new URL('./cancellation.ts',import.meta.url).href}';
import {LatestPrintValue} from '${new URL('./print-latest.ts',import.meta.url).href}';
import { readItems } from '${new URL('./page-items/model.ts',import.meta.url).href}';
import { withItems } from '${new URL('./page-items/adapter.ts',import.meta.url).href}';
import { StripHistory, proposeLayoutEdits, readPrintEdits, makePrintEdits, storePrintEdits } from '${new URL('./strip-edit.ts',import.meta.url).href}';
export function createTransactions(app,base,renderer,lazyFrames=false,initialPage=0){
 let result={plan:base,pages:['page']},disposed=false,busy=false,revision=0;
 const unsupportedDesign=false;
 const history=new StripHistory(),placement=true,editorState={arrange:false};let page=initialPage;
 const pendingEvents=[],onpending=value=>pendingEvents.push({value,result}),announce=()=>{},onrefused=reason=>refusals.push(reason),refusals=[];
 const onresult=r=>result=r,onchange=()=>{storePrintEdits(app,base,history.edits,result.plan,true);app.persist();};
 app.core=Promise.resolve({printTask:async()=>{},printPlanRender:renderer,printSheets:(params)=>renderer({...base,params},[])});
 app.run=async(_label,fn)=>fn();
 ${section('  let queue:', '  function edit(')}
 ${section('  export function setPageDesign(', '  function selectMany(').replaceAll('export function','function')}
 ${section('  const latestItems=', '  async function replay(')}
 ${section('  async function replay(', '  async function restore(')}
 return {commitItems,setPageDesign,setPrintDisplay,replay,dispose(){disposed=true;},settled:()=>queue,get pendingEvents(){return pendingEvents;},get busy(){return busy;},get result(){return result;},get refusals(){return refusals;}};
}`;
const js=ts.transpileModule(harness,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
const compiled=compileModule(js,{filename:'page-items-transactions.svelte.ts',generate:'client'}).js.code.replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')));
const {createTransactions}=await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const strip={area:'a',grains_hash:'synthetic-band',split:0};
const base=()=>({params:{planner_version:3,margin_mm:8},um_per_mm:8,paper_mm:[210,297],sheet_bodies:[{body_rect_mm:[8,40,202,285]}],strips:[{key:strip,area:'a',sample:'A',sheet:0,row:0,labelled:true,origin_mm:[8,40],size_mm:[50,20],bands:[]}]});
const json=v=>JSON.parse(JSON.stringify(v));
function setup(renderer,plan=base(),lazyFrames=false,page=0){
 const app=current(),project=syncFixture();app.loadingProject=true;app.project=project;app.adopt(project);app.clearHistory();app.viewMode=false;app.persist=()=>{};
 const registered=json({grains:app.grains,spots:app.spots,labels:app.labels});
 return {app,registered,editor:createTransactions(app,plan,renderer,lazyFrames,page)};
}
const design=()=>patchItems(emptyItems(),['title'],{runs:[{text:'Print words'}]},'a:1','all');
test('item input reserves pending in its own turn and coalesced successors cannot expose a ready gap',async()=>{
 const releases=[],calls=[];
 const {editor}=setup(plan=>new Promise(resolve=>{calls.push(plan.params.print_items);releases.push(()=>resolve({plan,pages:['confirmed '+calls.length]}));}));
 const first=editor.commitItems(design());
 assert.equal(editor.busy,true,'pending precedes the coalescer microtask');assert.equal(calls.length,0);
 while(!releases.length)await Promise.resolve();
 const successors=[2,3,4].map(x=>editor.commitItems(patchItems(design(),['map'],{x},'a:1','all')));
 assert.equal(editor.busy,true);releases.shift()();await first;
 while(!releases.length)await Promise.resolve();
 assert.equal(editor.busy,true,'first reply cannot release pending for its successor');
 assert.equal(editor.pendingEvents.some(e=>!e.value),false);
 assert.equal(calls.length,2);assert.equal(calls[1].all.map.positions.strip.x,4);
 releases.shift()();await Promise.all(successors);
 assert.equal(editor.busy,false);assert.equal(editor.result.pages[0],'confirmed 2');
 assert.deepEqual(editor.pendingEvents.filter(e=>!e.value).map(e=>e.result.pages[0]),['confirmed 2']);
});
test('settings reserve pending before persistence queues, and an item failure stays visible and releases admission',async()=>{
 let fail=true;const {app,editor}=setup(async plan=>{if(fail)throw Error('Invented item failure');return {plan,pages:['recovered']};});
 const setting=editor.setPrintDisplay({spots:'none',spot_names:'short',grain_labels:true});assert.equal(editor.busy,true);await setting;assert.equal(editor.busy,false);
 const template=editor.setPageDesign(design());assert.equal(editor.busy,true);await template;assert.equal(editor.busy,false);
 const failed=editor.commitItems(design());assert.equal(editor.busy,true);await failed;
 assert.equal(editor.busy,false);assert.match(app.error,/Invented item failure/);assert.deepEqual(editor.result.pages,['page']);
 fail=false;await editor.commitItems(design());assert.deepEqual(editor.result.pages,['recovered']);
});
test('lazy replay and item redraw prepare the visible third page while eager calls keep their default',async()=>{
 for(const lazy of [false,true]) {
  const plan=base(),calls=[];plan.sheet_bodies=Array.from({length:3},()=>structuredClone(plan.sheet_bodies[0]));
  const {app,registered,editor}=setup(async(p,_edits,_grains,_tone,page)=>{calls.push(page);return {plan:p,pages:['one','two','three']};},plan,lazy,2);
  await editor.replay([]);await editor.commitItems(design(),[]);
  assert.deepEqual(calls,lazy?[2,2]:[undefined,undefined]);
  assert.deepEqual(json({grains:app.grains,spots:app.spots,labels:app.labels}),registered);
 }
});
const move={op:'move',strip,sheet:0,origin_mm:[20,40]};
test('text is durable before redraw and the eventual render shares a single project undo step',async()=>{
 let finish,started;const began=new Promise(resolve=>started=resolve);
 const {app,editor,registered}=setup((plan)=>new Promise(resolve=>{finish=()=>resolve({plan,pages:['new'],dropped:[]});started();}));
 const pending=editor.commitItems(design());await began;
 assert.deepEqual(json(app.project.print_items),design());assert.equal(app.dirty,true);assert.equal(app.canUndo,true);
 finish();await pending;app.undo();assert.equal(app.project.print_items,undefined);assert.equal(app.canUndo,false);
 assert.deepEqual(json({grains:app.grains,spots:app.spots,labels:app.labels}),registered);
});
test('an accepted mixed move commits the band recipe and item design as one undo step',async()=>{
 const {app,editor}=setup(async(plan,input)=>{const next=structuredClone(plan);for(const op of input.edits??input)if(op.op==='move')next.strips[0].origin_mm=op.origin_mm;return {plan:next,pages:['new'],dropped:[]};});
 await editor.commitItems(design(),[move]);assert.deepEqual(json(app.project.print_items),design());assert.equal(app.project.print_sheets.edits[0].op,'move');
 app.undo();assert.equal(app.project.print_items,undefined);assert.equal(app.project.print_sheets,undefined);assert.equal(app.canUndo,false);
});
test('a refused mixed move preserves the accepted export job and never checkpoints item changes',async()=>{
 const calls=[];const {app,editor}=setup(async(plan,input)=>{const edits=input.edits??input;calls.push({plan:json(plan),edits:json(edits)});return {plan,pages:['page'],dropped:edits.length?[{index:0,reason:'Synthetic refusal'}]:[]};});
 await editor.commitItems(design(),[move]);assert.equal(calls.length,1,'a refusal leaves the accepted job in place without a second replay');
 assert.equal(app.project.print_items,undefined);assert.equal(app.canUndo,false);assert.deepEqual(editor.refusals,['Synthetic refusal']);
});
test('locked mixed selections never render or change the project',async()=>{
 let calls=0;const plan=base();plan.locked_sheets=[0];const {app,editor}=setup(async()=>{calls++;throw new Error('Should not render');},plan);
 await editor.commitItems(design(),[move]);assert.equal(calls,0);assert.equal(app.project.print_items,undefined);assert.equal(app.canUndo,false);assert.deepEqual(editor.refusals,['Sheet is locked']);
});

test('spots and grain-number switches persist as one undoable print-only transaction',async()=>{
 const plan=base();plan.params.template='strip';plan.params.spots='placed';plan.params.grain_labels=false;
 const {app,editor,registered}=setup(async()=>{throw new Error('No rendering in a settings transaction');},plan);
 await editor.setPrintDisplay({spots:'none',grain_labels:true});
 assert.equal(app.project.print_sheets.params.spots,'none');assert.equal(app.project.print_sheets.params.grain_labels,true);
 assert.deepEqual(json({grains:app.grains,spots:app.spots,labels:app.labels}),registered);
 app.undo();assert.equal(app.project.print_sheets,undefined);assert.equal(app.canUndo,false);
 app.redo();assert.equal(app.project.print_sheets.params.spots,'none');assert.equal(app.project.print_sheets.params.grain_labels,true);
});

test('undoing the first display change redraws fresh defaults even after the automatic base was refreshed',async()=>{
 const plan=base();plan.params.template='strip';plan.params.spots='none';plan.params.grain_labels=true;
 const {app,editor}=setup(async(plan)=>({plan,pages:['restored'],dropped:[]}),plan);
 await editor.setPrintDisplay({spots:'none',grain_labels:true});app.undo();
 const restored=await editor.replay([]);
 assert.equal(restored.plan.params.spots,'placed');assert.equal(restored.plan.params.grain_labels,false);
});
test('legacy replay defaults keep its original spots and grain-number output',async()=>{
 const plan=base();plan.params.planner_version=0;delete plan.params.template;
 const {editor}=setup(async(plan)=>({plan,pages:['legacy'],dropped:[]}),plan);
 const restored=await editor.replay([]);
 assert.equal(restored.plan.params.spots,'none');assert.equal(restored.plan.params.grain_labels,true);
});

test('Full / Short names survive project save, reopen, undo and redraw without touching registered names',async()=>{
 const plan=base();plan.params.template='strip';
 const {app,editor,registered}=setup(async(plan)=>({plan,pages:['redrawn'],dropped:[]}),plan);
 await editor.setPrintDisplay({spots:'placed',spot_names:'short',grain_labels:false});
 const saved=JSON.parse(JSON.stringify(app.project));
 assert.equal(saved.print_sheets.params.spot_names,'short');
 assert.deepEqual(json({grains:app.grains,spots:app.spots,labels:app.labels}),registered);
 assert.equal((await editor.replay([])).plan.params.spot_names,'short');
 app.undo();assert.equal((await editor.replay([])).plan.params.spot_names,'full');
 app.redo();assert.equal((await editor.replay([])).plan.params.spot_names,'short');
 app.loadingProject=true;app.project=saved;app.adopt(saved);app.clearHistory();
 assert.equal((await editor.replay([])).plan.params.spot_names,'short');
 await editor.setPrintDisplay({spot_names:'full'});
 assert.equal((await editor.replay([])).plan.params.spot_names,'full');
 assert.deepEqual(json({grains:app.grains,spots:app.spots,labels:app.labels}),registered);
});

test('replay refreshes live saved-project spots and respects a later authoritative empty list',async()=>{
 const plan=base();plan.params.template='strip';plan.print_spots=[];
 const {app,editor,registered}=setup(async(plan)=>({plan,pages:['spots'],dropped:[]}),plan);
 assert.ok(registered.spots.length>0);
 const restored=await editor.replay([]);
 assert.deepEqual(structuredClone(restored.plan.print_spots),registered.spots);
 assert.deepEqual(structuredClone(restored.plan.print_labels),json(app.printLabels));
 app.spots=[];
 assert.deepEqual((await editor.replay([])).plan.print_spots,[]);
 assert.equal(restored.plan.params.spots,'placed');
});


test('calibrated mount editor replay reuses immutable grains and sends no unchanged outlines',async t=>{
 const {printSpeedMount}=await import('./print-speed-mount.ts');
 const {neutralTone}=await import('./bundle-tone.ts');
 const {GrainTransport,WorkerGrains,ImmutableGrainJson}=await import('./core/transport.ts');
 const project=printSpeedMount({tone:neutralTone()}),transport=new GrainTransport(),worker=new WorkerGrains(),native=new ImmutableGrainJson();
 let calls=0,patches=[],firstRows;
 const {editor,app}=setup(async(plan,edits,grains,tone)=>{
  const start=performance.now(),payload=transport.prepare('printPlanRender',{plan,edits,grains,tone});
  patches.push(Object.keys(payload.args.grains).length);
  const json=native.map(grains);
  const received=worker.receive('printPlanRender',structuredClone(payload.args),payload.grainKeys,payload.grainOutlines);
  assert.equal(JSON.stringify(received.grains),JSON.stringify(project.grainatlas_ui.grains));
  assert.equal(json,JSON.stringify(project.grainatlas_ui.grains));
  payload.commit();calls++;
  if(!firstRows)firstRows=grains;
  else for(const id of Object.keys(grains))assert.equal(grains[id],firstRows[id],'unchanged area arrays must reach the transport by identity');
  t.diagnostic(`replay ${calls} transport+byte verification: ${(performance.now()-start).toFixed(2)} ms`);
  return {plan,pages:['page']};
 });
 app.grains=project.grainatlas_ui.grains;app.spots=project.grainatlas_ui.spots;
 for(let n=0;n<3;n++)await editor.replay([]);
 assert.deepEqual(patches,[6,0,0]);assert.equal(native.work.areas,6,'native encoding is reused too');
});


test('Add page yields after recipe preparation and cancels a closed editor before sending',async()=>{
 for(const closed of [false,true]) {
  const calls=[],{editor,app}=setup(async(plan,edits,grains,tone,page)=>{calls.push({plan,edits,grains,tone,page});return {plan,pages:['old','new']};},base(),true);
  const originalGrains=app.grains,originalSpots=json(app.spots),originalTone=json(app.tone),originalItems=json(app.project.print_items??null);
  const task=editor.replay([{op:'add_sheet',at:1}],1);
  for(let n=0;n<8;n++)await Promise.resolve();
  assert.equal(calls.length,0,'promise/microtask draining cannot start the transport in the recipe task');
  if(closed)editor.dispose();
  app.grains={};app.spots=[];app.tone={};app.project.print_items=emptyItems();
  const result=await task;
  assert.equal(calls.length,closed?0:1);
  if(closed)assert.equal(result,null);
  else {assert.equal(calls[0].page,1);assert.deepEqual(calls[0].edits.edits,[{op:'add_sheet',at:1}]);
   assert.equal(calls[0].grains,originalGrains);assert.deepEqual(calls[0].plan.print_spots,originalSpots);assert.deepEqual(calls[0].tone,originalTone);assert.deepEqual(calls[0].plan.params.print_items??null,originalItems);}
 }
});
