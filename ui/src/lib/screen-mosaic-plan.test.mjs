import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import init, { Session, default_params } from './core/pkg/grainatlas.js';
import { screenPerformanceMount } from './screen-performance-fixture.ts';
import { mosaicPlanProject } from './mosaic-plan-project.ts';
await init({module_or_path:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});

test('real wasm mosaic plans are byte-identical with dense UI geometry removed', t => {
  const mount=screenPerformanceMount(),params=JSON.parse(default_params());
  const areas=mount.areas.map((a,i)=>({...a,name:a.id,uuid:`30000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,pixel_size_nm:1000,stage_sign:[1,1],params,
    mosaic:{...a.mosaic,um_per_px:1,origin_um:[0,0],tile_size:256,format:'webp',sha256:a.id,levels:[]},
    placement:{tiles:[],pairs:[],width:13500,height:2000,rms_residual:0,max_residual:0},photometric:null,area_meta:{}}));
  const p={schema_version:1,uuid:'10000000-0000-4000-8000-000000000001',name:'Invented',created:'',package:{name:'Invented',path:'',reader:'loose',kind:'loose',meta:{}},upbdb:{},settings:{},areas,grainatlas_ui:{grains:mount.grains,spots:mount.elements.spots,labels:[]}};
  const s=new Session('Invented');t.after(()=>s.free());s.load_project(JSON.stringify(p));
  for(const whole_mount of [false,true])for(const format of ['tiff','png'])for(const size_choice of ['full','downsample','split']){
    const options=JSON.stringify({area_ids:areas.map(a=>a.id),whole_mount,values:'original',format,size_choice,png_bits:16});
    assert.equal(s.mosaic_export_plan(JSON.stringify(mosaicPlanProject(p)),options),s.mosaic_export_plan(JSON.stringify(p),options));
  }
});
