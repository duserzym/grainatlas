// The browser spec and this real-wasm test share procedural tiles and segmentation settings.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import '../../../scripts/perf/store-loader.mjs';
import init,{Session,default_params} from './core/pkg/grainatlas.js';
import {areaTuningFiles,areaTuningSegment} from '../../e2e/support/area-tuning-fixture.mjs';
const {findGrainsInArea}=await import('./grain-finding.ts');
await init({module_or_path:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
async function detect(pixelSizeNm) {
  const s=new Session('Synthetic tuning');
  try {
    for(const[name,bytes]of areaTuningFiles({pixelSizeNm}))s.add_file(name,bytes);
    const id=JSON.parse(s.open_package()).info.areas[0].id,p=JSON.parse(default_params());
    p.photometric.epoxy_level=pixelSizeNm!==8000;
    s.stitch(id,JSON.stringify(p),()=>{},()=>false);
    const outline={margin_um:4,smooth:false};
    const first=JSON.parse(s.segment(id,JSON.stringify(p.segment),'[]',JSON.stringify(outline)));
    const app={params:{[id]:{...p,segment:{...p.segment,...areaTuningSegment}}},grains:{[id]:first},spots:[],settings:{outline_margin_um:4,outline_smooth:false},
      core:Promise.resolve({segment:async(id,params,previous,pad)=>JSON.parse(s.segment(id,JSON.stringify(params),JSON.stringify(previous),JSON.stringify(pad)))}),
      run:async(_label,fn)=>fn(),checkpoint(){},persist(){}};
    await findGrainsInArea(app,id);
    return {first,after:app.grains[id]};
  } finally {s.free();}
}
test('old 8 um/px fixture flags block copies which survive the UI re-detection merge',async()=>{
  const {first,after}=await detect(8000);
  assert.equal(first.filter(g=>g.artifact==='block').length,4);
  assert.equal(after.length,4);assert.ok(after.every(g=>g.artifact==='block'));
});
test('browser tuning fixture has at least three usable grains before and after its exact UI re-detection path',async()=>{
  const {first,after}=await detect();
  assert.ok(first.filter(g=>!g.artifact).length>=3);
  assert.ok(after.filter(g=>!g.artifact).length>=3,JSON.stringify(after.map(g=>g.artifact)));
});

const { liveChanged, liveIdle }=await import('./actions.ts');
test('exact 2000 nm/px browser fixture: live CLAHE toggle, tile, clip and disable all change fresh pixels',async t=>{
  const s=new Session('Synthetic tuning');t.after(()=>s.free());
  for(const[name,bytes]of areaTuningFiles())s.add_file(name,bytes);
  const info=JSON.parse(s.open_package()).info,id=info.areas[0].id,p=JSON.parse(default_params());
  p.photometric.epoxy_level=true;p.photometric.grain_guard=true;p.blend.grain_ownership=true;
  p.tone.low_pct=45;p.tone.high_pct=96;
  const stitched=JSON.parse(s.stitch(id,JSON.stringify(p),()=>{},()=>false));
  const grains=JSON.parse(s.segment(id,JSON.stringify({...p.segment,...areaTuningSegment}),'[]',JSON.stringify({margin_um:4,smooth:false})));
  const core={
    setGrains:async(id,g)=>s.set_grains(id,JSON.stringify(g)),
    preview:async(id,p,l)=>s.preview(id,JSON.stringify(p),l),
    recompute:async(id,p)=>JSON.parse(s.recompute(id,JSON.stringify(p),()=>{},()=>false)),
    projectJson:async()=>s.project_json(),
  };
  const app={pkg:info,project:JSON.parse(s.project_json()),readOnly:false,remote:null,bundle:null,params:{[id]:p},tone:{[id]:p.tone},
    core:Promise.resolve(core),grains:{[id]:grains},syncedGrains:{},stitched:{[id]:stitched},live:{},liveBusy:{},preview:{},
    drawLevel:0,pixelsVersion:0,rendering:0,error:'',persist(){}};
  const previous=globalThis.window;globalThis.window={setTimeout};t.after(()=>{globalThis.window=previous;});
  let before=s.pyramid_tile(id,0,0,0);
  for(const change of [{clahe:true},{clahe_tile:128},{clahe_clip:4},{clahe:false}]) {
    Object.assign(p.tone,change);liveChanged(id,0,app);await liveIdle(id,app);
    assert.equal(app.error,'');assert.equal(app.liveBusy[id],false);
    const after=s.pyramid_tile(id,0,0,0);assert.notDeepEqual(after,before,JSON.stringify(change));
    assert.deepEqual(s.preview(id,JSON.stringify(p),0),after,'live preview and settled pixels agree');before=after;
  }
  assert.equal(app.pixelsVersion,4);
});

const { printBrowserFixture }=await import('../../../scripts/perf/print-browser-fixture.mjs');
test('exact published browser fixture: pixel readiness gates finding; threshold empties the record; Area finds grains',async t=>{
  const {project,pixels}=printBrowserFixture(),s=new Session('Published fixture');t.after(()=>s.free());
  s.load_project(JSON.stringify(project));s.load_bundle_area('a',1600,2400,pixels);
  const p=project.areas[0].params;
  const app={readOnly:false,remote:{readOnly:false},bundle:null,busy:false,project,params:{a:{...p,segment:{...p.segment,...areaTuningSegment,threshold:1}}},
    grains:structuredClone(project.grainatlas_ui.grains),spots:[],settings:{outline_margin_um:4,outline_smooth:false},
    core:Promise.resolve({segment:async(id,p,g,o)=>JSON.parse(s.segment(id,JSON.stringify(p),JSON.stringify(g),JSON.stringify(o)))}),
    run:async(_label,fn)=>fn(),checkpoint(){},persist(){}};
  const original=structuredClone(app.grains);
  await findGrainsInArea(app,'a');assert.deepEqual(app.grains,original,'Canvas View cannot find before pixels arrive');
  app.bundle={a:{}};await findGrainsInArea(app,'a');assert.equal(app.grains.a.length,0);
  app.params.a.segment.threshold=areaTuningSegment.threshold;
  await findGrainsInArea(app,'a');assert.equal(app.grains.a.filter(g=>!g.artifact).length,1,'.08 includes the gray 35 published background');
  app.params.a.segment.threshold=.3;
  await findGrainsInArea(app,'a');assert.ok(app.grains.a.filter(g=>!g.artifact).length>=2);
  const {neutralTone}=await import('./bundle-tone.ts'),tone=neutralTone();
  const before=s.pyramid_tile('a',0,0,0),mosaic=JSON.parse(s.load_bundle_area('a',1600,2400,pixels));
  const prior=globalThis.window;globalThis.window={setTimeout};t.after(()=>{globalThis.window=prior;});
  Object.assign(app,{tone:{a:tone},pkg:null,stitched:{a:{mosaic}},syncedGrains:{},live:{},liveBusy:{},preview:{},drawLevel:0,pixelsVersion:0,rendering:0,error:''});
  app.params.a.tone=tone;
  app.core=Promise.resolve({setGrains:async(id,g)=>s.set_grains(id,JSON.stringify(g)),
    preview:async(id,p,l)=>s.preview(id,JSON.stringify(p),l),retone:async(id,t)=>JSON.parse(s.retone(id,JSON.stringify(t)))});
  tone.grain_norm.enabled=true;liveChanged('a',0,app);await liveIdle('a',app);
  assert.equal(app.error,'');assert.notDeepEqual(s.pyramid_tile('a',0,0,0),before,'Find then normalize changes the exact published fixture pixels');
});
