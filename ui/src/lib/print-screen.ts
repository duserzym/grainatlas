import {isCancellation} from './cancellation';
import type { Core } from './core/core';
import type { PrintScreenSource } from './print-crops';
import type { ItemSpotPage, SheetResult } from './core/types';
import { decodePrintPicture, releasePicture, pictureResidentBytes, PRINT_PICTURE_BUDGET, type PrintPicture, PrintPictureCapacity, printPictureCost, registerPictureCache, reclaimPrintPictures, pictureAge } from './print-picture';
import { loadFonts } from './page-items/adapter';

export interface ScreenSheet {
  svg: string;
  report?: import('./core/types').SpotLabelReport;
  items?: SheetResult['items'] extends (infer T)[] | undefined ? T : never;
  spot_labels?: SheetResult['stats']['spot_labels'];
  spot_page?: ItemSpotPage | null;
  spots_left_off?: string[] | null;
}
const bandsIn = (svg: string) => [...new Set([...svg.matchAll(/grainatlas-(?:band|frame):(\d+)/g)].map(m => Number(m[1])))];

// Undo/redo and repeated templates share decoded assets inside the existing
// global decoded-picture cap. Only cache references are evicted, never DOM refs.
const historyImages=new Map<string,{pictures:PrintPicture[];level:number;bytes:number;age:number}>();
export const HISTORY_PICTURE_BUDGET=32*1024*1024;
export const SCREEN_PAGE_BUDGET=8*1024*1024;
let historyBytes=0;
const screens=new Set<PrintScreen>();
function dropHistory(key:string) {const old=historyImages.get(key);if(old){historyImages.delete(key);historyBytes-=old.bytes;old.pictures.forEach(releasePicture);}}
function trimHistory(reserve=0) {
  while(historyImages.size && (historyBytes>HISTORY_PICTURE_BUDGET || pictureResidentBytes()+reserve>PRINT_PICTURE_BUDGET))dropHistory(historyImages.keys().next().value!);
}
registerPictureCache(()=>[...historyImages].map(([key,entry])=>({speculative:false,age:entry.age,evict:()=>dropHistory(key)})));
export function clearPrintPictureHistory() {for(const key of historyImages.keys())dropHistory(key);}
/** Screen geometry and pixels never replace the job's export result. */
export class PrintScreen {
  private images = new Map<string, PrintPicture>();
  private levels = new Map<number, number>();
  private zoomImages=new Map<number,{pictures:PrintPicture[];pixels:number;limited:boolean;age:number}>();
  private imageAges=new Map<number,number>();
  private protectedBands=new Map<number,number>();
  private capacityLevels=new Map<number,number>();
  private speculationFull=false;
  private foregroundDensity=1600;
  private foregroundPage:number[]=[];
  private unregisterCache=registerPictureCache(()=>[
    ...[...this.zoomImages].filter(([band])=>!this.protectedBands.has(band)).map(([band,e])=>({speculative:true,age:e.age,evict:()=>{if(this.zoomImages.get(band)===e){this.zoomImages.delete(band);e.pictures.forEach(releasePicture);}}})),
    ...[...this.levels].filter(([band])=>!this.protectedBands.has(band)).map(([band])=>({speculative:false,age:this.imageAges.get(band) ?? 0,evict:()=>this.evictBand(band)})),
  ]);
  private cacheRefs(picture:PrintPicture) {
    let refs=0;
    for(const entry of historyImages.values())for(const p of entry.pictures)if(p===picture)refs++;
    for(const screen of screens){for(const p of screen.images.values())if(p===picture)refs++;for(const entry of screen.zoomImages.values())for(const p of entry.pictures)if(p===picture)refs++;}
    return refs;
  }
  private evictBand(band:number) {
    const keys=[`grainatlas-band:${band}`,`grainatlas-frame:${band}`];
    if(this.protectedBands.has(band) || keys.some(k=>{const p=this.images.get(k);return p && p.refs>this.cacheRefs(p);}))return;
    for(const key of keys){const p=this.images.get(key);if(p){this.images.delete(key);this.bytes-=p.bytes;releasePicture(p);}}
    this.levels.delete(band);this.capacityLevels.delete(band);this.imageAges.delete(band);
  }
  private satisfies(band:number,pixels:number) {return this.levels.has(band) && Math.max(this.levels.get(band)!,this.capacityLevels.get(band) ?? 0)>=pixels;}
  memoryResolution(key:string) {return this.capacityLevels.has(Number(key.split(':')[1]));}
  memoryLimited(page:number) {const svg=this.sheets.get(page)?.svg;return !!svg && bandsIn(svg).some(b=>this.capacityLevels.has(b));}
  private sourceLimits = new Set<number>();
  atSourceResolution(page:number) {const svg=this.sheets.get(page)?.svg;return !!svg && bandsIn(svg).some(b=>this.sourceLimits.has(b));}
  sourceResolution(key:string) {return this.sourceLimits.has(Number(key.split(':')[1]));}
  private identities: string[] = [];
  private pageIndices=new Map<string,number>();
  private pageRequests=new Map<number,Promise<ScreenSheet>>();
  private itemRevision=0;
  readonly work = {requests:0,bytes:0,decoded:0,swaps:0};
  private listeners = new Set<() => void>();
  private imageListeners = new Set<(key: string) => void>();
  private requests = new Map<string, Promise<void>>();
  private sheets = new Map<number, ScreenSheet>();
  private visiblePage: number | undefined;
  private noticePages = new Set<number>();
  private noticeSpots = new Map<number, ItemSpotPage>();
  private noticeCosts = new Map<number,number>();
  private noticeBytes=0;
  private noticeReports = new Map<number, NonNullable<ScreenSheet['report']>>();
  get reports() {return [...this.noticeReports.values()].sort((a,b)=>a.sheet-b.sheet);}
  noticesComplete(total:number) {return this.noticePages.size>=total && (!this.stripped || this.stripNotices.size===this.bandPlans.length);}
  private recordNotice(page:number,value:Pick<ScreenSheet,'report'|'spot_page'>) {
    const report=value.spot_page?.report ?? value.report;
    const cost=JSON.stringify(value.spot_page ?? report ?? null).length*2;
    const bytes=this.noticeBytes-(this.noticeCosts.get(page) ?? 0)+cost;
    if(bytes>SCREEN_PAGE_BUDGET)throw new Error('Print notices exceed the preview memory limit. Export or use a smaller layout to complete the checks.');
    this.noticeBytes=bytes;this.noticeCosts.set(page,cost);
    this.noticePages.add(page);
    if(report && JSON.stringify(this.noticeReports.get(page))!==JSON.stringify(report))this.noticeReports.set(page,report);
    if(value.spot_page && JSON.stringify(this.noticeSpots.get(page))!==JSON.stringify(value.spot_page))this.noticeSpots.set(page,value.spot_page);
    this.notify();
  }
  async nextNotice(total:number,signal:AbortSignal=this.controller.signal) {
    const page=Array.from({length:total},(_,i)=>i).find(i=>!this.noticePages.has(i));
    if(this.disposed)return;
    const requestSignal=AbortSignal.any([signal,this.controller.signal]);requestSignal.throwIfAborted();
    if(page!==undefined) {
      const bytes=await this.core.printTask(this.job,'notices',page,undefined,true,requestSignal);
      if(!this.disposed)this.recordNotice(page,JSON.parse(new TextDecoder().decode(bytes)));
    } else if(this.stripped) {
      const band=this.bandPlans.findIndex((_,i)=>!this.stripNotices.has(i));
      if(band<0)return;
      await this.crops?.requireArea?.(this.bandPlans[band].area,'Checking print background needs full-resolution images',requestSignal);
      if(this.disposed)return;
      const bytes=await this.core.printTask(this.job,'strip_notice',band,undefined,true,requestSignal);
      if(!this.disposed){this.stripNotices.set(band,JSON.parse(new TextDecoder().decode(bytes)));this.notify();}
    }
  }
  private sheetCosts=new Map<number,number>();
  private token = 0;
  private cancelEpoch=0;
  private disposed = false;
  private controller=new AbortController();
  private enhanced=false;
  private stripped=false;
  private stripNotices=new Map<number,string>();
  get stripStats() {return this.stripped ? {stripped:[...this.stripNotices.values()].filter(s=>s==='stripped').length,strip_refused:[...this.stripNotices.values()].filter(s=>s.startsWith('kept:')).length,ready:this.stripNotices.size===this.bandPlans.length} : null;}
  private bandPlans: {area:string;rect:[number,number,number,number];k:number}[]=[];
  private bytes = 0;
  error = '';
  stage = '';
  stopped = false;
  constructor(readonly core: Core, readonly job: number, private changed: () => void = () => {}, result?: SheetResult, source: string | Record<string,string> = '', previous?: PrintScreen | null, private crops?:PrintScreenSource) {
    screens.add(this);
    this.stripped=!!result?.plan.params.enhance?.strip;
    this.enhanced=!!result && Object.entries(result.plan.params.enhance ?? {}).some(([key,value])=>['denoise','sharpen','strip'].includes(key) && value===true);
    this.bandPlans=result?.plan.strips.filter(s=>!s.hidden).flatMap(s=>s.bands.map(b=>({area:s.area,rect:b.mosaic_rect_um,k:(s.section_um_per_mm ?? result.plan.sample_scales?.[s.sample]?.um_per_mm ?? result.plan.um_per_mm)/(s.transform?.scale ?? 1)*Math.max(...result.plan.paper_mm)}))) ?? [];
    result?.pages.forEach((svg,i)=>this.pageIndices.set(svg,i));
    this.identities=result?.plan.strips.filter(s=>!s.hidden).flatMap(s=>s.bands.map(b=>JSON.stringify([typeof source==='string'?source:source[s.area],s.area,b.mosaic_rect_um,result.plan.params.enhance]))) ?? [];
    for(let band=0;band<this.identities.length;band++) {
      const cached=historyImages.get(this.identities[band]);
      if(!cached)continue;
      historyImages.delete(this.identities[band]);historyImages.set(this.identities[band],cached);
      cached.pictures.forEach((picture,i)=>{picture.refs++;this.images.set(`grainatlas-${i?'frame':'band'}:${band}`,picture);this.bytes+=picture.bytes;});
      this.levels.set(band,cached.level);
      const bp=this.bandPlans[band];if(bp && this.crops && this.crops.request(bp.area,bp.rect,bp.k/cached.level).source_um_per_px>=bp.k/cached.level)this.sourceLimits.add(band);
    }
    if(previous) for(let band=0;band<this.identities.length;band++) {
      if(this.levels.has(band))continue;
      const prior=previous.identities.indexOf(this.identities[band]);
      if(prior<0) continue;
      for(const kind of ['band','frame']) {
        const picture=previous.images.get(`grainatlas-${kind}:${prior}`);
        if(picture) {picture.refs++;this.images.set(`grainatlas-${kind}:${band}`,picture);this.bytes+=picture.bytes;}
      }
      if(previous.levels.has(prior)) this.levels.set(band,previous.levels.get(prior)!);
      if(previous.sourceLimits.has(prior))this.sourceLimits.add(band);
    }
  }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  subscribeImages(listener: (key: string) => void) { this.imageListeners.add(listener); return () => { this.imageListeners.delete(listener); }; }
  private notify() { for (const listener of this.listeners) listener(); this.changed(); }
  private cacheSheet(index:number,value:ScreenSheet,cost=JSON.stringify(value).length*2) {
    if(cost>SCREEN_PAGE_BUDGET)throw new Error('This sheet exceeds the print preview memory limit. The previous sheet is still shown.');
    const previous=this.sheets.get(index);
    if(previous?.svg===value.svg && JSON.stringify(previous)===JSON.stringify(value))return;
    const victims:number[]=[];
    let retained=[...this.sheetCosts].reduce((sum,[page,bytes])=>sum+(page===index?0:bytes),0);
    for(const [page,bytes] of this.sheetCosts) {
      if(retained+cost<=SCREEN_PAGE_BUDGET)break;
      if(page===index || page===this.visiblePage)continue;
      victims.push(page);retained-=bytes;
    }
    if(retained+cost>SCREEN_PAGE_BUDGET)throw new Error('This sheet and the displayed sheet exceed the print preview memory limit. The previous sheet is still shown.');
    for(const page of [...victims,index]){this.sheets.delete(page);this.sheetCosts.delete(page);}
    this.sheets.set(index,value);this.sheetCosts.set(index,cost);
  }
  page(page: number) { return this.sheets.get(page); }
  /** A labelled, already decoded frame can mount synchronously on a mode change. */
  resolved(svg:string,pixels=1600):string|undefined {
    const index=this.pageIndices.get(svg);
    const labelled=index===undefined?undefined:this.sheets.get(index);
    if(index!==undefined && !labelled)return;
    const frame=labelled?.svg ?? svg;
    return !this.disposed && !frame.includes('data-print-deferred-sheet=') && bandsIn(frame).every(band=>this.satisfies(band,pixels)) ? frame : undefined;
  }
  sharpReady(page:number) {const sheet=this.sheets.get(page);return !!sheet && bandsIn(sheet.svg).every(band=>this.satisfies(band,1600));}
  /** An ephemeral view for editors; the original plan/registration/stats stay intact. */
  private displayed?: {result:SheetResult; page:number; sheet?:ScreenSheet; spot?:ItemSpotPage; value:SheetResult};
  display(result: SheetResult, page?:number): SheetResult {
    if (page !== undefined) {
      this.visiblePage=page;
      const sheet=this.sheets.get(page),spot=this.noticeSpots.get(page),old=this.displayed;
      if(old?.result===result && old.page===page && old.sheet===sheet && old.spot===spot)return old.value;
      const pages=result.pages.slice(),items=result.items?.slice();
      if(sheet){pages[page]=sheet.svg;if(items && sheet.items)items[page]=sheet.items;}
      const spotPage=sheet?.spot_page ?? spot;
      const sameSpot=spotPage && result.plan.item_context?.spot_pages?.find(p=>p.sheet===spotPage.sheet);
      const plan=spotPage && result.plan.item_context && JSON.stringify(sameSpot)!==JSON.stringify(spotPage) ? {...result.plan,item_context:{...result.plan.item_context,
        spot_pages:[...(result.plan.item_context.spot_pages ?? []).filter(p=>p.sheet!==spotPage.sheet),spotPage].sort((a,b)=>a.sheet-b.sheet)}} : result.plan;
      const value={...result,pages,items,plan};
      this.displayed={result,page,sheet,spot,value};return value;
    }
    const spotPages = new Map((result.plan.item_context?.spot_pages ?? []).map(p=>[p.sheet,p]));
    for(const page of this.noticeSpots.values())spotPages.set(page.sheet,page);
    for(const page of this.sheets.values())if(page.spot_page)spotPages.set(page.spot_page.sheet,page.spot_page);
    return {...result, pages:result.pages.map((svg,i)=>this.page(i)?.svg ?? svg),
      items:result.items?.map((items,i)=>this.page(i)?.items ?? items),
      plan:{...result.plan, ...(result.plan.item_context ? {item_context:{...result.plan.item_context,spot_pages:[...spotPages.values()].sort((a,b)=>a.sheet-b.sheet)}} : {})}};
  }
  fail(error:unknown) {if(!this.disposed && !isCancellation(error)){this.error=error instanceof Error?error.message:String(error);this.notify();}}
  waitingForZoom(waiting:boolean) {
    const label='Preparing sharper preview…',next=waiting?label:this.stage===label?'':this.stage;
    if(!this.disposed && this.stage!==next){this.stage=next;this.notify();}
  }
  updateItems(result: SheetResult) {
    this.itemRevision++;
    result.pages.forEach((svg,index)=>this.pageIndices.set(svg,index));
    for(const [index,cached] of [...this.sheets]) {
      const page=result.items?.find(p=>p.sheet===index+1);
      if(!page || !cached.items)continue;
      if(page===cached.items || (page.svg===cached.items.svg && JSON.stringify(page)===JSON.stringify(cached.items)))continue;
      const inner=(svg:string)=>svg.replace(/^\s*<svg\b[^>]*>/,'').replace(/<\/svg>\s*$/,'');
      this.cacheSheet(index,{...cached,svg:cached.svg.replace(inner(cached.items.svg),inner(page.svg)),items:page});
    }
  }
  get residentBytes() { return this.bytes; }
  get retainedBytes() { return [...this.zoomImages.values()].reduce((n,e)=>n+e.pictures.reduce((m,p)=>m+p.bytes+p.pixels,0),0) + this.noticeBytes + [...this.images.values()].reduce((n,p)=>n+p.bytes+p.pixels,0) + [...this.sheets.values()].reduce((n,p)=>n+JSON.stringify(p).length*2,0); }
  image(key: string) { const value=this.images.get(key); if (!value) return ''; this.images.delete(key); this.images.set(key,value); return value.url; }
  private publish(band: number, pictures: PrintPicture[], pixels: number) {
    // Both images have decoded. Publish the pair in one turn; never clear hrefs.
    for (const [i,kind] of ['band','frame'].entries()) {
      const key=`grainatlas-${kind}:${band}`,old=this.images.get(key);
      if(old) {this.bytes-=old.bytes;releasePicture(old);}
      this.images.set(key,pictures[i]);this.bytes+=pictures[i].bytes;
    }
    this.levels.set(band,pixels);this.imageAges.set(band,pictureAge());this.work.swaps++;
    const identity=this.identities[band];
    if(identity) {
      dropHistory(identity);
      const bytes=pictures.reduce((n,p)=>n+p.bytes+p.pixels,0);
      pictures.forEach(p=>p.refs++);historyImages.set(identity,{pictures,level:pixels,bytes,age:pictureAge()});historyBytes+=bytes;trimHistory();
    }
    for(const kind of ['band','frame']) for(const listener of this.imageListeners) listener(`grainatlas-${kind}:${band}`);
  }
  /** Conservative pair cost at the source pyramid level selected for this density. */
  private pageCost(bands:number[],pixels:number,decodedOnly=false) {
    return bands.reduce((sum,band)=>{
      const p=this.bandPlans[band];if(!p)return sum+2*1024*1024;
      let u=p.k/pixels;
      if(this.crops){const r=this.crops.request(p.area,p.rect,u);u=r.source_um_per_px*Math.max(1,2**Math.floor(Math.log2(Math.max(1,u/r.source_um_per_px))));}
      return sum+Math.max(1,Math.ceil((p.rect[2]-p.rect[0])/u))*Math.max(1,Math.ceil((p.rect[3]-p.rect[1])/u))*(decodedOnly?8:10)+512;
    },0);
  }
  private band(band: number, pixels: number, accept = () => true, signal?:AbortSignal, prepare=false, exact=false,capacity=0): Promise<void> {
    if(!exact && pixels>1600)pixels=1600*2**Math.ceil(Math.log2(pixels/1600));
    if (this.satisfies(band,pixels)) {
      if(capacity>pixels && (this.capacityLevels.get(band) ?? 0)<capacity){this.capacityLevels.set(band,capacity);for(const kind of ['band','frame'])for(const listener of this.imageListeners)listener(`grainatlas-${kind}:${band}`);}
      return Promise.resolve();
    }
    const staged=this.zoomImages.get(band);
    if(staged && staged.pixels>=pixels) {
      if(!prepare){this.zoomImages.delete(band);if(staged.limited)this.sourceLimits.add(band);if(capacity>staged.pixels)this.capacityLevels.set(band,capacity);else this.capacityLevels.delete(band);this.publish(band,staged.pictures,staged.pixels);}
      return Promise.resolve();
    }
    const key=`${pixels}:${band}`,pending=this.requests.get(key);
    if(pending)return pending.catch(error=>{
      if(!isCancellation(error) || this.disposed || !accept() || signal?.aborted)throw error;
    }).then(()=>{if(!this.disposed && accept() && !this.satisfies(band,pixels))return this.band(band,pixels,accept,signal,prepare,exact,capacity);});
    this.work.requests++;
    const epoch=this.cancelEpoch;
    const requestSignal=signal?AbortSignal.any([signal,this.controller.signal]):this.controller.signal;
    let sourceLimited=false;
    const getPictures=async()=>{
      requestSignal.throwIfAborted();
      const bandPlan=this.bandPlans[band];
      if(!this.crops || !bandPlan)return this.core.printTask(this.job,pixels===640?'preview':pixels===1600?'sharp':`sharp:${pixels}`,band,undefined,pixels<1600 || !!signal,requestSignal);
      const request=this.crops.request(bandPlan.area,bandPlan.rect,bandPlan.k/pixels);
      sourceLimited=request.needed_um_per_px<=request.source_um_per_px;
      const enhanced=this.enhanced;
      if(enhanced) {
        await this.crops.requireArea?.(bandPlan.area,'Print enhancement needs full-resolution images',requestSignal);
        requestSignal.throwIfAborted();
        return this.core.printTask(this.job,pixels===640?'preview':pixels===1600?'sharp':`sharp:${pixels}`,band,undefined,pixels<1600 || !!signal,requestSignal);
      }
      const image=await this.crops.provider.crop(request,requestSignal);
      requestSignal.throwIfAborted();
      return this.core.printCropPictures(image,bandPlan.rect,this.crops.grains(bandPlan.area).map(g=>({...g,polygon_um:[]})));
    };
    const task=getPictures().then(async bytes=>{
      this.work.bytes+=bytes.length;
      if(this.disposed || epoch!==this.cancelEpoch || !accept())return;
      if(bytes.length<4)throw new Error('Invalid print preview image');
      const n=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(0,true);
      if(n>bytes.length-4)throw new Error('Invalid print preview image');
      const pictures:PrintPicture[]=[];
      const cost=printPictureCost;
      const required=cost(bytes.subarray(4,4+n))+cost(bytes.subarray(4+n));
      if(prepare || signal) {
        // Do not evict the current frame or spend its next-page reserve on guesses.
        if(pictureResidentBytes()+required+this.pageCost(this.foregroundPage,this.foregroundDensity)>PRINT_PICTURE_BUDGET){this.speculationFull=true;return;}
      } else reclaimPrintPictures(required);
      if(pictureResidentBytes()+required>PRINT_PICTURE_BUDGET)throw new PrintPictureCapacity(required);
      try {
        pictures.push(await decodePrintPicture(bytes.subarray(4,4+n)));
        if(this.disposed || epoch!==this.cancelEpoch || !accept()){pictures.forEach(releasePicture);return;}
        pictures.push(await decodePrintPicture(bytes.subarray(4+n)));
        this.work.decoded+=2;
        if(this.disposed || epoch!==this.cancelEpoch || !accept() || (this.levels.get(band) ?? 0)>pixels) {pictures.forEach(releasePicture);return;}
        if(prepare) {
          this.zoomImages.get(band)?.pictures.forEach(releasePicture);
          this.zoomImages.set(band,{pictures,pixels,limited:sourceLimited,age:pictureAge()});
        } else {if(capacity>pixels)this.capacityLevels.set(band,capacity);else this.capacityLevels.delete(band);if(sourceLimited)this.sourceLimits.add(band);this.publish(band,pictures,pixels);}
      } catch(error) {pictures.forEach(releasePicture);throw error instanceof PrintPictureCapacity?new PrintPictureCapacity(required):error;}
    }).finally(()=>this.requests.delete(key));
    this.requests.set(key,task);return task;
  }
  /** Main-page callers request their current device size, never a rough pass. */
  async ready(svg: string, pixels = 1600, accept = () => true, signal?:AbortSignal) {
    if(this.disposed || !accept())return;
    if(pixels>1600)pixels=1600*2**Math.ceil(Math.log2(pixels/1600));
    const page=this.pageIndices.get(svg),cached=page===undefined?undefined:this.sheets.get(page);
    if(cached)svg=cached.svg;
    else if(svg.includes('data-print-deferred-sheet=')) {
      if(page===undefined)throw new Error('The deferred sheet is missing from this print job.');
      await this.loadPage(svg,page,pixels,accept,signal);return;
    }
    const bands=bandsIn(svg),foreground=!signal && pixels>=1600;
    if(bands.every(b=>this.satisfies(b,pixels)))return;
    const releasePriority=foreground?this.core.prioritizePrint?.():undefined;
    if(foreground){this.speculationFull=false;this.foregroundPage=bands;this.foregroundDensity=pixels;}
    for(const band of bands)this.protectedBands.set(band,(this.protectedBands.get(band) ?? 0)+1);
    try {
      let density=pixels;
      if(foreground) {
        // A staged pair meeting this request is already paid for. Preserve it
        // for immediate publication instead of evicting and decoding it again.
        for(const band of bands){const staged=this.zoomImages.get(band);if(staged && staged.pixels<pixels){this.zoomImages.delete(band);staged.pictures.forEach(releasePicture);}}
        const needed=bands.filter(b=>!this.satisfies(b,pixels) && (this.zoomImages.get(b)?.pixels ?? 0)<pixels);
        reclaimPrintPictures(this.pageCost(needed,density,true));
        // Old mounted frames stay alive during the atomic handoff. Budget the
        // entire replacement, rather than allowing its last band to fail.
        const available=Math.max(1024,PRINT_PICTURE_BUDGET-pictureResidentBytes());
        let lo=1,hi=density;
        while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(this.pageCost(needed,mid,true)<=available)lo=mid;else hi=mid-1;}
        density=lo;
      }
      for(const band of bands) {
        if(this.disposed || !accept())return;
        let target=density;
        for(;;) {
          try {await this.band(band,target,accept,signal,false,target!==pixels,target<pixels?pixels:0);break;}
          catch(error) {
            if(!(error instanceof PrintPictureCapacity) || !foreground || target<=1)throw error;
            reclaimPrintPictures(error.cost);
            target=Math.max(1,Math.min(target-1,Math.floor(target*Math.sqrt(Math.max(1,PRINT_PICTURE_BUDGET-pictureResidentBytes()-512)/error.cost))));
          }
        }
        if(target<pixels)this.capacityLevels.set(band,pixels);else if((this.levels.get(band) ?? 0)>=pixels)this.capacityLevels.delete(band);
      }
    } finally {releasePriority?.();for(const band of bands){const n=this.protectedBands.get(band)!-1;if(n)this.protectedBands.set(band,n);else this.protectedBands.delete(band);}}
  }
  async complete(svg: string, pixels=1600): Promise<string> {
    const page=this.pageIndices.get(svg);
    if(page!==undefined && pixels>=1600)this.visiblePage=page;
    if(page===undefined){await this.ready(svg,pixels);return svg;}
    const release=pixels>=1600?this.core.prioritizePrint?.():undefined;
    const epoch=this.cancelEpoch;let value:ScreenSheet;
    try {value=await this.loadPage(svg,page,pixels,()=>true,pixels<1600?new AbortController().signal:undefined);}finally{release?.();}
    if(this.disposed || epoch!==this.cancelEpoch)throw new DOMException('Print preview cancelled or superseded','AbortError');
    return value.svg;
  }
  /** Idle work shares foreground requests but stops at the next async boundary. */
  async warm(svg:string,pixels:number,signal:AbortSignal) {
    signal.throwIfAborted();
    const page=this.pageIndices.get(svg);
    if(page===undefined)await this.ready(svg,pixels,()=>!signal.aborted,signal);
    else await this.loadPage(svg,page,pixels,()=>!signal.aborted,signal);
    signal.throwIfAborted();
  }
  zoomReady(svg:string,pixels=3200) {
    const page=this.pageIndices.get(svg),frame=page===undefined?svg:this.sheets.get(page)?.svg;
    return !!frame && bandsIn(frame).every(b=>this.satisfies(b,pixels) || (this.zoomImages.get(b)?.pixels??0)>=pixels);
  }
  nextZoomDensity() {return 1600*2**(1+Math.ceil(Math.log2(Math.max(1600,this.foregroundDensity)/1600)));}
  /** Decode the next zoom level without touching the current page's hrefs. */
  async warmZoom(svg:string,pixels:number,signal:AbortSignal) {
    const page=this.pageIndices.get(svg),frame=page===undefined?svg:this.sheets.get(page)?.svg;
    if(!frame)return;
    const bands=new Set(bandsIn(frame));
    for(const [band,entry] of this.zoomImages)if(!bands.has(band)){entry.pictures.forEach(releasePicture);this.zoomImages.delete(band);}
    for(const band of bands){signal.throwIfAborted();await this.band(band,pixels,()=>!signal.aborted,signal,true);}
  }
  // Reserve a full page at the current requested density before speculating.
  get canPrefetch(){return !this.speculationFull && pictureResidentBytes()+this.pageCost(this.foregroundPage,this.foregroundDensity)<PRINT_PICTURE_BUDGET;}
  private loadPage(svg: string, page: number, pixels=1600, accept=()=>true, signal?:AbortSignal): Promise<ScreenSheet> {
    const epoch=this.cancelEpoch;
    const check=()=>{if(this.disposed || epoch!==this.cancelEpoch || !accept())throw new DOMException('Print preview cancelled or superseded','AbortError');};
    const revision=this.itemRevision;
    const current=(value:ScreenSheet):ScreenSheet|Promise<ScreenSheet>=>{
      check();
      return this.sheets.get(page) ?? (revision===this.itemRevision?value:this.loadPage(svg,page,pixels,accept,signal));
    };
    const cached=this.sheets.get(page);
    if(cached){this.sheets.delete(page);this.sheets.set(page,cached);return this.ready(cached.svg,pixels,accept,signal).then(()=>current(cached));}
    const pending=this.pageRequests.get(page);
    if(pending)return pending.catch(error=>{
      check();
      if(isCancellation(error))return this.loadPage(svg,page,pixels,accept,signal);
      throw error;
    }).then(value=>this.ready(value.svg,pixels,accept,signal).then(()=>current(value)));
    const task=(async()=>{
      check();
      const requestSignal=signal?AbortSignal.any([signal,this.controller.signal]):this.controller.signal;
      // Fetch/crop/decode pictures while the browser installs fonts. The page
      // is only published when both are ready, without serial browser waits.
      const fonts=loadFonts(this.core);
      for(let attempt=0;attempt<4;attempt++) {
        const revision=this.itemRevision;
        const frame=(async()=>{
          const bytes=await this.core.printTask(this.job,'screen',page,undefined,pixels<1600 || !!signal,requestSignal);check();
          const value:ScreenSheet=JSON.parse(new TextDecoder().decode(bytes));
          if(value.svg.includes('data-print-deferred-sheet='))throw new Error(`Print sheet ${page+1} has no labelled frame. The previous sheet is still shown.`);
          await this.ready(value.svg,pixels,()=>!this.disposed && epoch===this.cancelEpoch && accept(),signal);check();
          return {bytes,value};
        })();
        const [{bytes,value}]=await Promise.all([frame,fonts]);check();
        // Item-only edits keep the job id. A reply started before that edit
        // belongs to its old item layer, even if its pictures are still sharp.
        if(revision!==this.itemRevision)continue;
        this.cacheSheet(page,value,bytes.length*2);
        this.recordNotice(page,value);
        return value;
      }
      throw new Error('The print page kept changing while it was being prepared. The previous sheet is still shown; try the preview again.');
    })().finally(()=>this.pageRequests.delete(page));
    this.pageRequests.set(page,task);return task.then(current);
  }
  retain(key: string) {const p=this.images.get(key);if(p)p.refs++;return p;}
  dimensions(key: string) {const p=this.images.get(key);return p ? [p.width,p.height] as const : null;}
  /** Deferred thumbnails resolve their own frame, at thumbnail density only. */
  async pictures(svg: string) { await this.ready(svg,640); }
  stop(stopped = false) { this.token++; this.cancelEpoch++; this.stage = ''; this.stopped = stopped; this.notify(); }
  release() { screens.delete(this);this.unregisterCache();for(const entry of this.zoomImages.values())entry.pictures.forEach(releasePicture);this.zoomImages.clear();this.displayed=undefined;this.disposed = true; this.controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError')); this.stop(); for (const entry of this.images.values()) releasePicture(entry); this.images.clear(); this.sheets.clear(); this.sheetCosts.clear(); this.noticePages.clear(); this.noticeReports.clear(); this.noticeSpots.clear(); this.noticeCosts.clear(); this.noticeBytes=0; this.stripNotices.clear(); this.bytes = 0; this.listeners.clear(); this.imageListeners.clear(); }
  async show(svg: string, page: number, total: number, update: (value: ScreenSheet) => void) {
    const token = ++this.token;
    this.visiblePage=page;
    const current = () => !this.disposed && token === this.token;
    const hadStatus=!!this.stage || this.stopped || !!this.error;
    this.stopped = false; this.error = '';
    const cached = this.sheets.get(page);
    if (cached && this.resolved(cached.svg)!==undefined) { this.stage=''; update(cached); if(hadStatus)this.notify(); return; }
    const release=this.core.prioritizePrint?.();
    const timer = setTimeout(()=>{if(current()){this.stage=this.crops && !this.sharpReady(page) ? 'Waiting for mount images…' : `Preparing sheet ${page+1} of ${total}`;this.notify();}},150);
    try {
      const value=await this.loadPage(svg,page);
      if(current())update(value);
    } catch(error) { if(current() && !isCancellation(error)) this.error=error instanceof Error ? error.message : String(error); }
    finally { release?.();clearTimeout(timer); if(current()){this.stage='';this.notify();} }
  }
}
