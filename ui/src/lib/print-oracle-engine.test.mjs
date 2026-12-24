import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import ts from 'typescript';
import * as wasm from './core/pkg/grainatlas.js';
const {printSpeedMount}=await import('./print-speed-mount.ts');
const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
const {presentedPrintEdits,presentedPrintPlan,printCutMatches}=await import('./print-presentation.ts');
const {spotDisplay,readLabelOptions,isSheetsStyle,pinLabel}=await import('./print-labels.ts');
const {readPrintEdits,makePrintEdits,storePrintEdits}=await import('./strip-edit.ts');
const {readItems}=await import('./page-items/model.ts');
const {printProject,printProjectJson}=await import('./print-project.ts');
const {freshPrintPage}=await import('./print-oracle-engine.ts');
const {canonicalPrintPage}=await import('./print-page-canonical.ts');
import {sevenSamplePrintFixture,printBrowserFixture} from '../../../scripts/perf/print-browser-fixture.mjs';
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
const source=readFileSync(process.env.OPS8_LAYOUT_SOURCE ?? new URL('../screens/Layout.svelte',import.meta.url),'utf8');
const from=source.indexOf('  async function refreshLabels()'),to=source.indexOf('  $effect(',from);
function refresh(app,base,initial,style='sheets',settings=base.params,page=0) {
 const body=ts.transpileModule(source.slice(from,to),{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
 return new Function('app','base','initial','style','spotDisplay','isSheetsStyle','readItems','readPrintEdits','makePrintEdits','printProjectJson','settings','page','presentedPrintPlan','printCutMatches','presentedPrintEdits',`
  const $state={snapshot:v=>structuredClone(v)},destroyed=false,editorPending=false,sheetMode='grains',sheet=settings;
  const geometryKey=()=> 'geometry',renderedGeometry='geometry',displayKey=()=> 'display',controls=()=>({}),fingerprint=()=> 'key',publishedPrintTones=app=>app.tone,tick=async()=>{};
  const stored=readPrintEdits(app.project.print_sheets);
  const history={count:stored?.edits.length ?? 0,edits:stored?.edits ?? []};
  let pending=false,automaticPlan=base,result=initial,sheets=initial,refreshPending=false,displayRequest=0,displayFailure='',madeControls,madeWith,renderedDisplay;
  const showSheets=r=>result=sheets=r;
  const pageIdx=page;
  ${body}
  return {run:refreshLabels,get base(){return automaticPlan;},get result(){return result;}};
 `)(app,base,initial,style,spotDisplay,isSheetsStyle,readItems,readPrintEdits,makePrintEdits,printProjectJson,settings,page,presentedPrintPlan,printCutMatches,presentedPrintEdits);
}
function engine(project) {
 const s=new wasm.Session('Invented accepted plan oracle');s.load_project(JSON.stringify(project));
 const ui=project.grainatlas_ui,g=JSON.stringify(ui.grains),t=JSON.stringify(ui.tone);
 const render=(base,edits=[])=>JSON.parse(s.print_plan_lazy(JSON.stringify(base),JSON.stringify(edits),g,t,0));
 const screen=(r,page=0)=>JSON.parse(new TextDecoder().decode(s.print_task(r.job_id,'screen',page)));
 const params={...printFileParams(defaultPrintSheet(project),'Invented'),printed:'fixed'};
 return {s,ui,render,screen,plan:()=>JSON.parse(s.print_sheets_lazy(JSON.stringify(params),g,t,'',0)),
  app:{project,grains:ui.grains,spots:ui.spots,printLabels:readLabelOptions(ui),tone:ui.tone,core:Promise.resolve({loadProject:async text=>s.load_project(text),printPlanRender:async(base,edits)=>render(base,edits)})}};
}
test('accepted metadata refresh keeps piece positions and verifies against its own header design, without cold planning',async t=>{
 const {project}=printBrowserFixture();project.print_items={version:1,template:'strip',all:{},sheets:{},added:[]};delete project.print_sheets;
 const h=engine(project);
 try{
  const first=h.plan(),base=structuredClone(first.plan),model=refresh(h.app,base,first);
  const sample=base.strips.find(s=>s.sheet===0).sample;
  project.sample_metadata={...project.sample_metadata,[sample]:{mineral:'Invented print detail'}};
  await model.run();assert.equal(h.app.error,undefined);
  assert.deepEqual(model.base.strips,base.strips,'typing details does not repack accepted pieces');
  const actual=h.screen(model.result),cold=h.plan();
  assert.notDeepEqual(cold.plan.strips,model.base.strips,'Make sheets uses the larger header budget');
  const captured=[];
  const independent={...wasm,Session:class extends wasm.Session {
   print_sheets_lazy(){throw Error('Oracle must never cold-plan');}
   print_plan_lazy(plan,...args){captured.push(JSON.parse(plan));return super.print_plan_lazy(plan,...args);}
  }};
  const expected=freshPrintPage(independent,{project:printProject(project,h.app.spots,h.app.printLabels),automaticPlan:model.base,style:'sheets',grains:h.ui.grains,tone:h.ui.tone,page:0});
  assert.deepEqual(captured[0].strips,model.base.strips);assert.deepEqual(captured[0].meta.sample_metadata,project.sample_metadata);assert.deepEqual(captured[0].params,JSON.parse(JSON.stringify(model.result.plan.params)));
  {const a=canonicalPrintPage(actual.svg),b=canonicalPrintPage(expected.svg);if(a!==b){let i=0;while(a[i]===b[i])i++;assert.fail(JSON.stringify({i,actual:a.slice(i-90,i+250),expected:b.slice(i-90,i+250)}));}}assert.deepEqual(actual.items,expected.items);
  const details=actual.items.items.filter(i=>i.kind==='text' && i.resolved?.includes('Invented print detail'));
  assert.ok(details.length,'the refreshed mineral text is measured');
  const pieces=model.result.plan.strips.filter(s=>s.sheet===0 && !s.hidden);
  const overlaps=details.flatMap(i=>pieces.filter(s=>i.x<s.origin_mm[0]+s.size_mm[0] && i.x+i.w>s.origin_mm[0] && i.y<s.origin_mm[1]+s.size_mm[1] && i.y+i.h>s.origin_mm[1]).map(s=>({item:i.id,y:i.y,h:i.h,pieceY:s.origin_mm[1]})));
  t.diagnostic(JSON.stringify({header_overlaps:overlaps,piece_y:pieces[0].origin_mm[1],cold_piece_y:cold.plan.strips[0].origin_mm[1]}));
  // Report pre-existing main overlap; never alter output to make this pass.
  assert.equal(overlaps.length,details.filter(i=>i.overlaps?.some(id=>id.startsWith('band.'))).length,'geometric check agrees with the engine overlap warning');
 }finally{h.s.free();}
});
for(const style of ['sheets','spots'])test(`real wasm oracle: ${style}, accepted recipe, label drag and label size`,async()=>{
 const project=printSpeedMount(JSON.parse(wasm.default_params())),h=engine(project);
 try{
  const first=h.plan();let base=first.plan,model,lastResult,previousSvg;
  // The saved recipe predates the current frame timestamp.
  const stale=structuredClone(base);stale.params.printed='old saved base';
  project.print_sheets=makePrintEdits(stale,[{op:'label',strip:base.strips[0].key,text:'Invented accepted recipe'}],stale,[],true);
  for(const operation of ['style','label drag','label size']){
   if(operation==='label drag'){
    const frame=h.screen(lastResult);const report=frame.spot_labels?.[0] ?? frame.spots?.report ?? model.result.stats.spot_labels?.[0] ?? model.result.registration.spot_labels?.[0];
    const label=report?.labels[0];assert.ok(label,'named placed spot exists');
    h.app.printLabels=pinLabel(h.app.printLabels,label,[label.anchor_mm[0]+5,label.anchor_mm[1]+4]);
   }
   if(operation==='label size')h.app.printLabels={...h.app.printLabels,size_mm:4};
   project.print_sheets=makePrintEdits(base,project.print_sheets.edits,base,[],true);
   const modelNext=refresh(h.app,base,first,style);await modelNext.run();assert.equal(h.app.error,undefined);
   base=modelNext.base;model=modelNext;
   project.print_sheets=makePrintEdits(base,project.print_sheets.edits,base,[],true);
   const actualResult=modelNext.result,actual=h.screen(actualResult);
   assert.equal(actualResult.dropped?.length??0,0,JSON.stringify(actualResult.dropped));
   const expected=freshPrintPage(wasm,{project:printProject(project,h.app.spots,h.app.printLabels),automaticPlan:base,style,grains:h.ui.grains,tone:h.ui.tone,page:0});
   const shown=canonicalPrintPage(actual.svg),wanted=canonicalPrintPage(expected.svg);
   if(shown!==wanted){let at=0;while(shown[at]===wanted[at])at++;assert.fail(JSON.stringify({style,operation,at,shown:shown.slice(at-70,at+150),expected:wanted.slice(at-70,at+150)}));}
   assert.deepEqual(actual.items,expected.items);
   assert.ok(expected.svg.includes('data-spot-label'));
   lastResult=actualResult;
   if(style==='spots'){assert.equal(actualResult.plan.params.planner_version,2);assert.equal(actualResult.plan.params.template,undefined);assert.deepEqual(actualResult.plan.params.print_items,project.print_items);assert.equal(base.params.planner_version,3);}
   if(operation!=='style')assert.notEqual(canonicalPrintPage(expected.svg),previousSvg,`${operation} changes the actual painted labels`);
   if(operation==='label drag'){assert.ok(Object.keys(h.app.printLabels.pins).length);assert.deepEqual(actualResult.plan.print_labels.pins,h.app.printLabels.pins);}
   if(operation==='label size'){
    const labels=[...expected.svg.matchAll(/<text\b[^>]*data-spot-label[^>]*>/g)];assert.ok(labels.length);
    for(const [tag] of labels)assert.match(tag,/font-size="4"/);
   }
   previousSvg=canonicalPrintPage(expected.svg);
  }
 }finally{h.s.free();}
});

// A presentation must never replace the accepted cutting recipe, even on the
// default design (no project.print_items from which to recover a template).
test('OPS10: sheets → spots → sheets retains the accepted cut and exact displayed page',async()=>{
 const project=printSpeedMount(JSON.parse(wasm.default_params()));delete project.print_items;
 const h=engine(project),unchanged=JSON.stringify(project);
 try {
  const first=h.plan(),accepted=structuredClone(first.plan),settings=structuredClone(accepted.params);
  const expected=h.screen(h.render(accepted));let base=accepted,current=first;
  for(const style of ['spots','sheets','spots','sheets']) {
   const model=refresh(h.app,base,current,style,settings);await model.run();
   assert.equal(h.app.error,undefined);base=model.base;current=model.result;
   assert.deepEqual(base,accepted,'accepted cut and params stay untouched by presentation');
   if(style==='sheets') {
    assert.deepEqual(current.plan.params,first.plan.params);
    assert.equal(canonicalPrintPage(h.screen(current).svg),canonicalPrintPage(expected.svg));
    assert.deepEqual(h.screen(current).items,expected.items);
   }
  }
  assert.equal(JSON.stringify(project),unchanged);
 } finally {h.s.free();}
});

test('OPS10: independent oracle rejects a shown v2 plan even when automaticPlan is also corrupted',()=>{
 const project=printSpeedMount(JSON.parse(wasm.default_params())),h=engine(project);
 try {
  const accepted=h.plan().plan,wrong={...accepted,params:{...accepted.params,template:undefined,planner_version:2}};
  assert.throws(()=>freshPrintPage(wasm,{project,automaticPlan:wrong,shownPlan:wrong,controls:defaultPrintSheet(project),style:'sheets',grains:h.ui.grains,tone:h.ui.tone,page:0}),/does not match the requested/);
 } finally {h.s.free();}
});
const digest=value=>createHash('sha256').update(typeof value==='string'||value instanceof Uint8Array?value:JSON.stringify(value)).digest('hex');
function outputBytes(h,r,page) {
 const s=h.s,id=r.job_id;s.print_task(id,'accept',0);
 const output={plan:digest(r.plan),screen:digest(s.print_task(id,'screen',page))};
 for(let p=0;p<r.pages.length;p++)s.print_task(id,'quality',p);
 output.print=digest(s.print_task(id,'full',0));output.registration=digest(s.print_task(id,'summary',0));
 s.print_task(id,'pdf_begin',0);
 for(let p=0;p<r.pages.length;p++)s.print_task(id,'pdf_prepare',p);
 for(let p=0;p<r.pages.length;p++)s.print_task(id,'pdf_page',p);
 output.pdf=digest(s.print_task(id,'pdf_finish',0));return output;
}
for(const template of ['strip','header','side','corner','bottom'])test(`OPS10: ${template} saved edits, added text, labels, metadata and page 2 survive exact output round trips`,async()=>{
 const {project,pixels}=printBrowserFixture();delete project.print_sheets;
 project.print_items={version:1,template,all:{},sheets:{},added:[{id:'added.ops10',kind:'text',scope:'all',x:90,y:8,w:25,h:6,runs:[{text:'Invented OPS10'}]}]};
 const grains=Object.values(project.grainatlas_ui.grains).flat(),area=project.areas[0];
 project.grainatlas_ui.spots=grains.slice(0,3).map((g,n)=>({id:`50000000-0000-4000-8000-${String(n+1).padStart(12,'0')}`,area_id:area.id,sample:g.sample??area.sample,name:`S1-00000${n+1}`,grain_id:g.id,grain_number:g.number,n:1,x_um:g.centroid_um[0],y_um:g.centroid_um[1],diameter_um:20,kind:'spot',created:'',created_by:'',comment:''}));
 const h=engine(project);
 try {
  h.s.load_bundle_area(area.id,area.mosaic.w,area.mosaic.h,pixels);
  const first=h.plan(),base=structuredClone(first.plan),settings={...defaultPrintSheet(project),...base.params,spots:'placed'};
  const edits=[{op:'label',strip:base.strips[0].key,text:'Invented saved strip'},{op:'add_sheet',at:first.pages.length}];
  project.print_sheets=makePrintEdits(base,edits,base,[],true);
  const saved=JSON.stringify(project.print_sheets),page=1;
  let current=first;
  for(const [n,spot_names] of ['short','full'].entries()) {
   settings.spot_names=spot_names;settings.grain_labels=!!n;
   const initial=refresh(h.app,base,current,'sheets',settings,page);await initial.run();assert.equal(h.app.error,undefined);current=initial.result;
   const label=h.screen(current).spot_page?.report?.labels[0] ?? current.registration.spot_labels?.[0]?.labels[0];
   assert.ok(label,'invented placed spot has a label');
   h.app.printLabels=pinLabel({...h.app.printLabels,size_mm:3},label,[label.anchor_mm[0]+2,label.anchor_mm[1]+1]);
   // Compare against never switching, at the same timestamp and current inputs.
   const expected=refresh(h.app,base,current,'sheets',settings,page);await expected.run();assert.equal(h.app.error,undefined);
   const baseline=outputBytes(h,expected.result,page),unchanged=JSON.stringify(project);
   for(const style of ['spots','sheets','spots','sheets']) {
    const model=refresh(h.app,base,current,style,settings,page);await model.run();assert.equal(h.app.error,undefined);current=model.result;
    assert.deepEqual(model.base,base);assert.equal(current.dropped?.length??0,0);
    if(style==='sheets')assert.deepEqual(outputBytes(h,current,page),baseline);
   }
   assert.equal(JSON.stringify(project),unchanged);assert.equal(JSON.stringify(project.print_sheets),saved);
  }
  const spots=refresh(h.app,base,current,'spots',settings,page);await spots.run();current=spots.result;
  project.sample_metadata={[area.sample??area.name]:{mineral:'Invented metadata while in spots'}};
  const changed=refresh(h.app,base,current,'spots',settings,page);await changed.run();assert.equal(h.app.error,undefined);
  const returned=refresh(h.app,base,changed.result,'sheets',settings,page);await returned.run();assert.equal(h.app.error,undefined);
  const returnedBytes=outputBytes(h,returned.result,page);
  const direct=refresh(h.app,base,first,'sheets',settings,page);await direct.run();assert.equal(h.app.error,undefined);
  assert.deepEqual(returnedBytes,outputBytes(h,direct.result,page));
  assert.equal(JSON.stringify(project.print_sheets),saved);
 } finally {h.s.free();}
});


test('OPS11: seven-sample toggles, Arrange and ArrowRight agree with the fresh page oracle',async()=>{
 const {record:project}=sevenSamplePrintFixture(printBrowserFixture().project);
 project.grainatlas_ui.spots=project.areas.flatMap((a,n)=>project.grainatlas_ui.grains[a.id].slice(0,4).map((g,i)=>({id:`50000000-0000-4000-8000-${String(n*100+i+1).padStart(12,'0')}`,area_id:a.id,name:`Invented spot ${n}-${i}`,sample:a.sample,grain_id:g.id,grain_number:g.number,n:1,x_um:g.centroid_um[0],y_um:g.centroid_um[1],diameter_um:25})));
 const h=engine(project);
 try {
  let current=h.plan();const accepted=current.plan,settings=structuredClone(accepted.params);
  for(const [field,value] of [['spot_names','short'],['spot_names','full'],['spots','none'],['spots','placed'],['grain_labels',true]]) {
   settings[field]=value;project.print_sheets={version:3,params:{...settings},um_per_mm:current.plan.um_per_mm,edits:[]};
   const model=refresh(h.app,accepted,current,'sheets',settings);await model.run();assert.equal(h.app.error,undefined);current=model.result;
  }
  const base=presentedPrintPlan(accepted,settings,'sheets',project.print_items,h.ui.spots,h.app.printLabels);
  const first=current.plan.strips.find(s=>!s.hidden && s.sheet===0);
  const edits=[{op:'arrange'},{op:'transform',pieces:[{strip:first.key,sheet:first.sheet,origin_mm:[first.origin_mm[0]+1,first.origin_mm[1]],scale:1,rotation_deg:0}]}];
  const input=makePrintEdits(base,edits,current.plan,[],false);
  current=h.render(base,input);
  const saveFrom=source.indexOf('  function storeHistory()'),saveTo=source.indexOf('  function historyRendered()',saveFrom);
  const save=ts.transpileModule(source.slice(saveFrom,saveTo),{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
  new Function('app','automaticPlan','sheet','sheets','history','presentedPrintPlan','storePrintEdits',`const $state={snapshot:v=>v},style='sheets',compactEditing=false,editor={arrange:true};let savedDrops=[];const historyRendered=()=>{};${save};storeHistory();`)
   ({...h.app,readOnly:false,persist(){}},accepted,settings,current,{edits},presentedPrintPlan,storePrintEdits);
  // Layout.storeHistory persists the recipe, then its controls effect reads it.
  Object.assign(settings,{spots:project.print_sheets.params.spots,spot_names:project.print_sheets.params.spot_names,grain_labels:project.print_sheets.params.grain_labels});
  const actual=h.screen(current),fresh=freshPrintPage(wasm,{project:printProject(project,h.ui.spots,h.app.printLabels),automaticPlan:accepted,controls:settings,shownPlan:current.plan,style:'sheets',grains:h.ui.grains,tone:h.ui.tone,page:0});
  const shown=canonicalPrintPage(actual.svg),expected=canonicalPrintPage(fresh.svg);let at=0;while(at<shown.length && shown[at]===expected[at])at++;
  assert.equal(shown===expected,true,JSON.stringify({at,shown:shown.slice(at-80,at+180),expected:expected.slice(at-80,at+180)}));
 } finally {h.s.free();}
});
