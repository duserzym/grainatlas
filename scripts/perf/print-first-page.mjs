// Geometry-only opening and tile-crop budget. Offline, procedural grey tiles.
// No network, browser paint, browser image decode, WebP decode or loaded mosaics.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const [pkg,input,out]=process.argv.slice(2),wasm=await import(pathToFileURL(pkg+'/grainatlas.js'));
const exports=wasm.initSync({module:readFileSync(pkg+'/grainatlas_bg.wasm')});
const v=JSON.parse(readFileSync(input+'/input.json'));
const grains=JSON.stringify(v.project.grainatlas_ui.grains),tone=JSON.stringify(v.project.grainatlas_ui.tone),params=JSON.stringify(v.params);
const project=JSON.stringify(v.project),seed=new wasm.Session('Invented idle preparation');seed.load_project(project);
const begin=performance.now(),prepared=JSON.parse(seed.print_sheets_open(params,grains,tone,''));
const prepare_ms=performance.now()-begin;seed.free();const reports=[];
for(const mode of ['none','prepared']) {
 const session=new wasm.Session('Invented first visit');session.load_project(project);
 let planRequestBytes=grains.length+tone.length+params.length;
 const start=performance.now();
 const raw=mode==='prepared' ? session.print_plan_open(JSON.stringify(prepared.plan),'[]',grains,tone) : session.print_sheets_open(params,grains,tone,'');
 const r=JSON.parse(raw),frames_ms=performance.now()-start;
 if(mode==='prepared')planRequestBytes+=JSON.stringify(prepared.plan).length;
 const labelStart=performance.now(),labels=session.print_task(r.job_id,'screen',0),labels_ms=performance.now()-labelStart;
 let tiles=0,decoded=0,patchPeak=0,pngBytes=0,bandPixels=0;
 const bandNumbers=new Set([...r.pages[0].matchAll(/grainatlas-band:(\d+)/g)].map(m=>Number(m[1])));
 let index=0;
 for(const strip of r.plan.strips.filter(s=>!s.hidden))for(const band of strip.bands) {
  if(!bandNumbers.has(index++))continue;
  const area=v.project.areas.find(a=>a.id===strip.area),m=area.mosaic,u=m.um_per_px;
  const k=(strip.section_um_per_mm ?? r.plan.sample_scales[strip.sample]?.um_per_mm ?? r.plan.um_per_mm)/(strip.transform?.scale??1);
  const request={area:strip.area,w:m.w,h:m.h,source_um_per_px:u,needed_um_per_px:k*Math.max(...r.plan.paper_mm)/1600,rect_um:band.mosaic_rect_um,tone:v.project.grainatlas_ui.tone[strip.area],edits:v.project.image_edits?.areas[strip.area]??null,max_level:16};
  const p=JSON.parse(wasm.print_crop_plan(JSON.stringify(request))),[x,y,w,h]=p.patch,patch=new Uint8Array(w*h);
  patchPeak=Math.max(patchPeak,patch.length);
  const tile=256;
  for(let row=Math.floor(y/tile);row<=Math.floor((y+h-1)/tile);row++)for(let col=Math.floor(x/tile);col<=Math.floor((x+w-1)/tile);col++) {
    const tw=Math.min(tile,p.w-col*tile),th=Math.min(tile,p.h-row*tile);tiles++;decoded+=tw*th;
    // Procedural already-published grey. This is not a WebP decode measurement.
    for(let yy=Math.max(y,row*tile);yy<Math.min(y+h,row*tile+th);yy++)for(let xx=Math.max(x,col*tile);xx<Math.min(x+w,col*tile+tw);xx++)patch[(yy-y)*w+xx-x]=32+((Math.floor(xx*p.scale/17)+Math.floor(yy*p.scale/13))%180);
  }
  const cropped=wasm.print_crop_pixels(JSON.stringify(p),patch),dv=new DataView(cropped.buffer,cropped.byteOffset,cropped.byteLength),cw=dv.getUint32(0,true),ch=dv.getUint32(4,true);
  bandPixels+=cw*ch;
  const pictures=wasm.print_crop_pictures(cw,ch,cropped.subarray(8),JSON.stringify(band.mosaic_rect_um),JSON.stringify(v.project.grainatlas_ui.grains[strip.area]));pngBytes+=pictures.length;
 }
 reports.push({mode,prepare_ms,frames_ms,labels_ms,engine_and_procedural_crops_ms:performance.now()-start,pages:r.pages.length,tiles_fetched:tiles,grey_bytes_decoded:decoded,peak_patch_bytes:patchPeak,crop_pixels:bandPixels,png_bytes:pngBytes,frame_response_bytes:Buffer.byteLength(raw),label_response_bytes:labels.length,plan_request_bytes:planRequestBytes,wasm_heap_bytes:exports.memory.buffer.byteLength,rss_bytes:process.memoryUsage().rss,ui_thread_ms:null,browser_first_sharp_ms:null,network_ms:null,webp_decode_ms:null});session.free();
}
mkdirSync(out,{recursive:true});writeFileSync(out+'/first-page.json',JSON.stringify({mount:{areas:6,grains:Object.values(v.project.grainatlas_ui.grains).flat().length,spots:v.project.grainatlas_ui.spots.length},reports},null,2));console.log(JSON.stringify(reports));
