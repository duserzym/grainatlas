import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {compileModule,parse} from 'svelte/compiler';
import {flushSync} from 'svelte';
import '../../../scripts/perf/store-loader.mjs';
import init,{Session,default_params,pdf_from_svgs} from './core/pkg/grainatlas.js';
import {oldLightingProject,seamStep} from '../../e2e/support/lighting-fixture.mjs';
const {current}=await import('./store.svelte.ts');
const {liveChanged,liveIdle,liveKey}=await import('./actions.ts');
const {lightingUpdates,oldLighting,updatedLighting,updateLighting,dismissLighting,lightingDismissed}=await import('./lighting-update.ts');
await init({module_or_path:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
const appSource=readFileSync(new URL('../App.svelte',import.meta.url),'utf8');
const watcher=parse(appSource,{modern:true}).instance.content.body.find(n=>appSource.slice(n.start,n.end).includes('const liveKeys = app.liveKeys'));
const harness=`import {liveKey,liveChanged as change} from '${new URL('./actions.ts',import.meta.url).href}';
import {bundlePixels} from '${new URL('./bundle-tone.ts',import.meta.url).href}';
import {processingTone} from '${new URL('./tone-table.ts',import.meta.url).href}';
export function watch(app) { const liveChanged=id=>change(id,0,app); return $effect.root(()=>{${appSource.slice(watcher.start,watcher.end)}}); }`;
const compiled=compileModule(harness,{filename:'lighting-watcher.svelte.js',generate:'client'}).js.code.replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')));
const {watch}=await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
async function rendered(app,version) {
  for(let i=0;i<200;i++) {flushSync();await new Promise(r=>setTimeout(r,5));if(app.pixelsVersion>version&&!app.liveBusy.a)return;}
  assert.fail(`render did not settle: ${app.error}`);
}
function setup(t,areas=['a']) {
  const f=oldLightingProject(Session,default_params,areas),{s,info,project,grains,spots}=f,app=current();
  const core={setGrains:async(id,g)=>s.set_grains(id,JSON.stringify(g)),
    renderSaved:async(id,p,progress)=>JSON.parse(s.render_saved(id,JSON.stringify(p),(stage,fraction)=>progress?.({stage,fraction}),()=>false)),
    preview:async()=>null,projectJson:async()=>s.project_json(),cancel(){},};
  const params=Object.fromEntries(project.areas.map(a=>[a.id,structuredClone(a.params)]));
  const stitched=Object.fromEntries(project.areas.map(a=>[a.id,{placement:a.placement,mosaic:a.mosaic,photometric:a.photometric,timings:[]}]));
  let writes=0;
  Object.assign(app,{pkg:info,project,core:Promise.resolve(core),params,tone:structuredClone(project.grainatlas_ui.tone),grains,spots,
    labels:[],toneState:{own:[],default:null},stitched,remote:null,bundle:null,storedCopy:null,loadingProject:false,stitchSources:{},
    syncedGrains:{},live:{},liveBusy:{},liveKeys:{},preview:{},pixelsVersion:0,rendering:0,processingReplay:new Set(),
    persist:()=>writes++,persistDurably:async()=>true});
  app.clearHistory();
  const previous=globalThis.window;globalThis.window={setTimeout};
  t.after(()=>{for(const l of Object.values(app.live))clearTimeout(l.timer);globalThis.window=previous;s.free();});
  const pixels=(id='a')=>s.pyramid_tile(id,0,0,0);
  const registered=()=>JSON.stringify({areas:app.project.areas.map(({params,photometric,mosaic,...a})=>({...a,frame:{w:mosaic.w,h:mosaic.h,origin_um:mosaic.origin_um,um_per_px:mosaic.um_per_px}})),grains:app.grains,spots:app.spots,labels:app.labels,upbdb:app.project.upbdb,laser:app.project.laser});
  return {...f,app,core,params,pixels,registered,get writes(){return writes;}};
}
test('one-click old lighting update removes the two-tile grain step, preserves registration/tone and exact undo/redo pixels',async t=>{
  const h=setup(t),{app,s}=h,old=h.pixels(),records=h.registered(),tone=JSON.stringify(app.tone);
  const destroy=watch(app);t.after(destroy);flushSync();
  assert.deepEqual(lightingUpdates(app),['a']);const before=seamStep(old);
  assert.ok(before>=15,`counterexample seam step ${before}`);
  app.params.a.stitch.min_psr=123; // Pending stitch controls must never solve a new placement.
  await updateLighting(app,['a']);
  const after=h.pixels();console.log(`lighting step ${before} -> ${seamStep(after)} gray levels`);
  assert.ok(seamStep(after)<=2);assert.notDeepEqual(after,old);
  assert.equal(h.registered(),records);assert.equal(JSON.stringify(app.tone),tone);
  assert.deepEqual(lightingUpdates(app),[]);assert.equal(app.params.a.stitch.min_psr,123);
  assert.equal(app.params.a.photometric.model,'none');assert.ok(app.canUndo);assert.ok(h.writes>0);
  assert.equal(JSON.parse(s.project_json()).areas[0].params.photometric.grain_guard,true);
  const version=app.pixelsVersion;app.undo();assert.equal(app.canUndo,false,'one action is one undo step');
  await rendered(app,version);
  assert.deepEqual(h.pixels(),old,'undo restores every original pixel');assert.equal(h.registered(),records);
  assert.equal(oldLighting(app.project.areas[0].params),true);
  const redoVersion=app.pixelsVersion;app.redo();await rendered(app,redoVersion);assert.deepEqual(h.pixels(),after);
  assert.equal(app.params.a.stitch.min_psr,123);
});
test('manual correction choices are retained verbatim; missing legacy flags and false flags have the same live key',()=>{
  const p=JSON.parse(default_params());p.photometric.model='none';p.photometric.background=false;
  p.photometric.overrides=[{index:0,gain:1.17,offset:.03,no_background:true}];p.blend.mode='feather';
  delete p.photometric.grain_guard;delete p.blend.grain_ownership;
  const updated=updatedLighting(p),expected=structuredClone(p);expected.photometric.grain_guard=true;expected.blend.grain_ownership=true;
  assert.deepEqual(updated,expected);assert.notEqual(liveKey(p,p.tone),liveKey(updated,updated.tone));
});
test('failed and cancelled areas retain old pixels; all has progress and one undo for its completed areas',async t=>{
  const h=setup(t,['a','b','c']),{app,core}=h,old=Object.fromEntries(['a','b','c'].map(id=>[id,h.pixels(id)]));
  const render=core.renderSaved,progress=[];let stopped=false;
  core.renderSaved=async(id,p,onProgress)=>{
    if(id==='b')throw new Error('synthetic read failure');
    if(id==='c') {app.cancelTask();stopped=true;throw new Error('cancelled');}
    return render(id,p,v=>{progress.push(v);onProgress(v);});
  };
  await updateLighting(app,['a','b','c']);
  assert.ok(stopped);assert.ok(progress.length);assert.notDeepEqual(h.pixels('a'),old.a);
  for(const id of ['b','c']){assert.deepEqual(h.pixels(id),old[id]);assert.ok(oldLighting(app.project.areas.find(a=>a.id===id).params));}
  assert.match(app.error,/synthetic read failure/);assert.match(app.notice,/cancelled/);
  app.undo();assert.equal(app.canUndo,false);liveChanged('a',0,app);core.renderSaved=render;await liveIdle('a',app);assert.deepEqual(h.pixels('a'),old.a);
});
test('published and read-only projects are untouched, and dismissal is local and per project',async t=>{
  const h=setup(t),{app}=h,old=h.pixels(),project=JSON.stringify(app.project);
  app.pkg=null;app.remote={readOnly:false};app.bundle={a:{}};
  assert.deepEqual(lightingUpdates(app),[]);await updateLighting(app,['a']);assert.deepEqual(h.pixels(),old);assert.equal(JSON.stringify(app.project),project);
  app.pkg=h.info;app.bundle=null;app.remote={readOnly:true};assert.deepEqual(lightingUpdates(app),[]);
  const storage=new Map(),previous=globalThis.localStorage;
  globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)};
  try {dismissLighting(app.project.uuid);assert.ok(lightingDismissed(app.project.uuid));assert.equal(lightingDismissed('synthetic-other-project'),false);assert.ok([...storage.keys()].some(k=>k.endsWith(app.project.uuid)));}
  finally {globalThis.localStorage=previous;}
});

test('native/wasm saved-frame transaction rejects cancellation even after pyramid construction without committing pixels or metadata',t=>{
  const h=setup(t),{s,app}=h,old=h.pixels(),project=s.project_json(),p=updatedLighting(app.project.areas[0].params);
  p.stitch.min_psr=123; // The core itself also refuses to re-solve, independently of the UI.
  for(const stage of ['read','photometric','blend','pyramid']) {
    let cancelled=false;
    assert.throws(()=>s.render_saved('a',JSON.stringify(p),(name)=>{if(name===stage)cancelled=true;},()=>cancelled),/cancelled/);
    assert.equal(s.project_json(),project);assert.deepEqual(h.pixels(),old);
  }
  assert.throws(()=>s.render_saved('missing',JSON.stringify(p),()=>{},()=>false));
  assert.equal(s.project_json(),project);assert.deepEqual(h.pixels(),old);
});

test('sheet preview, full print and PDF use the updated source and invalidate the old lighting cache',async t=>{
  const h=setup(t),{app,s}=h;
  const params=JSON.stringify({printed:'fixed',enhance:{denoise:false,sharpen:false,strip:false}}),grains=JSON.stringify(app.grains),tone=JSON.stringify(app.tone);
  const pages=()=>JSON.parse(s.print_sheets(params,grains,tone));
  const preview=()=>JSON.parse(s.print_sheets_with_edits(params,grains,tone,''));
  const before=pages(),oldPreview=preview(),oldBand=s.print_band_image('a','[0,0,160,240]',tone),oldPdf=pdf_from_svgs(JSON.stringify(before.pages));
  assert.deepEqual(before.pages,oldPreview.pages);
  await updateLighting(app,['a']);
  const next=pages(),nextPreview=preview();
  assert.notDeepEqual(next.pages,before.pages);assert.deepEqual(nextPreview.pages,next.pages);
  assert.deepEqual(next.registration.bands,before.registration.bands);
  assert.notDeepEqual(s.print_band_image('a','[0,0,160,240]',tone),oldBand);
  assert.notDeepEqual(pdf_from_svgs(JSON.stringify(next.pages)),oldPdf);
  for(let page=0;page<nextPreview.pages.length;page++)s.print_task(nextPreview.job_id,'quality',page);
  const full=JSON.parse(new TextDecoder().decode(s.print_task(nextPreview.job_id,'full',0)));
  assert.deepEqual(full.pages,next.pages,'full print shares exactly the preview image bytes');
});
test('wasm cancellation replays the exact old saved placement and never invokes a stitch',async t=>{
  const fixture=oldLightingProject(Session,default_params),old=fixture.s.pyramid_tile('a',0,0,0),project=fixture.s.project_json();
  let s=fixture.s;const calls=[];
  // Exercise the real WasmCore cancellation implementation with a real wasm session as worker.
  const source=readFileSync(new URL('./core/wasm.ts',import.meta.url),'utf8').replace(/import wasmUrl from .*;/,"const wasmUrl='unused';").replace("from './print-jobs';",`from '${new URL('./core/print-jobs.ts',import.meta.url).href}';`).replace("from './print-transport';",`from '${new URL('./core/print-transport.ts',import.meta.url).href}';`).replace("from './work-queue';",`from '${new URL('./core/work-queue.ts',import.meta.url).href}';`).replace("from './transport';",`from '${new URL('./core/transport.ts',import.meta.url).href}';`).replace("from '../print-cache';",`from '${new URL('./print-cache.ts',import.meta.url).href}';`);
  const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
  const {WasmCore}=await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
  const core=Object.create(WasmCore.prototype);
  Object.assign(core,{disposed:false,worker:{terminate(){}},pending:new Map(),opened:{name:'lighting-update-synthetic',files:[]},loose:null,project,
    stitched:new Map([['a',fixture.project.areas[0].params]]),grains:new Map([['a',fixture.grains.a]]),
    spawn(){s.free();s=new Session('lighting-update-synthetic');},
    async call(op,args){calls.push(op);if(op==='open'){for(const [name,bytes]of (await import('../../e2e/support/lighting-fixture.mjs')).lightingFiles())s.add_file(name,bytes);s.open_package();}
      else if(op==='loadProject')s.load_project(args.json);
      else if(op==='setGrains')s.set_grains(args.areaId,JSON.stringify(args.grains));
      else if(op==='renderSaved')s.render_saved(args.areaId,JSON.stringify(args.params),()=>{},()=>false);
      else if(op==='projectJson')return s.project_json();
      else assert.fail(`unexpected recovery operation ${op}`);}});
  t.after(()=>s.free());
  core.stitched.set('a',updatedLighting(fixture.project.areas[0].params));
  await core.loadProject(project); // Loading an older save must also reset cancellation's recipe cache.
  assert.ok(oldLighting(core.stitched.get('a')));
  s.render_saved('a',JSON.stringify(updatedLighting(fixture.project.areas[0].params)),()=>{},()=>false);
  core.cancel();await core.projectJson();
  assert.ok(calls.includes('renderSaved'));assert.equal(calls.includes('stitch'),false);assert.deepEqual(s.pyramid_tile('a',0,0,0),old);
  assert.equal(s.project_json(),project);
});

test('the saved-frame core endpoint refuses a published source and leaves its bytes and recipe untouched',t=>{
  const h=setup(t),source=h.pixels(),view=new DataView(source.buffer,source.byteOffset,8),published=new Session('Synthetic published');
  t.after(()=>published.free());published.load_project(h.s.project_json());
  published.load_bundle_area('a',view.getUint32(0,true),view.getUint32(4,true),source.slice(8));
  const before=published.project_json(),pixels=published.pyramid_tile('a',0,0,0);
  assert.throws(()=>published.render_saved('a',JSON.stringify(updatedLighting(h.app.project.areas[0].params)),()=>{},()=>false),/raw package/);
  assert.equal(published.project_json(),before);assert.deepEqual(published.pyramid_tile('a',0,0,0),pixels);
});

test('Update all commits both images to the saved draft and its single Undo restores both exact images',async t=>{
  const h=setup(t,['a','b']),{app}=h,old={a:h.pixels('a'),b:h.pixels('b')},records=h.registered();
  const destroy=watch(app);t.after(destroy);flushSync();
  await updateLighting(app,['a','b']);
  const saved=app.fullProject(false);
  assert.ok(saved.areas.every(a=>a.params.photometric.grain_guard&&a.params.blend.grain_ownership));
  assert.deepEqual(saved.grainatlas_ui.spots,app.spots);assert.equal(h.registered(),records);
  const version=app.pixelsVersion;app.noticeAction.run();assert.equal(app.canUndo,false);
  for(let i=0;i<200;i++) {flushSync();await new Promise(r=>setTimeout(r,5));if(app.pixelsVersion>=version+2&&!Object.values(app.liveBusy).some(Boolean))break;}
  for(const id of ['a','b'])assert.deepEqual(h.pixels(id),old[id],`${id} undo`);
  assert.equal(h.registered(),records);
});
test('changed source identity or an inconsistent saved frame is refused without changing the saved recipe',t=>{
  const h=setup(t),{s}=h;
  for(const change of [p=>p.areas[0].tiles[0].sha256='synthetic-changed-hash',p=>p.areas[0].mosaic.w++]) {
    const p=structuredClone(h.project);change(p);s.load_project(JSON.stringify(p));const before=s.project_json();
    assert.throws(()=>s.render_saved('a',JSON.stringify(updatedLighting(p.areas[0].params)),()=>{},()=>false),/changed|frame/);
    assert.equal(s.project_json(),before);
  }
});
