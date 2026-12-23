import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as wasm from './core/pkg/grainatlas.js';
import {TilePrintCrops,PRINT_TILE_PATCH_BUDGET} from './print-crops.ts';
import {neutralTone} from './bundle-tone.ts';
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
const raw=bytes=>{const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);return {w:view.getUint32(0,true),h:view.getUint32(4,true),data:bytes.subarray(8)};};
for(const rotated of [false,true])test(`a legal band over 4 Mi pixels splits without losing sharpness or a pixel (rotated ${rotated})`,async()=>{
  const w=2601,h=1801,tile=256,source=Uint8Array.from({length:w*h},(_,i)=>(i%w*17+Math.floor(i/w)*31)%256);
  let peak=0,plans=0,reads=0;
  const raster={printCropPlan:async request=>{plans++;return JSON.parse(wasm.print_crop_plan(JSON.stringify(request)));},printCropPixels:async(plan,patch)=>{peak=Math.max(peak,patch.length);return raw(wasm.print_crop_pixels(JSON.stringify(plan),patch));}};
  const provider=new TilePrintCrops(raster,{tileSize:tile,read:async(_area,level,col,row)=>{
    reads++;assert.equal(level,0,'coarser pixels would miss the requested sharpness');
    const tw=Math.min(tile,w-col*tile),th=Math.min(tile,h-row*tile),data=new Uint8Array(tw*th);
    for(let y=0;y<th;y++)data.set(source.subarray((row*tile+y)*w+col*tile,(row*tile+y)*w+col*tile+tw),y*tw);
    return {w:tw,h:th,data};
  }});
  const request={area:'invented',w,h,source_um_per_px:1,needed_um_per_px:1,rect_um:[0,0,rotated?h:w,rotated?w:h],tone:neutralTone(),edits:rotated?{rotate_deg:90,flip_h:false,flip_v:false,masks:[]}:null,max_level:4};
  const result=await provider.crop(request,new AbortController().signal);
  assert.equal(result.w,rotated?h:w);assert.equal(result.h,rotated?w:h);assert.equal(result.data.length,w*h);
  const expected=rotated?new Uint8Array(w*h):source;
  if(rotated)for(let y=0;y<w;y++)for(let x=0;x<h;x++)expected[y*h+x]=source[(h-1-x)*w+y];
  assert.deepEqual(result.data,expected);
  // Encoding a stitched band must also remain legal; the patch limit applies
  // to each sampled crop, not to the final picture handed to the PNG encoder.
  assert.ok(wasm.print_crop_pictures(result.w,result.h,result.data,JSON.stringify(request.rect_um),'[]').length>4);
  assert.ok(peak<=PRINT_TILE_PATCH_BUDGET);assert.ok(plans>1);assert.ok(reads>0);
});
