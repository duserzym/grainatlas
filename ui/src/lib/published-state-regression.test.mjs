import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileModule} from 'svelte/compiler';
import ts from 'typescript';
import '../../../scripts/perf/store-loader.mjs';
import {flushSync} from 'svelte';
import {neutralTone} from './bundle-tone.ts';
import {pixelSignature,comparablePixelKey} from './sync-pixels.ts';
import {draftSyncStatus} from './sync-status.ts';
import {emptyElements} from './sync.ts';
import {loadPublishedPixels} from './published-pixels.ts';
import {publishedAssemblyHost} from './published-assembly-host.ts';
const {tabs}=await import('./store.svelte.ts');
const {publishedPrintTones,printScreenIdentities}=await import('./published-print.ts');
const {preparationKey}=await import('./print-ahead.ts');
const {appStorage}=await import('./app-storage.ts');
const {revision,printFingerprint}=await import('./print-cache.ts');
const layoutSource=readFileSync(new URL('../screens/Layout.svelte',import.meta.url),'utf8');
const fingerprintSource=layoutSource.slice(layoutSource.indexOf('  function fingerprint('),layoutSource.indexOf("  let madeControls ="));
const layoutKey=new Function('app','revision','printFingerprint','publishedPrintTones',ts.transpileModule(`const controls=()=>({style:'sheets',sheetMode:'grains',params:{area_ids:[]},sheet:{spots:'none'}}),isSheetsStyle=()=>true,pickRows=[];${fingerprintSource};return fingerprint();`,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText);
const appSource=readFileSync(new URL('../App.svelte',import.meta.url),'utf8');
const processingStart=appSource.indexOf('  $effect(() => {\n    if (app.loadingProject || app.readOnly) return;');
const processingEnd=appSource.indexOf('\n  onMount(() => installToneEvents',processingStart);
const toneStart=appSource.indexOf('  $effect(() => {\n    const state = current(), id = app.areaId;');
const toneEnd=appSource.indexOf('\n\n  // Tell UPb Lab',toneStart);
assert.ok(processingStart>=0&&processingEnd>processingStart&&toneStart>=0&&toneEnd>toneStart);
const observerSource=`import {untrack} from 'svelte';
import {processingTone} from '${new URL('./tone-table.ts',import.meta.url).href}';
import {liveKey,liveChanged} from '${new URL('./actions.ts',import.meta.url).href}';
import {publishedAreaReady} from '${new URL('./published-pixels.ts',import.meta.url).href}';
export function observe(app){const current=()=>app;return $effect.root(()=>{${appSource.slice(processingStart,processingEnd)}${appSource.slice(toneStart,toneEnd)}});}`;
const observerCode=compileModule(observerSource,{filename:'published-observers.svelte.ts',generate:'client'}).js.code
 .replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')))
 .replaceAll("'svelte'",JSON.stringify(import.meta.resolve('svelte')));
const {observe}=await import(`data:text/javascript;base64,${Buffer.from(observerCode).toString('base64')}`);

// Tiny codec protocol fixture, not a performance mount. Real store, sync,
// persistence projection, worker protocol and progressive loader are used.
function fixture(t,{saved=false,baseline=true,sparse=true}={}) {
  const oldWorker=globalThis.Worker,oldBitmap=globalThis.createImageBitmap,oldCanvas=globalThis.OffscreenCanvas;
  globalThis.OffscreenCanvas=class {getContext(){return {clearRect(){},drawImage(){},getImageData:()=>({data:new Uint8Array([42,42,42,255])})};}};
  globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
  globalThis.Worker=class {
    constructor(){this.handle=publishedAssemblyHost(data=>this.onmessage?.({data}));}
    postMessage(data){this.handle(data);} terminate(){}
  };
  const tone=neutralTone();if(sparse)delete tone.extended_range;
  const app=tabs.add(),ids=['a','b','c','d','e','f'];
  const areas=ids.map(id=>({id,name:id,sample:id,params:{tone:{...tone,gamma:1.7},segment:{},stitch:{},photometric:{},blend:{}},mosaic:{w:1,h:1,um_per_px:1,sha256:id,tile_size:512}}));
  app.project={schema_version:1,uuid:`10000000-0000-4000-8000-0000000000${saved?1:0}${baseline?1:0}`,name:'Invented',package:{name:'Invented',path:'',reader:'synthetic'},areas,grainatlas_ui:{grains:Object.fromEntries(ids.map(id=>[id,[]])),spots:[],labels:[],tone:Object.fromEntries(ids.map(id=>[id,{...tone,gamma:1.7}]))}};
  if(saved)app.project.grainatlas_ui.bundle_tone={a:{curve:{...tone,gamma:1.2},display:{...tone,exposure:.3},on_sha256:'a'}};
  app.adopt(app.project);app.tone={};app.areaId='a';
  const pixelsSignature=pixelSignature(app.project);
  app.remote={server:'https://invented.invalid',projectId:app.project.uuid,readOnly:false,version:1,pixelsSignature,atlas:{tile_size:1,files:[],package:{content_sha256:'invented',content_files:1},areas:ids.map(id=>({id,path:id,w:1,h:1,um_per_px:1,mosaic_sha256:id,levels:[{z:0}]}))}};
  app.stitched=Object.fromEntries(areas.map(a=>[a.id,{mosaic:a.mosaic}]));
  app.core=Promise.resolve({loadBundleArea:async id=>({...areas.find(a=>a.id===id).mosaic}),setGrains:async()=>{},setPackageDigest:async()=>{},retone:async id=>({...areas.find(a=>a.id===id).mosaic,sha256:`toned-${id}`}),dispose:async()=>{}});
  const elements=emptyElements();
  app.sync.draft={uuid:app.project.uuid,name:'Invented',server:app.remote.server,mount:'20000000-0000-4000-8000-000000000001',base:elements,base_revision:1,server_revision:1,server_can_edit:true,synced:true,changes:{grains:0,spots:0,labels:0},pending:null,pending_request:null,pixels_changed:false,...(baseline?{pixels_base:pixelsSignature}:{})};
  app.sync.status={project_uuid:app.project.uuid,mount_id:'20000000-0000-4000-8000-000000000001',revision:1,atlas_version:1,can_edit:true,counts:{grains:0,spots:0,labels:0}};app.sync.registered=true;app.sync.reachable=true;app.sync.elementsRevision=1;
  app.sync.serverElements=elements;app.dirty=false;
  t.mock.method(globalThis,'fetch',async()=>new Response(new Uint8Array([42])));
  t.after(()=>{tabs.remove(app.id);globalThis.Worker=oldWorker;globalThis.createImageBitmap=oldBitmap;globalThis.OffscreenCanvas=oldCanvas;});
  return app;
}
function state(app) {
  flushSync();const p=app.fullProject(false);
  return {saved:JSON.stringify(p),draft:JSON.stringify(app.sync.draft),dirty:app.dirty,undo:app.canUndo,redo:app.canRedo,
    history:[app.historyRevision,JSON.stringify(app.undoStack),JSON.stringify(app.redoStack)],
    revisions:[app.project.revision,revision(app.spots),revision(app.labels),...Object.values(app.grains).map(revision)],
    pixels:app.sync.pixelsChanged,pending:app.sync.backgroundPending,unsynced:app.sync.unsynced,changes:app.sync.counts,state:app.sync.state,text:app.sync.text,detail:app.sync.detailText,
    review:app.sync.review,confirmation:app.sync.confirmation,dialog:app.sync.dialog,
    stored:draftSyncStatus(app.sync.draft),pixelKey:comparablePixelKey(app.sync.pixelKey),
    print:preparationKey(app.project,{},app.grains,publishedPrintTones(app)),pictures:printScreenIdentities(app),layout:layoutKey(app,revision,printFingerprint,publishedPrintTones)};
}
for(const saved of [false,true])for(const baseline of [false,true])for(const mode of ['full','areas','stopped'])test(`published loading is state-neutral: ${mode}, saved tone ${saved}, baseline ${baseline}`,async t=>{
  const app=fixture(t,{saved,baseline}),before=state(app);
  const stop=observe(app);t.after(stop);flushSync();
  assert.equal(before.pixels,false);assert.equal(before.text,'Up to date');
  if(mode==='full')assert.equal(await loadPublishedPixels(app),true);
  else for(const id of ['a','b','c','d','e','f']) {
    assert.equal(await loadPublishedPixels(app,undefined,[id]),true);
    assert.deepEqual(state(app),before,`after area ${id}`);
    if(mode==='stopped'&&id==='c') {
      let started;
      const began=new Promise(resolve=>started=resolve);
      t.mock.method(globalThis,'fetch',async(_url,{signal})=>{started();return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));});
      const loading=loadPublishedPixels(app,undefined,['d']);await began;app.cancelPixelsLoad();
      assert.equal(await loading,false);assert.equal(app.pixelsLoad.error,'Stopped.');break;
    }
  }
  assert.deepEqual(state(app),before);
});
test('a null legacy baseline uses the immutable opened publication without acknowledging an image edit',async t=>{
  const app=fixture(t);app.sync.draft={...app.sync.draft,pixels_base:null};
  const before=state(app);assert.equal(before.pixels,false);
  await loadPublishedPixels(app);assert.deepEqual(state(app),before);
  app.tone.a={...neutralTone(),exposure:.4};flushSync();assert.equal(app.sync.pixelsChanged,true);
  assert.equal(app.sync.draft.pixels_base,null,'reading status must not rewrite the saved draft');
});
test('real display, curve and image edits stay pending before and after source arrival',async t=>{
  const app=fixture(t),before=state(app);
  app.tone.a={...neutralTone(),exposure:.4};flushSync();
  assert.equal(app.sync.pixelsChanged,true,'an edit before loading is still an edit');
  await loadPublishedPixels(app);assert.equal(app.sync.pixelsChanged,true);
  app.tone.a=neutralTone();app.params.a.tone={...neutralTone(),gamma:1.3};flushSync();assert.equal(app.sync.pixelsChanged,true);
  app.params.a.tone=neutralTone();app.tone.a=neutralTone();flushSync();assert.equal(app.sync.pixelsChanged,before.pixels);
  app.project.image_edits={version:1,areas:{a:{rotate_deg:90,flip_h:false,flip_v:false,masks:[]}}};flushSync();assert.equal(app.sync.pixelsChanged,true);
});
test('a processing curve edited before source arrival remains edited and is applied to the loaded source',async t=>{
  const app=fixture(t),curve={...neutralTone(),gamma:1.3},applied=[];
  app.params.a.tone=curve;
  const core=await app.core;t.mock.method(core,'retone',async(id,tone)=>{applied.push([id,tone.gamma]);return {...app.project.areas.find(a=>a.id===id).mosaic};});
  assert.equal(app.sync.pixelsChanged,true);
  await loadPublishedPixels(app);
  assert.equal(app.params.a.tone.gamma,1.3);assert.equal(app.sync.pixelsChanged,true);
  assert.ok(applied.some(([id,gamma])=>id==='a'&&gamma===1.3));
});
test('detecting a tone edit before pixels arrive cannot start automatic image publishing',async t=>{
  const app=fixture(t);app.link.syncAutomatically=true;app.tone.a={...neutralTone(),exposure:.4};flushSync();
  assert.equal(app.sync.automaticEnabled,true);assert.equal(app.sync.pixelsChanged,true);
  assert.equal(app.sync.imagePending,false);
  await loadPublishedPixels(app);flushSync();assert.equal(app.sync.imagePending,true);
});
test('Sync after idle arrival sends one new spot through the real session instead of opening the image dialog',async t=>{
  const app=fixture(t);await loadPublishedPixels(app);
  globalThis.Worker=undefined; // The real sync fallback; pixel protocol is done.
  const storage=new Map();
  t.mock.method(appStorage,'setItem',(key,value)=>storage.set(key,value));
  t.mock.method(appStorage,'getItem',key=>storage.get(key)??null);
  t.mock.method(appStorage,'track',(_owner,_kind,write)=>write());
  t.mock.method(appStorage,'trackDurable',async(_owner,_kind,write)=>{write();return true;});
  app.link.syncAutomatically=false;
  const spot={id:'90000000-0000-4000-8000-000000000001',area_id:'a',name:'Invented001',sample:'a',grain_id:null,grain_number:null,x_um:.5,y_um:.5,diameter_um:1,kind:'spot',comment:'',n:1,created:'',created_by:''};
  app.spots=[spot];flushSync();
  let calls=0,accepted={...emptyElements(),revision:1,hashes:{spots:'s1',grains:'g1',labels:'l1'}};
  app.sync.api=async()=>({elements:async()=>accepted,lookup:async()=>({...app.sync.status,revision:accepted.revision}),sync:async(_mount,body)=>{
    calls++;assert.equal(body.mode,'delta');assert.equal(body.spots.upsert.length,1);assert.equal(body.spots.upsert[0].id,spot.id);
    accepted={...accepted,spots:[{...body.spots.upsert[0],project_uuid:app.project.uuid,acquisition_ids:[]}],revision:2};
    return {ok:true,revision:2,previous_revision:1,mode:'delta',applied:{spots:{created:1,updated:0,deleted:0},grains:{created:0,adopted:0,updated:0,retired:0},labels:{created:0,updated:0,retired:0}},not_in_snapshot:{spots:[],grains:[],labels:[]},complete:true,warnings:[],rebased_over:0};
  }});
  await app.sync.action();
  assert.equal(app.sync.dialog,null);assert.equal(app.sync.error,'');assert.equal(calls,1);
  assert.equal(app.sync.pixelsChanged,false);assert.deepEqual(app.sync.counts,{spots:0,grains:0,labels:0});
});
