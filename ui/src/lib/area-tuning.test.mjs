import assert from 'node:assert/strict';
import test from 'node:test';
import '../../../scripts/perf/store-loader.mjs';
const { liveChanged, liveIdle, liveKey } = await import('./actions.ts');
import { neutralTone } from './bundle-tone.ts';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function until(predicate) {
  for (let i=0;i<100;i++) { if (predicate()) return; await new Promise(r=>setTimeout(r,2)); }
  assert.fail('live render did not reach its expected state');
}
function setup(t) {
  const tone=neutralTone();
  const params={stitch:{min_psr:6},photometric:{model:'affine',background:true,background_params:{edge_steps:true},overrides:[]},blend:{mode:'multiband'},tone};
  const mosaic={w:16,h:16,levels:[{w:16,h:16}],sha256:'original'};
  let project={areas:[{id:'a',params:structuredClone(params),mosaic,placement:{tiles:[],pairs:[]}}]};
  const requests=[],previews=[],schedules=[];
  let writes=0;
  const core={
    setGrains:async()=>{},
    preview:async(_id,p)=>{previews.push(structuredClone(p));return null;},
    recompute:async(_id,p)=>{requests.push(structuredClone(p));project={areas:[{...project.areas[0],params:structuredClone(p)}]};return {mosaic:{...mosaic,sha256:String(p.tone.low_pct)}};},
    projectJson:async()=>JSON.stringify(project),
  };
  const app={readOnly:false,remote:null,bundle:null,params:{a:params},tone:{a:tone},stitched:{a:{mosaic}},project,
    core:Promise.resolve(core),grains:{a:[]},syncedGrains:{},live:{},liveBusy:{},preview:{},pixelsVersion:0,rendering:0,drawLevel:0,persist:()=>writes++};
  const previous=globalThis.window;
  globalThis.window={setTimeout:(fn,ms)=>{schedules.push(ms);return setTimeout(fn,ms);}};
  t.after(()=>{for(const l of Object.values(app.live))clearTimeout(l.timer);globalThis.window=previous;});
  return {app,core,params,tone,requests,previews,schedules,get writes(){return writes;}};
}

test('every processing control reaches the rendered area with applied registration and a new tile revision',async t=>{
  const h=setup(t),{app,params,tone}=h;
  const registered={grains:structuredClone(app.grains),placement:structuredClone(app.project.areas[0].placement)};
  const edits=[()=>tone.low_pct=3,()=>tone.high_pct=96,()=>tone.clahe=true,()=>tone.clahe_tile=128,()=>tone.clahe_clip=4,
    ()=>tone.grain_norm.enabled=true,()=>tone.grain_norm.strength=.4,()=>tone.grain_norm.feather_um=7,()=>tone.grain_norm.reference='g',
    ()=>params.photometric.model='gain',()=>params.photometric.background=false,()=>params.photometric.background_params.edge_steps=false,
    ()=>params.blend.mode='feather',()=>params.photometric.overrides=[{index:0,gain:1.1,offset:.01}]];
  for (const edit of edits) {
    const before=liveKey(params,tone),version=app.pixelsVersion;
    edit();assert.notEqual(liveKey(params,tone),before);
    params.stitch.min_psr=12;
    liveChanged('a',0,app);assert.equal(app.liveBusy.a,true);
    await liveIdle('a',app);
    assert.equal(app.pixelsVersion,version+1);
    assert.equal(app.liveBusy.a,false);
    assert.deepEqual(h.requests.at(-1).tone,structuredClone(tone));
    assert.deepEqual(h.requests.at(-1).photometric,structuredClone(params.photometric));
    assert.deepEqual(h.requests.at(-1).blend,structuredClone(params.blend));
    assert.equal(h.requests.at(-1).stitch.min_psr,6);
  }
  assert.deepEqual(app.grains,registered.grains);assert.deepEqual(app.project.areas[0].placement,registered.placement);
});

test('a rapid processing drag is debounced for 300 ms and ends on the last value',async t=>{
  const h=setup(t);
  for(let i=0;i<100;i++){h.tone.low_pct=i/10;liveChanged('a',undefined,h.app);}
  assert.deepEqual([...new Set(h.schedules)],[300]);
  assert.equal(h.requests.length,0);assert.equal(h.previews.length,0);
  await liveIdle('a',h.app);
  assert.equal(h.previews.length,1);assert.equal(h.requests.length,1);
  assert.equal(h.requests[0].tone.low_pct,9.9);assert.equal(h.app.stitched.a.mosaic.sha256,'9.9');
  assert.equal(h.writes,1);
});

test('opening a legacy recipe keeps its key; an explicit raw edit adopts the guarded recipe',async t=>{
  const h=setup(t);
  h.app.pkg={areas:[]};
  const key=liveKey(h.params,h.tone);
  h.params.photometric.grain_guard=false;h.params.photometric.epoxy_level=false;h.params.blend.grain_ownership=false;
  assert.equal(liveKey(h.params,h.tone),key,'absent legacy flags equal false and opening stays inert');
  h.params.photometric.grain_guard=true;h.params.photometric.epoxy_level=true;h.params.blend.grain_ownership=true;
  assert.notEqual(liveKey(h.params,h.tone),key,'explicit update and undo of recipe flags must invalidate pixels');
  h.params.photometric.grain_guard=false;h.params.photometric.epoxy_level=false;h.params.blend.grain_ownership=false;
  h.tone.low_pct=2;liveChanged('a',0,h.app);
  assert.equal(h.params.photometric.grain_guard,true);assert.equal(h.params.blend.grain_ownership,true);
  assert.equal(h.writes,0);
  await liveIdle('a',h.app);
  assert.equal(h.requests.at(-1).photometric.grain_guard,true);
  assert.equal(h.requests.at(-1).photometric.epoxy_level,true);
  assert.equal(h.requests.at(-1).blend.grain_ownership,true);
});

test('an obsolete preview cannot replace the latest image after a fast drag',async t=>{
  const h=setup(t),old=deferred();let calls=0;
  h.core.preview=async()=>++calls===1?old.promise:null;
  h.tone.low_pct=1;liveChanged('a',0,h.app);await until(()=>calls===1);
  h.tone.low_pct=7;liveChanged('a',0,h.app);await liveIdle('a',h.app);
  old.resolve({w:1,h:1,data:new Uint8Array([1])});await new Promise(r=>setTimeout(r,5));
  assert.equal(h.app.preview.a,undefined);assert.equal(h.app.stitched.a.mosaic.sha256,'7');
});

test('an obsolete full render is cancelled at publication; only the last value persists',async t=>{
  const h=setup(t),old=deferred(),fresh=h.core.recompute;let calls=0;
  h.core.recompute=async(...args)=>++calls===1?old.promise:fresh(...args);
  h.tone.low_pct=1;liveChanged('a',0,h.app);await until(()=>calls===1);
  h.tone.low_pct=8;liveChanged('a',0,h.app);await new Promise(r=>setTimeout(r,5));
  old.resolve({mosaic:{sha256:'obsolete'}});await liveIdle('a',h.app);
  assert.equal(h.app.stitched.a.mosaic.sha256,'8');assert.equal(h.app.pixelsVersion,1);
  assert.equal(h.writes,1);assert.equal(h.app.rendering,0);assert.equal(h.app.liveBusy.a,false);
});

test('several debounced edits waiting for a slow render coalesce into one latest render',async t=>{
  const h=setup(t),old=deferred(),fresh=h.core.recompute;let calls=0;
  h.core.recompute=async(...args)=>++calls===1?old.promise:fresh(...args);
  h.tone.low_pct=1;liveChanged('a',0,h.app);await until(()=>calls===1);
  for(const value of [2,3,4]) {
    h.tone.low_pct=value;liveChanged('a',0,h.app);await new Promise(r=>setTimeout(r,5));
  }
  old.resolve({mosaic:{sha256:'obsolete'}});await liveIdle('a',h.app);
  assert.equal(calls,2);assert.equal(h.requests.length,1);
  assert.equal(h.app.stitched.a.mosaic.sha256,'4');assert.equal(h.writes,1);
});

test('keeping a flagged detection and editing its outline invalidate the grain mask key',()=>{
  const tone=neutralTone();tone.grain_norm.enabled=true;
  const params={photometric:{},blend:{},tone};
  const grain={id:'g',polygon_um:[[1,1],[20,1],[20,20],[1,20]],bbox_um:[1,1,20,20],artifact:'block'};
  const flagged=liveKey(params,tone,[grain]);
  const kept={...grain,artifact:null};
  assert.notEqual(liveKey(params,tone,[kept]),flagged,'the core must receive the newly eligible mask');
  const edited={...kept,polygon_um:[[1,1],[20,1],[19,19],[1,20]]};
  assert.notEqual(liveKey(params,tone,[edited]),liveKey(params,tone,[kept]),'same vertex count and bounding box can describe a different mask');
});

test('liveIdle follows replacement entries and stops when the core or read-only state changes', async()=>{
  const pending=()=>new Promise(()=>{}),core=Promise.resolve({});
  const app={core,readOnly:false,live:{a:{seq:1,settled:0,settling:pending()}}};
  let finished=false;const wait=liveIdle('a',app).then(()=>finished=true);
  app.live.a={seq:2,settled:1,settling:pending()};await new Promise(r=>setTimeout(r,30));assert.equal(finished,false);
  app.live.a={seq:2,settled:2,settling:null};await wait;assert.equal(finished,true);
  app.live.a={seq:3,settled:2,settling:pending()};const changed=liveIdle('a',app);app.core=Promise.resolve({});await assert.rejects(changed,/session changed/);
  app.live.a={seq:3,settled:2,settling:pending()};const readonly=liveIdle('a',app);app.readOnly=true;await assert.rejects(readonly,/read-only/);
  app.readOnly=false;app.live.a={seq:3,settled:3,settling:null,error:'tone failed'};await assert.rejects(liveIdle('a',app),/tone failed/);
});
