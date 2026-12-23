import type { Core, RawImage } from './core/core';
import type { AreaImageEdits, Grain, SheetRect, ToneParams } from './core/types';

export interface PrintCropRequest {
  area: string; w: number; h: number; source_um_per_px: number;
  needed_um_per_px: number; rect_um: SheetRect; tone: ToneParams;
  edits?: AreaImageEdits | null; max_level: number;
}
export interface PrintCropPlan {
  request: PrintCropRequest; level: number; scale: number; w: number; h: number;
  patch: [number,number,number,number];
}
export interface PrintCropProvider {
  crop(request: PrintCropRequest, signal: AbortSignal): Promise<RawImage>;
}
export const PRINT_TILE_PATCH_BUDGET = 4*1024*1024;
export const PRINT_TILE_CONCURRENCY = 2;
export interface PrintTileAccess {
  tileSize: number;
  /** Network and cache belong to the loader. Return grey pixels, with the
   * published base curve already baked, exactly as core.pyramidTile does. */
  read(area:string,level:number,col:number,row:number,signal:AbortSignal):Promise<RawImage>;
  /** A changed CLAHE or per-grain base or percentile stretch cannot be reconstructed from local
   * published tiles. Load only this area, then return its resident provider. */
  requireArea?(area:string,reason:string,signal:AbortSignal):Promise<PrintCropProvider>;
  processingReason?(request:PrintCropRequest):string | null;
  publishedTone?(area:string):ToneParams;
}
/** Point display operators are reproducible; area-dependent base operations
 * require the original processed area when they differ from the publication. */
export function publishedPrintReason(current:ToneParams,published:ToneParams):string|null {
  if(current.low_pct!==published.low_pct || current.high_pct!==published.high_pct)return 'Changed percentile stretch needs the full-area histogram';
  if(current.clahe!==published.clahe || current.clahe && (current.clahe_tile!==published.clahe_tile || current.clahe_clip!==published.clahe_clip))return 'Changed local contrast needs the full area';
  if(JSON.stringify(current.grain_norm)!==JSON.stringify(published.grain_norm))return 'Changed per-grain normalization needs the full area';
  return null;
}
type RasterCore = Pick<Core,'printCropPlan'|'printCropPixels'>;
/** Pure orchestration: no fetch, cache ownership, Canvas, or session loading.
 * Two tiles in flight, at most 4 MiB of assembled grey pixels, no whole area. */
export class TilePrintCrops implements PrintCropProvider {
  readonly work={tiles:0,bytesDecoded:0,patchBytes:0};
  private core:RasterCore;
  private access:PrintTileAccess;
  constructor(core:RasterCore,access:PrintTileAccess) {this.core=core;this.access=access;}
  async crop(request:PrintCropRequest,signal:AbortSignal):Promise<RawImage> {
    signal.throwIfAborted();
    const published=this.access.publishedTone?.(request.area);
    const reason=this.access.processingReason?.(request) ?? (published ? publishedPrintReason(request.tone,published):null);
    if(reason) {
      if(!this.access.requireArea)throw new Error(`${request.area}: ${reason}; load this area's full-resolution images first.`);
      return (await this.access.requireArea(request.area,reason,signal)).crop(request,signal);
    }
    const plan=await this.core.printCropPlan(request);signal.throwIfAborted();
    const [x,y,w,h]=plan.patch,tile=this.access.tileSize;
    if(!Number.isSafeInteger(tile)||tile<1||w*h>PRINT_TILE_PATCH_BUDGET)throw new Error('Invalid print tile patch size');
    const patch=new Uint8Array(w*h);this.work.patchBytes=Math.max(this.work.patchBytes,patch.length);
    const jobs:{col:number;row:number}[]=[];
    if(w && h)for(let row=Math.floor(y/tile);row<=Math.floor((y+h-1)/tile);row++)for(let col=Math.floor(x/tile);col<=Math.floor((x+w-1)/tile);col++)jobs.push({col,row});
    let next=0;
    await Promise.all(Array.from({length:Math.min(PRINT_TILE_CONCURRENCY,jobs.length)},async()=>{
      while(next<jobs.length) {
        signal.throwIfAborted();const {col,row}=jobs[next++];
        const image=await this.access.read(request.area,plan.level,col,row,signal);signal.throwIfAborted();
        const tw=Math.min(tile,plan.w-col*tile),th=Math.min(tile,plan.h-row*tile);
        if(image.w!==tw||image.h!==th||image.data.length!==tw*th)throw new Error('Published print tile dimensions do not match the mosaic');
        this.work.tiles++;this.work.bytesDecoded+=image.data.length;
        const sx=Math.max(x,col*tile),ex=Math.min(x+w,col*tile+tw);
        for(let yy=Math.max(y,row*tile);yy<Math.min(y+h,row*tile+th);yy++)patch.set(image.data.subarray((yy-row*tile)*tw+sx-col*tile,(yy-row*tile)*tw+ex-col*tile),(yy-y)*w+sx-x);
        // Bound copying work and let input win before reading another tile.
        await new Promise<void>(resolve=>setTimeout(resolve,0));
      }
    }));
    signal.throwIfAborted();const result=await this.core.printCropPixels(plan,patch);signal.throwIfAborted();return result;
  }
}
/** Resident and published providers deliberately use the same crop sampler. */
export function loadedPrintCrops(core:Pick<Core,'printCropPlan'|'printCropPixels'|'pyramidTile'>,tileSize:number):PrintCropProvider {
  return new TilePrintCrops(core,{tileSize,read:(area,level,col,row)=>core.pyramidTile(area,level,col,row)});
}
export interface PrintScreenSource {
  provider:PrintCropProvider;
  requireArea?(area:string,reason:string,signal:AbortSignal):Promise<void>;
  request(area:string,rect:SheetRect,neededUmPerPx:number):PrintCropRequest;
  /** Oriented printable outlines, exactly the engine job's grain frame. */
  grains(area:string):Grain[];
}
// Installed by the published loader without importing UI components. No data is
// persisted. A screen snapshots this source once per plan generation.
const sources=new WeakMap<object,PrintScreenSource>();
export function setPrintScreenSource(owner:object,source:PrintScreenSource|null) {if(source)sources.set(owner,source);else sources.delete(owner);}
export function printScreenSource(owner:object) {return sources.get(owner);}
