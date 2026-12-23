import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as wasm from './core/pkg/grainatlas.js';
import {TilePrintCrops} from './print-crops.ts';
import {neutralTone} from './bundle-tone.ts';
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
const raw=bytes=>{const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);return {w:v.getUint32(0,true),h:v.getUint32(4,true),data:bytes.subarray(8)};};

test('published-size tiles make byte-identical sharp band and background PNGs to the full-area job',async()=>{
  const session=new wasm.Session('Invented exact print'),tone=neutralTone(),w=1301,h=603,u=1.24;
  const grains=[0,1,2].map(n=>({id:`40000000-0000-4000-8000-${String(n+1).padStart(12,'0')}`,number:n+1,
    centroid_um:[110+n*470,180],bbox_um:[80+n*470,130,140+n*470,230],polygon_um:[[80+n*470,130],[140+n*470,130],[140+n*470,230],[80+n*470,230]],
    area_um2:6000,eq_diameter_um:70,major_um:100,minor_um:60,orientation_deg:0,mean_intensity:.5,manual:true,scale_bar_um:20}));
  const project={schema_version:1,uuid:'10000000-0000-4000-8000-000000000001',name:'Invented exact print',created:'2026-01-01',package:{name:'Invented',path:'',reader:'synthetic'},areas:[{
    id:'a',uuid:'30000000-0000-4000-8000-000000000001',name:'Invented',sample:'Invented',pixel_size_nm:u*1000,stage_sign:[1,1],tiles:[],placement:null,photometric:null,mosaic:null,params:JSON.parse(wasm.default_params())}]};
  const pixels=Uint8Array.from({length:w*h},(_,i)=>32+(Math.floor(i%w/17)+Math.floor(i/w/13))%180);
  const core={
    printCropPlan:async request=>JSON.parse(wasm.print_crop_plan(JSON.stringify(request))),
    printCropPixels:async(plan,patch)=>raw(wasm.print_crop_pixels(JSON.stringify(plan),patch)),
  };
  let tiles=0;
  const provider=new TilePrintCrops(core,{tileSize:256,read:async(area,level,col,row)=>{
    tiles++;
    const parent=raw(session.pyramid_tile(area,level,Math.floor(col/2),Math.floor(row/2)));
    const x=col%2*256,y=row%2*256,tw=Math.min(256,parent.w-x),th=Math.min(256,parent.h-y),data=new Uint8Array(tw*th);
    for(let yy=0;yy<th;yy++)data.set(parent.data.subarray((yy+y)*parent.w+x,(yy+y)*parent.w+x+tw),yy*tw);
    return {w:tw,h:th,data};
  }});
  try {
    session.load_project(JSON.stringify(project));
    project.areas[0].mosaic=JSON.parse(session.load_bundle_area('a',w,h,pixels));
    for(const edits of [null,{version:1,areas:{a:{rotate_deg:90,flip_h:true,flip_v:false,masks:[],levels:{black:12,white:240}}}},{version:1,areas:{a:{rotate_deg:31.5,flip_h:false,flip_v:true,masks:[{points_um:[[200,100],[200,300]],radius_um:12}],crop:{kind:'rect',points_um:[[30,50],[1400,680]]}}}}]) {
      project.image_edits=edits;session.load_project(JSON.stringify(project));
      const params={paper:'a4',landscape:true,um_per_mm:5,pad_um:8,min_grain_um:0,grain_labels:false,enhance:{denoise:false,sharpen:false,strip:false}};
      const result=JSON.parse(session.print_sheets_open(JSON.stringify(params),JSON.stringify({a:grains}),JSON.stringify({a:tone}),''));
      const bands=result.plan.strips.filter(s=>!s.hidden).flatMap(s=>s.bands.map(b=>({s,b})));
      assert.ok(bands.length>0,'each invented image recipe has printable bands');
      for(let i=0;i<bands.length;i++)for(const density of [640,1600,3200]) {
        const {s,b}=bands[i],k=(s.section_um_per_mm??result.plan.sample_scales?.[s.sample]?.um_per_mm??result.plan.um_per_mm)/(s.transform?.scale??1);
        const request={area:'a',w,h,source_um_per_px:u,needed_um_per_px:k*Math.max(...result.plan.paper_mm)/density,rect_um:b.mosaic_rect_um,tone,edits:edits?.areas.a??null,max_level:2};
        const image=await provider.crop(request,new AbortController().signal);
        // Background swatches only read bounds. Rotation of a rectangle preserves
        // the same covered pixels after the exact engine-side orientation.
        const {printViewGrains,emptyImageEdits}=await import('./image-edits.ts');
        const oriented=printViewGrains(grains,edits?.areas.a??emptyImageEdits(),[w*u,h*u]);
        const actual=wasm.print_crop_pictures(image.w,image.h,image.data,JSON.stringify(b.mosaic_rect_um),JSON.stringify(oriented));
        const expected=session.print_task(result.job_id,density===640?'preview':density===1600?'sharp':`sharp:${density}`,i);
        assert.deepEqual(actual,expected,`density ${density}, orientation ${!!edits}, band ${i}`);
      }
    }
    assert.ok(tiles>0);
    assert.ok(provider.work.patchBytes<=4*1024*1024);
  } finally {session.free();}
});

test('a metadata-only opening job produces identical final SVG, registration, summary and PDF after its pixels arrive',()=>{
  const w=320,h=160,tone=neutralTone(),rawTone={...tone,gamma:1.7};
  const project={schema_version:1,uuid:'10000000-0000-4000-8000-000000000009',name:'Invented deferred output',created:'2026-01-01',package:{name:'Invented',path:'',reader:'synthetic'},areas:[{
    id:'a',uuid:'30000000-0000-4000-8000-000000000009',name:'Invented',sample:'Invented',pixel_size_nm:1000,stage_sign:[1,1],tiles:[],placement:null,photometric:null,
    mosaic:{w,h,um_per_px:1,origin_um:[0,0],tile_size:512,format:'webp',levels:[],sha256:''},params:{...JSON.parse(wasm.default_params()),tone:rawTone}}]};
  const grains={a:[0,1,2].map(n=>({id:`40000000-0000-4000-8000-${String(n+10).padStart(12,'0')}`,number:n+1,centroid_um:[45+n*90,60],bbox_um:[20+n*90,30,70+n*90,90],
    polygon_um:[[20+n*90,30],[70+n*90,30],[70+n*90,90],[20+n*90,90]],area_um2:3000,eq_diameter_um:60,major_um:60,minor_um:50,orientation_deg:0,mean_intensity:.5,manual:true,scale_bar_um:20}))};
  const params={paper:'a4',landscape:true,um_per_mm:3,pad_um:8,min_grain_um:0,grain_labels:true,printed:'2026-01-01 00:00 UTC',enhance:{denoise:false,sharpen:false,strip:false}};
  const pixels=Uint8Array.from({length:w*h},(_,i)=>32+(Math.floor(i%w/17)+Math.floor(i/w/13))%180);
  const early=new wasm.Session(project.name),full=new wasm.Session(project.name);
  try {
    // Record the real level-zero binding before either planning order.
    full.load_project(JSON.stringify(project));project.areas[0].mosaic=JSON.parse(full.load_bundle_area('a',w,h,pixels));
    full.load_project(JSON.stringify(project));early.load_project(JSON.stringify(project));
    const open=s=>JSON.parse(s.print_sheets_open(JSON.stringify(params),JSON.stringify(grains),JSON.stringify({a:tone}),''));
    const a=open(early),b=open(full);early.load_bundle_area('a',w,h,pixels);
    assert.deepEqual(a.plan,b.plan);assert.deepEqual(a.registration,b.registration);
    assert.equal(a.pages.length,b.pages.length);
    for(let i=0;i<a.pages.length;i++) {
      early.print_task(a.job_id,'quality',i);full.print_task(b.job_id,'quality',i);
    }
    assert.deepEqual(early.print_task(a.job_id,'full',0),full.print_task(b.job_id,'full',0));
    assert.deepEqual(early.print_task(a.job_id,'summary',0),full.print_task(b.job_id,'summary',0));
    for(const [s,r] of [[early,a],[full,b]]) {
      s.print_task(r.job_id,'pdf_begin',0);
      for(const action of ['pdf_prepare','pdf_page'])for(let i=0;i<r.pages.length;i++)s.print_task(r.job_id,action,i);
    }
    assert.deepEqual(early.print_task(a.job_id,'pdf_finish',0),full.print_task(b.job_id,'pdf_finish',0));
  } finally {early.free();full.free();}
});

test('lazy page frames preserve all six samples, page switches and byte-identical SVG, registration, summary and PDF',()=>{
  const tone=neutralTone(),w=64,h=32;
  const areas=Array.from({length:6},(_,i)=>({id:`a${i}`,uuid:`30000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,name:`Invented area ${i}`,sample:`Invented sample ${i}`,pixel_size_nm:1000,stage_sign:[1,1],tiles:[],placement:null,photometric:null,
    mosaic:{w,h,um_per_px:1,origin_um:[0,0],tile_size:512,format:'webp',levels:[],sha256:''},params:JSON.parse(wasm.default_params())}));
  const project={schema_version:1,uuid:'10000000-0000-4000-8000-000000000010',name:'Invented lazy frames',created:'2026-01-01',package:{name:'Invented',path:'',reader:'synthetic'},areas};
  const grains=Object.fromEntries(areas.map((a,i)=>[a.id,[{id:`40000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,number:1,sample:a.sample,label:`${a.sample}/1`,centroid_um:[25,15],bbox_um:[20,10,30,20],polygon_um:[[20,10],[30,10],[30,20],[20,20]],area_um2:100,eq_diameter_um:11,major_um:10,minor_um:10,orientation_deg:0,mean_intensity:.5,manual:true,scale_bar_um:10}]]));
  const params={paper:'a4',packing:'lines',organize:'sample',template:'strip',planner_version:3,landscape:true,um_per_mm:0.3,pad_um:8,min_grain_um:0,grain_labels:false,printed:'2026-01-01 00:00 UTC',enhance:{denoise:false,sharpen:false,strip:false}};
  const tones=Object.fromEntries(areas.map(a=>[a.id,tone])),pixels=Uint8Array.from({length:w*h},(_,i)=>32+i%180);
  const eager=new wasm.Session(project.name),lazy=new wasm.Session(project.name),before=JSON.stringify(project);
  try {
    for(const session of [eager,lazy]){session.load_project(before);for(const area of areas)session.load_bundle_area(area.id,w,h,pixels);}
    const args=[JSON.stringify(params),JSON.stringify(grains),JSON.stringify(tones),''];
    const a=JSON.parse(eager.print_sheets_open(...args)),b=JSON.parse(lazy.print_sheets_lazy(...args,0));
    assert.equal(a.pages.length,6);assert.equal(b.pages.length,6);
    assert.equal(b.pages.filter(p=>p.includes('data-print-deferred-sheet=')).length,5);
    assert.deepEqual(a.plan,b.plan);assert.deepEqual(a.registration,b.registration);assert.deepEqual(a.stats,b.stats);
    for(const page of [5,1,4,0,3,2]) {
      assert.deepEqual(lazy.print_task(b.job_id,'screen',page),eager.print_task(a.job_id,'screen',page),`labelled page ${page+1}`);
    }
    for(let page=0;page<6;page++){eager.print_task(a.job_id,'quality',page);lazy.print_task(b.job_id,'quality',page);}
    for(const action of ['full','summary'])assert.deepEqual(lazy.print_task(b.job_id,action,0),eager.print_task(a.job_id,action,0),action);
    for(const [session,result] of [[eager,a],[lazy,b]]){
      session.print_task(result.job_id,'pdf_begin',0);
      for(const action of ['pdf_prepare','pdf_page'])for(let page=0;page<6;page++)session.print_task(result.job_id,action,page);
    }
    assert.deepEqual(lazy.print_task(b.job_id,'pdf_finish',0),eager.print_task(a.job_id,'pdf_finish',0));
    assert.equal(JSON.stringify(project),before);
  } finally {eager.free();lazy.free();}
});
