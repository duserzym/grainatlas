import {isCancellation} from './cancellation';
import type { Core } from './core/core';
import type { PrintScreenSource } from './print-crops';
import type { ItemSpotPage, SheetResult } from './core/types';
import { decodePrintPicture, releasePicture, pictureResidentBytes, PRINT_PICTURE_BUDGET, type PrintPicture } from './print-picture';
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
const historyImages=new Map<string,{pictures:PrintPicture[];level:number;bytes:number}>();
export const HISTORY_PICTURE_BUDGET=32*1024*1024;
export const SCREEN_PAGE_BUDGET=8*1024*1024;
let historyBytes=0;
function dropHistory(key:string) {const old=historyImages.get(key);if(old){historyImages.delete(key);historyBytes-=old.bytes;old.pictures.forEach(releasePicture);}}
function trimHistory(reserve=0) {
  while(historyImages.size && (historyBytes>HISTORY_PICTURE_BUDGET || pictureResidentBytes()+reserve>PRINT_PICTURE_BUDGET))dropHistory(historyImages.keys().next().value!);
}
export function clearPrintPictureHistory() {for(const key of historyImages.keys())dropHistory(key);}
/** Screen geometry and pixels never replace the job's export result. */
export class PrintScreen {
  private images = new Map<string, PrintPicture>();
  private levels = new Map<number, number>();
  private zoomImages=new Map<number,{pictures:PrintPicture[];pixels:number;limited:boolean}>();
  private sourceLimits = new Set<number>();
  atSourceResolution(page:number) {const svg=this.sheets.get(page)?.svg;return !!svg && bandsIn(svg).some(b=>this.sourceLimits.has(b));}
  sourceResolution(key:string) {return this.sourceLimits.has(Number(key.split(':')[1]));}
  private identities: string[] = [];
  private pageIndices=new Map<string,number>();
  private pageRequests=new Map<number,Promise<ScreenSheet>>();
  readonly work = {requests:0,bytes:0,decoded:0,swaps:0};
  private listeners = new Set<() => void>();
  private imageListeners = new Set<(key: string) => void>();
  private requests = new Map<string, Promise<void>>();
  private sheets = new Map<number, ScreenSheet>();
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
    if(report)this.noticeReports.set(page,report);
    if(value.spot_page)this.noticeSpots.set(page,value.spot_page);
    this.notify();
  }
  async nextNotice(total:number) {
    const page=Array.from({length:total},(_,i)=>i).find(i=>!this.noticePages.has(i));
    if(this.disposed)return;
    if(page!==undefined) {
      const bytes=await this.core.printTask(this.job,'notices',page);
      if(!this.disposed)this.recordNotice(page,JSON.parse(new TextDecoder().decode(bytes)));
    } else if(this.stripped) {
      const band=this.bandPlans.findIndex((_,i)=>!this.stripNotices.has(i));
      if(band<0)return;
      await this.crops?.requireArea?.(this.bandPlans[band].area,'Checking print background needs full-resolution images',this.controller.signal);
      if(this.disposed)return;
      const bytes=await this.core.printTask(this.job,'strip_notice',band);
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
    this.sheets.delete(index);this.sheetCosts.delete(index);
    while([...this.sheetCosts.values()].reduce((a,b)=>a+b,0)+cost>SCREEN_PAGE_BUDGET) {
      const oldest=this.sheets.keys().next().value;
      if(oldest===undefined)break;
      this.sheets.delete(oldest);this.sheetCosts.delete(oldest);
    }
    this.sheets.set(index,value);this.sheetCosts.set(index,cost);
  }
  page(page: number) { return this.sheets.get(page); }
  /** A labelled, already decoded frame can mount synchronously on a mode change. */
  resolved(svg:string,pixels=1600):string|undefined {
    const index=this.pageIndices.get(svg);
    const labelled=index===undefined?undefined:this.sheets.get(index);
    if(index!==undefined && !labelled)return;
    const frame=labelled?.svg ?? svg;
    return !this.disposed && !frame.includes('data-print-deferred-sheet=') && bandsIn(frame).every(band=>(this.levels.get(band) ?? 0)>=pixels) ? frame : undefined;
  }
  sharpReady(page:number) {const sheet=this.sheets.get(page);return !!sheet && bandsIn(sheet.svg).every(band=>(this.levels.get(band) ?? 0)>=1600);}
  /** An ephemeral view for editors; the original plan/registration/stats stay intact. */
  private displayed?: {result:SheetResult; page:number; sheet?:ScreenSheet; spot?:ItemSpotPage; value:SheetResult};
  display(result: SheetResult, page?:number): SheetResult {
    if (page !== undefined) {
      const sheet=this.sheets.get(page),spot=this.noticeSpots.get(page),old=this.displayed;
      if(old?.result===result && old.page===page && old.sheet===sheet && old.spot===spot)return old.value;
      const pages=result.pages.slice(),items=result.items?.slice();
      if(sheet){pages[page]=sheet.svg;if(items && sheet.items)items[page]=sheet.items;}
      const spotPage=sheet?.spot_page ?? spot;
      const plan=spotPage && result.plan.item_context ? {...result.plan,item_context:{...result.plan.item_context,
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
  updateItems(result: SheetResult) {
    for(const [index,cached] of [...this.sheets]) {
      const page=result.items?.find(p=>p.sheet===index+1);
      if(!page || !cached.items)continue;
      if(page.svg===cached.items.svg)continue;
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
    this.levels.set(band,pixels);this.work.swaps++;
    const identity=this.identities[band];
    if(identity) {
      dropHistory(identity);
      const bytes=pictures.reduce((n,p)=>n+p.bytes+p.pixels,0);
      pictures.forEach(p=>p.refs++);historyImages.set(identity,{pictures,level:pixels,bytes});historyBytes+=bytes;trimHistory();
    }
    for(const kind of ['band','frame']) for(const listener of this.imageListeners) listener(`grainatlas-${kind}:${band}`);
  }
  private roomForPictures(reserve:number,requestedBand:number) {
    trimHistory(reserve);
    // Pictures held by a mounted page or its mode handoff have extra refs and
    // cannot be evicted. Unmounted old pages can be decoded again on demand.
    for(const key of this.images.keys()) {
      if(pictureResidentBytes()+reserve<=PRINT_PICTURE_BUDGET)break;
      const band=Number(key.split(':')[1]);if(band===requestedBand)continue;
      const keys=[`grainatlas-band:${band}`,`grainatlas-frame:${band}`];
      if(keys.some(k=>(this.images.get(k)?.refs ?? 0)>1))continue;
      for(const k of keys) {const picture=this.images.get(k);if(picture){this.images.delete(k);this.bytes-=picture.bytes;releasePicture(picture);}}
      this.levels.delete(band);
    }
  }
  private band(band: number, pixels: number, accept = () => true, signal?:AbortSignal, prepare=false): Promise<void> {
    if(pixels>1600)pixels=1600*2**Math.ceil(Math.log2(pixels/1600));
    if ((this.levels.get(band) ?? 0) >= pixels) return Promise.resolve();
    const staged=this.zoomImages.get(band);
    if(staged && staged.pixels>=pixels) {
      if(!prepare){this.zoomImages.delete(band);if(staged.limited)this.sourceLimits.add(band);this.publish(band,staged.pictures,staged.pixels);}
      return Promise.resolve();
    }
    const key=`${pixels}:${band}`,pending=this.requests.get(key);
    if(pending)return pending.catch(error=>{
      if(!isCancellation(error) || this.disposed || !accept() || signal?.aborted)throw error;
    }).then(()=>{if(!this.disposed && accept() && (this.levels.get(band) ?? 0)<pixels)return this.band(band,pixels,accept,signal,prepare);});
    this.work.requests++;
    const epoch=this.cancelEpoch;
    const requestSignal=signal?AbortSignal.any([signal,this.controller.signal]):this.controller.signal;
    let sourceLimited=false;
    const getPictures=async()=>{
      requestSignal.throwIfAborted();
      const bandPlan=this.bandPlans[band];
      if(!this.crops || !bandPlan)return this.core.printTask(this.job,pixels===640?'preview':pixels===1600?'sharp':`sharp:${pixels}`,band,undefined,pixels<1600 || !!signal);
      const request=this.crops.request(bandPlan.area,bandPlan.rect,bandPlan.k/pixels);
      sourceLimited=request.needed_um_per_px<=request.source_um_per_px;
      const enhanced=this.enhanced;
      if(enhanced) {
        await this.crops.requireArea?.(bandPlan.area,'Print enhancement needs full-resolution images',requestSignal);
        requestSignal.throwIfAborted();
        return this.core.printTask(this.job,pixels===640?'preview':pixels===1600?'sharp':`sharp:${pixels}`,band,undefined,pixels<1600 || !!signal);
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
      const cost=(data:Uint8Array)=>data.length>=24 ? data.length+new DataView(data.buffer,data.byteOffset,data.byteLength).getUint32(16)*new DataView(data.buffer,data.byteOffset,data.byteLength).getUint32(20)*4 : 0;
      this.roomForPictures(cost(bytes.subarray(4,4+n))+cost(bytes.subarray(4+n)),band);
      try {
        pictures.push(await decodePrintPicture(bytes.subarray(4,4+n)));
        if(this.disposed || epoch!==this.cancelEpoch || !accept()){pictures.forEach(releasePicture);return;}
        pictures.push(await decodePrintPicture(bytes.subarray(4+n)));
        this.work.decoded+=2;
        if(this.disposed || epoch!==this.cancelEpoch || !accept() || (this.levels.get(band) ?? 0)>pixels) {pictures.forEach(releasePicture);return;}
        if(prepare) {
          this.zoomImages.get(band)?.pictures.forEach(releasePicture);
          this.zoomImages.set(band,{pictures,pixels,limited:sourceLimited});
        } else {if(sourceLimited)this.sourceLimits.add(band);this.publish(band,pictures,pixels);}
      } catch(error) {pictures.forEach(releasePicture);throw error;}
    }).finally(()=>this.requests.delete(key));
    this.requests.set(key,task);return task;
  }
  /** Main-page callers request their current device size, never a rough pass. */
  async ready(svg: string, pixels = 1600, accept = () => true, signal?:AbortSignal) {
    if(this.disposed || !accept())return;
    const page=this.pageIndices.get(svg),cached=page===undefined?undefined:this.sheets.get(page);
    if(cached)svg=cached.svg;
    else if(svg.includes('data-print-deferred-sheet=')) {
      if(page===undefined)throw new Error('The deferred sheet is missing from this print job.');
      await this.loadPage(svg,page,pixels,accept,signal);return;
    }
    for(const band of bandsIn(svg)) {if(this.disposed || !accept()) return;await this.band(band,pixels,accept,signal);}
  }
  async complete(svg: string, pixels=1600): Promise<string> {
    const page=this.pageIndices.get(svg);
    if(page===undefined){await this.ready(svg,pixels);return svg;}
    const epoch=this.cancelEpoch,value=await this.loadPage(svg,page,pixels);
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
    return !!frame && bandsIn(frame).every(b=>(this.levels.get(b)??0)>=pixels || (this.zoomImages.get(b)?.pixels??0)>=pixels);
  }
  /** Decode the next zoom level without touching the current page's hrefs. */
  async warmZoom(svg:string,pixels:number,signal:AbortSignal) {
    const page=this.pageIndices.get(svg),frame=page===undefined?svg:this.sheets.get(page)?.svg;
    if(!frame)return;
    const bands=new Set(bandsIn(frame));
    for(const [band,entry] of this.zoomImages)if(!bands.has(band)){entry.pictures.forEach(releasePicture);this.zoomImages.delete(band);}
    for(const band of bands){signal.throwIfAborted();await this.band(band,pixels,()=>!signal.aborted,signal,true);}
  }
  // Leave a third of the existing cap free for the user's next foreground page.
  get canPrefetch(){return pictureResidentBytes()<PRINT_PICTURE_BUDGET*2/3;}
  private loadPage(svg: string, page: number, pixels=1600, accept=()=>true, signal?:AbortSignal): Promise<ScreenSheet> {
    const epoch=this.cancelEpoch;
    const check=()=>{if(this.disposed || epoch!==this.cancelEpoch || !accept())throw new DOMException('Print preview cancelled or superseded','AbortError');};
    const cached=this.sheets.get(page);
    if(cached){this.sheets.delete(page);this.sheets.set(page,cached);return this.ready(cached.svg,pixels,accept,signal).then(()=>{check();return cached;});}
    const pending=this.pageRequests.get(page);
    if(pending)return pending.catch(error=>{
      check();
      if(isCancellation(error))return this.loadPage(svg,page,pixels,accept,signal);
      throw error;
    }).then(value=>this.ready(value.svg,pixels,accept,signal).then(()=>{check();return value;}));
    const task=(async()=>{
      check();await loadFonts(this.core);check();
      const bytes=await this.core.printTask(this.job,'screen',page,undefined,pixels<1600 || !!signal);
      check();
      const value:ScreenSheet=JSON.parse(new TextDecoder().decode(bytes));
      // Lazy frames are present in the labelled reply, not the placeholder.
      if(value.svg.includes('data-print-deferred-sheet='))throw new Error(`Print sheet ${page+1} has no labelled frame. The previous sheet is still shown.`);
      await this.ready(value.svg,pixels,()=>!this.disposed && epoch===this.cancelEpoch && accept(),signal);check();
      if(!this.disposed) {
        this.cacheSheet(page,value,bytes.length*2);
        this.recordNotice(page,value);
      }
      return value;
    })().finally(()=>this.pageRequests.delete(page));
    this.pageRequests.set(page,task);return task;
  }
  retain(key: string) {const p=this.images.get(key);if(p)p.refs++;return p;}
  dimensions(key: string) {const p=this.images.get(key);return p ? [p.width,p.height] as const : null;}
  /** Deferred thumbnails resolve their own frame, at thumbnail density only. */
  async pictures(svg: string) { await this.ready(svg,640); }
  stop(stopped = false) { this.token++; this.cancelEpoch++; this.stage = ''; this.stopped = stopped; this.notify(); }
  release() { for(const entry of this.zoomImages.values())entry.pictures.forEach(releasePicture);this.zoomImages.clear();this.displayed=undefined;this.disposed = true; this.controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError')); this.stop(); for (const entry of this.images.values()) releasePicture(entry); this.images.clear(); this.sheets.clear(); this.sheetCosts.clear(); this.noticePages.clear(); this.noticeReports.clear(); this.noticeSpots.clear(); this.noticeCosts.clear(); this.noticeBytes=0; this.stripNotices.clear(); this.bytes = 0; this.listeners.clear(); this.imageListeners.clear(); }
  async show(svg: string, page: number, total: number, update: (value: ScreenSheet) => void) {
    const token = ++this.token;
    const current = () => !this.disposed && token === this.token;
    const hadStatus=!!this.stage || this.stopped || !!this.error;
    this.stopped = false; this.error = '';
    const cached = this.sheets.get(page);
    if (cached && this.resolved(cached.svg)!==undefined) { this.stage=''; update(cached); if(hadStatus)this.notify(); return; }
    const timer = setTimeout(()=>{if(current()){this.stage=this.crops && !this.sharpReady(page) ? 'Waiting for mount images…' : `Preparing sheet ${page+1} of ${total}`;this.notify();}},150);
    try {
      const value=await this.loadPage(svg,page);
      if(current())update(value);
    } catch(error) { if(current() && !isCancellation(error)) this.error=error instanceof Error ? error.message : String(error); }
    finally { clearTimeout(timer); if(current()){this.stage='';this.notify();} }
  }
}
