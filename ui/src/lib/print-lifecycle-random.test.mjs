import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import {assertPageGeometry} from './print-geometry.test-support.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PrintJobs,restoredPrintItems} from './core/print-jobs.ts';
import {CoreWorkQueue} from './core/work-queue.ts';
import {printSpeedMount} from './print-speed-mount.ts';
const {printPresentationParams,presentedPrintEdits,presentedPrintPlan}=await import('./print-presentation.ts');
import {readLabelOptions} from './print-labels.ts';
import {makePrintEdits} from './strip-edit.ts';
const {publication,flushPublication}=await import('./print-publication.test-support.mjs');
const {pageOracle}=await import('./print-oracle.test-support.mjs');
const {canonicalPrintPage}=await import('./print-page-canonical.ts');
const {PrintScreen}=await import('./print-screen.ts');
const {patchItems,emptyItems,readItems}=await import('./page-items/model.ts');
const {PrintFrameMerge}=await import('./print-cache.ts');
const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
import * as wasm from './core/pkg/grainatlas.js';
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});

// Every step also draws the page afresh in a second engine, so 300 steps take
// minutes. The default keeps release builds short; run all 300 before a push
// that changes printing: PRINT_LIFECYCLE_STEPS=300.
const STEPS=Number(process.env.PRINT_LIFECYCLE_STEPS??100);
test(`seeded ${STEPS}-step real-wasm lifecycle: idle retirement, edits, undo, repack, pages, scale, zoom and late identical loads`,{timeout:900000},async t=>{
 const seed=0x50a71e;let state=seed;const random=n=>{state^=state<<13;state^=state>>>17;state^=state<<5;return (state>>>0)%n;};
 const started=performance.now(),timings={operations:0,publication:0,oracle_wait:0,invariant:0};
 const invariants=[];let verified=0;
 const project=printSpeedMount(JSON.parse(wasm.default_params())),ui=project.grainatlas_ui,original=JSON.stringify(project);
 let expectedProject=original;
 const oracle=pageOracle({project,grains:ui.grains,tone:ui.tone},2);
 const session=new wasm.Session('Invented randomized lifecycle'),jobs=new PrintJobs(),queue=new CoreWorkQueue();
 session.load_project(original);
 const grains=JSON.stringify(ui.grains),tones=JSON.stringify(ui.tone),params={...printFileParams(defaultPrintSheet(project),'Invented'),printed:'fixed'};
 const frames=new PrintFrameMerge();
 let screen,harness;
 const pending=new Set();let delayState=seed^0x6a09e667,scheduled=0,lastReply=0,reordered=0;
 const delayed=value=>{delayState^=delayState<<13;delayState^=delayState>>>17;delayState^=delayState<<5;const order=++scheduled;
  const task=new Promise(resolve=>setTimeout(()=>{if(order<lastReply)reordered++;lastReply=Math.max(lastReply,order);resolve(value);},(delayState>>>0)%5));pending.add(task);void task.finally(()=>pending.delete(task));return task;};
 const core={printTask:(id,action,p)=>jobs.task(id,action,invoke,p),printPageItems:(plan,data,sheet)=>delayed(JSON.parse(session.print_page_items(plan?JSON.stringify(plan):'',JSON.stringify(data??null),sheet)))};
 const settle=async()=>{for(let n=0;n<50;n++){await harness.settle();if(!pending.size)return;await Promise.all([...pending]);}throw Error("Publication did not settle");};
 const publish=async()=>{
  const owner=screen;
  if(!owner)return;
  harness.value.set(owner.display(current,page),owner,page);
  await owner.show(current.pages[page],page,current.pages.length,()=>{if(screen===owner)harness.value.set(owner.display(current,page),owner,page);});
  await settle();
 };
 let design=project.print_items,style='sheets';const labels=readLabelOptions(ui);
 let candidateRequest,acceptedRequest,base,edits=[],redo=[],current,lastDropped=[],page=0,restores=0,retired=0;const counts={},applied={hide:0,show:0,unplace:0,remove_page:0,first_piece:0},loaded=new Set();
 const invoke=(id,action,p,signal)=>queue.run(async()=>session.print_task(id,action,p),false,undefined,signal).then(delayed);
 const idle=(id,action,p,signal,foreground)=>queue.run(async()=>session.print_task(id,action,p),!foreground && action!=='accept',undefined,signal).then(delayed);
 const recover=(plan,input,items,frame)=>{
  const value=items===undefined?plan:{...plan,params:{...plan.params,print_items:items}};
  const r=frames.accept(JSON.parse(session.print_plan_lazy(JSON.stringify(value),JSON.stringify(restoredPrintItems(input,items)),grains,tones,frame)));
  return jobs.remember(r,async local=>{restores++;return recover(plan,input,local===undefined?items:local,frame);});
 };
 const render=(snapshot,items)=>{
  if(!base){const fresh=frames.accept(JSON.parse(session.print_sheets_lazy(JSON.stringify(printPresentationParams(params,style,design)),grains,tones,'',page)));base=fresh.plan;session.print_task(fresh.job_id,'cancel',0);}
  const snapshotItems=items===undefined?design:items;
  const plan=base?presentedPrintPlan(base,params,style,snapshotItems,ui.spots,labels):undefined;
  // Preserve old identities just as the editor's saved envelope does. Later
  // unplace/repack steps may remove a piece referenced by an earlier action.
  const anchors=acceptedRequest?.input?.anchors??[];
  const input=base?presentedPrintEdits(plan,makePrintEdits(plan,snapshot,current?.plan??plan,anchors,true),design):null;
  const r=frames.accept(JSON.parse(base?session.print_plan_lazy(JSON.stringify(plan),JSON.stringify(input),grains,tones,page):session.print_sheets_lazy(JSON.stringify(printPresentationParams(params,style,design)),grains,tones,'',page)));
  if(!base)base=r.plan;
  // Like WasmCore/TauriCore, recovery owns the captured base and recipe. It
  // must not reconstruct them from a later history or a later edit_base.
  const capturedPlan=plan??base,capturedInput=input??makePrintEdits(base,snapshot,base,anchors,true),capturedPage=page;
  candidateRequest={plan:capturedPlan,input:capturedInput};
  return jobs.remember(r,async local=>{restores++;return recover(capturedPlan,capturedInput,local===undefined?snapshotItems:local,capturedPage);});
 };
 const replace=async (next,acceptDrops=false)=>{
  const old=current,r=render(next);
  const pageEdit=next.length===edits.length+1 && edits.every((edit,i)=>edit===next[i])
   && ['transform_page','auto_arrange_page'].includes(next.at(-1)?.op);
  lastDropped=r.dropped??[];
  if(r.dropped?.length){if(!acceptDrops){await jobs.task(r.job_id,'cancel',invoke);return false;}const dropped=new Set(r.dropped.map(d=>d.index));next=next.filter((_,index)=>!dropped.has(index));}
  if(pageEdit)assertPageGeometry(r,old);
  await jobs.task(r.job_id,'accept',invoke);acceptedRequest=candidateRequest;current=r;edits=next;page=Math.min(page,r.pages.length-1);
  if(old)await jobs.task(old.job_id,'cancel',invoke);
  const previous=screen;screen=new PrintScreen(core,r.job_id,()=>{},r);screen.ready=async()=>{};
  if(!harness)harness=publication(r,screen,core,page);
  else harness.value.set(r,screen,page);
  previous?.release();return true;
 };
 try {
  await replace([]);await publish();assert.equal(current.pages.length,33);
  for(let step=0;step<STEPS;step++) {
   const operationAt=performance.now();
   const release=queue.reserveForeground(),controller=new AbortController();
   const id=current.job_id;
   const late=Array.from({length:1+random(3)},()=>jobs.task(id,random(2)?'screen':'notices',idle,random(current.pages.length),controller.signal));
   const outcomes=Promise.allSettled(late);
   const op=random(23);counts[op]=(counts[op]??0)+1;
   if(op===0){redo=[];await replace([...edits,{op:'lock',target:{strips:[current.plan.strips[0].key]},locked:!!random(2)}]);}
   if(op===1 && edits.length){redo.push(edits.at(-1));await replace(edits.slice(0,-1));}
   if(op===2 && redo.length)await replace([...edits,redo.pop()]);
   if(op===3)await replace([...edits,{op:'repack'}]);
   if(op===4)await replace([...edits,{op:'add_sheet',at:current.pages.length}]);
   if(op===5){
    if(current.pages.length<=33)await replace([...edits,{op:'add_sheet',at:current.pages.length}]);
    if(await replace([...edits,{op:'remove_sheet',sheet:current.pages.length-1}]))applied.remove_page++;
   }
   if(op===6)page=random(current.pages.length);
   if(op===7){await jobs.task(current.job_id,'screen',invoke,page);if(loaded.has('a0'))await jobs.task(current.job_id,'sharp:3200',invoke,0);}
   if(op===8){const area=project.areas[random(6)],m=area.mosaic;await queue.run(async()=>session.load_bundle_area(area.id,m.w,m.h,new Uint8Array(m.w*m.h).fill(127)));loaded.add(area.id);}
   if(op===9){await queue.run(async()=>session.print_task(jobs.id(current.job_id),'cancel',0));await jobs.task(current.job_id,'screen',invoke,page);}
   if(op===10)await replace([...edits,{op:'scale_section',strips:[current.plan.strips[0].key],um_per_mm:6+random(3)}]);
   if(op===11)await replace([...edits,{op:'rerun'}]);
   if(op===12)await replace([...edits,{op:'label',strip:current.plan.strips[0].key,text:`Invented random strip ${step}`}]);
   if(op===13){const strip=current.plan.strips.find(s=>!s.hidden && s.sheet===page),band=strip?.bands[0];if(band)await replace([...edits,{op:'crop',band:band.key,mosaic_rect_um:[band.mosaic_rect_um[0]+1,...band.mosaic_rect_um.slice(1)]}]);}
   if(op===14)await replace([...edits,{op:'arrange'}]);
   if(op===15){
    // Both completion orders are legal: old screen before item measurement or
    // item measurement before the old screen. The component publishes them.
    const displayed=screen.display(current,page),previous=screen;
    screen=new PrintScreen(core,current.job_id,()=>{},current);screen.ready=async()=>{};
    harness.value.set(current,screen,page);previous.release();
    const owner=screen,stale=owner.show(current.pages[page],page,current.pages.length,()=>{if(screen===owner)harness.value.set(owner.display(current,page),owner,page);});
    await Promise.resolve();
    const old=displayed.items?.find(p=>p.sheet===page+1),item=old?.items.find(i=>i.kind==='text' && !i.true_scale);
    if(item){
     design=patchItems(readItems(design)??emptyItems(current.plan.params.template),[item.id],{x:item.x+.1,w:Math.max(1,item.w-.1)},old.key,'sheet');
     const measured=await jobs.items(design,()=>core.printPageItems(null,design,page+1),id=>jobs.task(id,'accept',invoke));
     const inner=svg=>svg.replace(/^\s*<svg\b[^>]*>/,'').replace(/<\/svg>\s*$/,'');
     const pages=displayed.pages.slice();pages[page]=pages[page].replace(inner(old.svg),inner(measured.svg));
     current={...current,pages,items:displayed.items.map(p=>p.sheet===page+1?measured:p),plan:{...current.plan,params:{...current.plan.params,print_items:design}}};
     screen.updateItems(current);harness.value.set(screen.display(current,page),screen,page);
    }
    await stale;
   }
   if(op===16){const strip=current.plan.strips.find(s=>!s.hidden);if(strip && await replace([...edits,{op:'hide',strip:strip.key}]))applied.hide++;}
   if(op===17){
    if(!current.plan.strips.some(s=>s.hidden)){const strip=current.plan.strips.find(s=>!s.hidden);if(strip && await replace([...edits,{op:'hide',strip:strip.key}]))applied.hide++;}
    const strip=current.plan.strips.find(s=>s.hidden);if(strip && await replace([...edits,{op:'show',strip:strip.key}]))applied.show++;
   }
   if(op===18){const strip=current.plan.strips.find(s=>!s.hidden && s.bands.some(b=>b.grains.length)),grain=strip?.bands.find(b=>b.grains.length)?.grains[0];if(grain && await replace([...edits,{op:'unplace_grains',area:strip.area,grains:[grain]}]))applied.unplace++;}
   if(op===19){style=style==='sheets'?'spots':'sheets';await replace(edits,true);}
   if(op===20){project.sample_metadata=Object.fromEntries(project.areas.map(a=>[a.sample,{mineral:`Invented random mineral ${step}`,location:'Invented random location',note:'Invented note '.repeat(8)}]));session.load_project(JSON.stringify(project));expectedProject=JSON.stringify(project);await replace(edits,true);}
   if(op===21){base=undefined;await replace(edits,true);}
   if(op===22){
    const plan=current.plan,strip=plan.strips.find(s=>!s.hidden && !s.locked && !plan.locked_sheets?.includes(s.sheet)
     && plan.strips.filter(other=>!other.hidden && other.sheet===s.sheet).length===1);
    if(strip){
     const body=plan.sheet_bodies[strip.sheet].body_rect_mm;
     const piece={strip:strip.key,sheet:strip.sheet,origin_mm:[body[0]+2,body[1]+2],scale:Math.min(.5,30/Math.max(...strip.size_mm))*(strip.transform?.scale??1),rotation_deg:[0,5,90][random(3)]};
     const accepted=await replace([...edits,{op:'transform_page',pieces:[piece]}]);
     assert.equal(accepted,true,`step ${step}: a fitting first-piece edit must apply: ${JSON.stringify(lastDropped)}`);
     applied.first_piece++;redo=[];
    }
   }
   const expectedPage=oracle.page(acceptedRequest.plan,page,acceptedRequest.input,{style,controls:params,shownPlan:current.plan,design,details:project.sample_metadata,expectedDropped:current.dropped??[]}).catch(error=>{throw Error(`step ${step}, operation ${op}: ${error}`);});void expectedPage.catch(()=>{});
   if(random(2))controller.abort();
   release();
   for(const result of await outcomes)if(result.status==='rejected'){assert.equal(result.reason.name,'AbortError',`step ${step}: ${result.reason}`);retired++;}
   // Let the real component own the visible request. Probing the same screen
   // first would warm the engine and hide the very publication races we test.
   timings.operations+=performance.now()-operationAt;const publicationAt=performance.now();
   // Bound verification to two captured pages. A cold oracle may overlap two
   // independent engine operations; it never gates the next request merely
   // because that request completes faster than the previous cold replay.
   const waitAt=performance.now();if(invariants.length>=2)await invariants.shift();timings.oracle_wait+=performance.now()-waitAt;
   await publish();
   assert.equal(screen.error,'',`step ${step}: the real visible request succeeds`);
   timings.publication+=performance.now()-publicationAt;
   assert.equal(harness.value.ready,true,`step ${step}: displayed page committed`);
   assert.equal(harness.value.note,'',`step ${step}: measurement error`);
   // Capture exactly what settled. Verification may overlap the following
   // engine operation, but must finish before its settled page is captured.
   // Two pending checks bound memory; every capture gets its own cold render.
   if(style==='sheets')assert.ok(harness.value.measured,`step ${step}: sheets have measured page items`);
   const painted=harness.value.painted,boxes=structuredClone(harness.value.measured?.items ?? []),checkedPage=page,checkedStats=current.plan.cut_stats;
   const invariant=expectedPage.then(expected=>{
    const invariantAt=performance.now(),shown=canonicalPrintPage(painted),fresh=canonicalPrintPage(expected.svg);
    if(shown!==fresh){let at=0;while(shown[at]===fresh[at])at++;assert.fail(JSON.stringify({step,op,page:checkedPage,at,checkedStats,totalShown:boxes.find(i=>i.id==='fact.total.value')?.resolved,totalFresh:expected.items?.items.find(i=>i.id==='fact.total.value')?.resolved,shown:shown.slice(Math.max(0,at-100),at+200),fresh:fresh.slice(Math.max(0,at-100),at+200)}));}
    assert.deepEqual(boxes,expected.items?.items ?? [],`step ${step}: current item boxes, labels and marks`);
    timings.invariant+=performance.now()-invariantAt;verified++;
   });void invariant.catch(()=>{});invariants.push(invariant);
   if((step+1)%50===0)console.log(JSON.stringify({seed,completed_steps:step+1,elapsed_ms:Math.round(performance.now()-started),timings_ms:Object.fromEntries(Object.entries(timings).map(([key,value])=>[key,Math.round(value)]))}));
  }
  await Promise.all(invariants);assert.equal(verified,STEPS);assert.equal(JSON.stringify(project),expectedProject);
  // Rare kinds of step are only certain to occur in the full-length run.
  if(STEPS>=300) {
    assert.ok(restores>0);assert.ok(retired>0);assert.ok(reordered>0);
    for(let op=0;op<23;op++)assert.ok(counts[op]);
    for(const [name,count] of Object.entries(applied))assert.ok(count>0,`${name} must really apply`);
  }
  t.diagnostic(JSON.stringify({seed,steps:STEPS,restores,quiet_aborts:retired,reordered_replies:reordered,counts,applied}));
 }finally{harness?.close();screen?.release();jobs.clear();session.free();await oracle.close();}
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
