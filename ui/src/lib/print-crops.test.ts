import {it,expect,vi} from 'vitest';
import {TilePrintCrops,loadedPrintCrops,publishedPrintReason,PRINT_TILE_PATCH_BUDGET} from './print-crops';
import type {PrintCropRequest,PrintCropPlan} from './print-crops';
const request={area:'invented',w:1024,h:512,source_um_per_px:1,needed_um_per_px:2,rect_um:[250,0,550,200],max_level:2} as PrintCropRequest;
const plan:PrintCropPlan={request,level:1,scale:2,w:512,h:256,patch:[125,0,150,100]};
it('reads only intersecting level tiles, bounds concurrency and gives both providers identical pixels',async()=>{
  let active=0,peak=0;
  const read=vi.fn(async(_a:string,level:number,col:number,row:number)=>{
    expect(level).toBe(1);expect(row).toBe(0);expect([0,1]).toContain(col);
    peak=Math.max(peak,++active);await Promise.resolve();active--;
    return {w:256,h:256,data:new Uint8Array(256*256).fill(col+10)};
  });
  const raster={printCropPlan:vi.fn(async()=>plan),printCropPixels:vi.fn(async(_p:PrintCropPlan,data:Uint8Array)=>({w:150,h:100,data}))};
  const provider=new TilePrintCrops(raster,{tileSize:256,read});const signal=new AbortController().signal;
  const a=await provider.crop(request,signal),b=await loadedPrintCrops({...raster,pyramidTile:read},256).crop(request,signal);
  expect(a).toEqual(b);expect(a.data[0]).toBe(10);expect(a.data[131]).toBe(11);expect(peak).toBeLessThanOrEqual(2);
  expect(provider.work).toEqual({tiles:2,bytesDecoded:2*256*256,patchBytes:15000});expect(provider.work.patchBytes).toBeLessThanOrEqual(PRINT_TILE_PATCH_BUDGET);
});
it('cancels before raster publication and names base processing that requires the full area',async()=>{
  const control=new AbortController(),raster={printCropPlan:vi.fn(async()=>plan),printCropPixels:vi.fn()};
  const provider=new TilePrintCrops(raster,{tileSize:256,read:async()=>{control.abort();return {w:256,h:256,data:new Uint8Array(256*256)};}});
  await expect(provider.crop(request,control.signal)).rejects.toThrow();expect(raster.printCropPixels).not.toHaveBeenCalled();
  const unsupported=new TilePrintCrops(raster,{tileSize:256,read:vi.fn(),processingReason:()=> 'Changed per-grain normalization'});
  await expect(unsupported.crop(request,new AbortController().signal)).rejects.toThrow('invented: Changed per-grain normalization');
});

it('distinguishes reconstructible display edits from area-dependent published-base edits',()=>{
  const published={low_pct:1,high_pct:99,clahe:true,clahe_tile:64,clahe_clip:2,grain_norm:{enabled:false}} as any;
  expect(publishedPrintReason({...published,exposure:1,contrast:20,gamma:1.3,black:0.1,white:0.9,invert:true},published)).toBeNull();
  expect(publishedPrintReason({...published,low_pct:2},published)).toContain('histogram');
  expect(publishedPrintReason({...published,clahe_clip:3},published)).toContain('local contrast');
  expect(publishedPrintReason({...published,grain_norm:{enabled:true}},published)).toContain('per-grain');
});
