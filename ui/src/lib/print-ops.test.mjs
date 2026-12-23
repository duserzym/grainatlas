import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {CoreWorkQueue} from './core/work-queue.ts';
import {PrintInputTransport,WorkerPrintInputs,WorkerPrintResults,PrintResults} from './core/print-transport.ts';
import {GrainTransport,WorkerGrains} from './core/transport.ts';
import {makePrintEdits,collectAnchors,storePrintEdits} from './strip-edit.ts';
import {savedProjectJSON,savedDraftJSON} from './saved-json.ts';
import {projectPrintRecipe} from './project-print.ts';
import {printSpeedMount} from './print-speed-mount.ts';
const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
import {initSync,Session,default_params} from './core/pkg/grainatlas.js';
const {current}=await import('./store.svelte.ts');
initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
const project=printSpeedMount(JSON.parse(default_params())),ui=project.grainatlas_ui;
const session=new Session('Invented operations');session.load_project(JSON.stringify(project));
const result=JSON.parse(session.print_sheets_open(JSON.stringify(printFileParams(defaultPrintSheet(project),'Invented')),JSON.stringify(ui.grains),JSON.stringify(ui.tone),''));session.free();
const plan=result.plan;
const oldRecipe=(edits,current=plan)=>JSON.parse(JSON.stringify({version:3,params:plan.params,um_per_mm:plan.um_per_mm,edits,anchors:collectAnchors([plan,current]),base_plan:current.edit_base ?? plan.edit_base ?? plan}));
const hash=value=>createHash('sha256').update(value).digest('hex');
test('33-page mount: replay transport, saved recipe, project, draft, undo and redo keep exact bytes',()=>{
 assert.equal(result.pages.length,33);assert.equal(Object.values(ui.grains).flat().length,2183);assert.equal(ui.spots.length,341);
 const sender=new PrintInputTransport(),receiver=new WorkerPrintInputs(),grains=new GrainTransport(),worker=new WorkerGrains();
 const app=current();app.loadingProject=true;app.project=structuredClone(project);app.adopt(app.project);app.clearHistory();
 const registered=JSON.stringify({grains:app.grains,spots:app.spots,labels:app.labels});
 const initial=JSON.stringify(app.fullProject(false)),history=[];
 const actions=[{op:'lock',target:{strips:[plan.strips[0].key]},locked:true},{op:'add_sheet',at:33},{op:'move_sheet',from:33,to:32}];
 for(let n=0;n<actions.length;n++) {
  const edits=actions.slice(0,n+1),recipe=makePrintEdits(plan,edits,plan,[],true),expected=oldRecipe(edits);
  assert.equal(JSON.stringify(recipe),JSON.stringify(expected));assert.equal(recipe.base_plan,plan);
  const input={plan:{...plan,params:{...plan.params}},edits:recipe,grains:app.grains,tone:ui.tone};
  const p=sender.prepare('printPlanRender',input),g=grains.prepare('printPlanRender',p.args);
  const wire=structuredClone({args:g.args,grainKeys:g.grainKeys,grainOutlines:g.grainOutlines,reuse:p.reuse},{transfer:g.transfers});
  const received=receiver.receive('printPlanRender',worker.receive('printPlanRender',wire.args,wire.grainKeys,wire.grainOutlines),wire.reuse);
  p.commit();g.commit();{const a=JSON.stringify(received),b=JSON.stringify(input);if(a!==b){let at=0;while(a[at]===b[at])at++;assert.fail(`Transport bytes differ at ${at}: received ${a.slice(at-50,at+150)}; expected ${b.slice(at-50,at+150)}`);}}
  if(n)assert.ok(p.reuse.includes('edits.base_plan'));
  app.checkpoint();storePrintEdits(app,plan,edits,plan,true);
  const full=app.fullProject(false),saved=savedProjectJSON(full);
  assert.equal(saved.text,JSON.stringify(full));assert.equal(saved.quoted,JSON.stringify(saved.text));
  assert.equal(JSON.stringify(full.print_sheets),JSON.stringify(expected));
  const draft={uuid:project.uuid,pending:null,print_recipe:projectPrintRecipe(full)};
  const encoded=savedDraftJSON(draft);assert.equal(encoded.text,JSON.stringify(draft));assert.equal(encoded.quoted,JSON.stringify(encoded.text));
  assert.equal(JSON.stringify(draft.print_recipe.print_sheets),JSON.stringify(expected));
  history.push(JSON.stringify(full));
 }
 for(let n=history.length-2;n>=-1;n--){app.undo();assert.equal(JSON.stringify(app.fullProject(false)),n<0?initial:history[n]);}
 for(const expected of history){app.redo();assert.equal(JSON.stringify(app.fullProject(false)),expected);}
 assert.equal(JSON.stringify({grains:app.grains,spots:app.spots,labels:app.labels}),registered);
 console.log(JSON.stringify({name:'33-page exact recipe/history',pages:33,grains:2183,spots:341,registered_sha256:hash(registered)}));
});
test('failed print send does not advance reuse and a missing predecessor fails explicitly',()=>{
 const sender=new PrintInputTransport(),input={plan,edits:oldRecipe([{op:'add_sheet',at:33}])};
 sender.prepare('printPlanRender',input);assert.deepEqual(sender.prepare('printPlanRender',input).reuse,[]);
 const p=sender.prepare('printPlanRender',input);p.commit();const next=sender.prepare('printPlanRender',input);
 assert.ok(next.reuse.length>0);assert.throws(()=>new WorkerPrintInputs().receive('printPlanRender',structuredClone(next.args),next.reuse),/predecessor/);
 sender.clear();assert.deepEqual(sender.prepare('printPlanRender',input).reuse,[]);
});
test('foreground overtakes idle mailbox work; idle jobs are serial and failures release admission',async()=>{
 const q=new CoreWorkQueue(),order=[];let finish;
 const active=q.run(()=>new Promise(resolve=>{order.push('active');finish=resolve;}));
 await Promise.resolve();
 const a=q.run(async()=>{order.push('thumbnail');},true),b=q.run(async()=>{order.push('area');throw Error('invented failure');},true);
 const failure=assert.rejects(b,/invented failure/);
 const visible=q.run(async()=>{order.push('visible');}),edit=q.run(async()=>{order.push('edit');});
 finish();await Promise.all([active,a,failure,visible,edit]);assert.deepEqual(order,['active','visible','edit','thumbnail','area']);
 await q.run(async()=>order.push('retry'));assert.equal(order.at(-1),'retry');
});

test('automatic Arrange wrappers preserve every renderer byte and never modify the plan',async()=>{
 const {automaticPieceMarkup}=await import('./arrange-page-parts.ts');
 const strip=plan.strips[0],key=JSON.stringify([strip.key.area,strip.key.grains_hash,strip.key.split]);
 const svg='<svg><rect fill="white"/><image data-band-frame="true" href="grainatlas-frame:0"/><image href="grainatlas-band:0"/><g data-page-items="1"><text>Invented name</text></g></svg>';
 const before=JSON.stringify(plan),wrapped=automaticPieceMarkup(svg,plan);
 assert.ok(wrapped.includes(`data-piece="${key.replaceAll('"','&quot;')}"`));
 assert.equal(wrapped.replace(/<g data-piece="[^"]*">(.*?)<\/g>/g,'$1'),svg);
 assert.ok(wrapped.includes('</g><g data-page-items='));
 assert.equal(automaticPieceMarkup(wrapped,plan),wrapped);assert.equal(JSON.stringify(plan),before);
});


test('engine reply bases share history identity only when every byte matches, including reset and missing predecessor',()=>{
 const sender=new WorkerPrintResults(),receiver=new PrintResults();
 const value={pages:['invented'],plan:{edit_base:plan}},expected=JSON.stringify(value);
 const first=receiver.receive(structuredClone(sender.prepare(value)));
 const packed=sender.prepare(structuredClone(value));
 assert.equal(packed.plan.edit_base,null);
 const second=receiver.receive(structuredClone(packed));
 assert.equal(JSON.stringify(second),expected);assert.equal(second.plan.edit_base,first.plan.edit_base);
 assert.throws(()=>new PrintResults().receive(packed),/predecessor/);
 const different={pages:['invented'],plan:{edit_base:{...plan,um_per_mm:plan.um_per_mm+1}}};
 const changed=receiver.receive(structuredClone(sender.prepare(different)));
 assert.equal(JSON.stringify(changed),JSON.stringify(different));assert.notEqual(changed.plan.edit_base,first.plan.edit_base);
 sender.clear();assert.ok(sender.prepare(different).plan.edit_base);
 receiver.clear();assert.throws(()=>receiver.receive(packed),/predecessor/);
 assert.equal(sender.prepare({pages:[],plan:{edit_base:null}}).plan.edit_base,null);
 assert.ok(sender.prepare(value).plan.edit_base);
});
test('a visible page reservation keeps idle work out of tile/decode gaps, while a required full area can progress',async()=>{
 const q=new CoreWorkQueue(),order=[],release=q.reserveForeground();
 const area=q.run(async()=>order.push('required area'),true,'area:invented');
 const thumbnail=q.run(async()=>order.push('thumbnail'),true);
 await new Promise(resolve=>setTimeout(resolve,5));assert.deepEqual(order,[]);
 await q.run(async()=>order.push('frame'));
 const dependency=q.allowDependency('area:invented');await area;dependency();dependency();
 await q.run(async()=>order.push('pictures'));assert.deepEqual(order,['frame','required area','pictures']);
 release();release();await thumbnail;assert.deepEqual(order,['frame','required area','pictures','thumbnail']);
});
