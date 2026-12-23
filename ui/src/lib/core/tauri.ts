import {PrintJobs,restoredPrintItems} from './print-jobs';
import {CoreWorkQueue} from './work-queue';
import {PrintInputTransport,PrintResults} from './print-transport';
import {GrainTransport,ImmutableGrainJson} from './transport';
import { PrintFrameMerge } from '../print-cache';
import { nativeItems, nativeFonts } from '../page-items/adapter';
import { flushWrites } from '../deferred-writes';
import { canWrite } from '../presentation';
// Core implementation over Tauri commands: the native core (all cores via
// rayon) with packages read from disk by path. Mirrors the wasm worker API.

import { invoke as tauriInvoke, type InvokeArgs } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { Core, PackageFile, RawImage } from './core';
import type { AreaParams, EditOp, AreaRegistration, BundleOptions, Fiducial, Grain, LaserAdapterInfo, LaserFit, Published, LayoutParams, LayoutResult, LooseSpec, MosaicJson, OpenResult, Ownership, PackageInfo, Progress, Project, SegmentParams, OutlinePad, WholeParams, WholeResult, SheetParams, SheetResult, SheetPlan, StripEdit, PrintEdits, SheetRect, Spot, Label, StitchSummary, ToneParams } from './types';

function img(buf: ArrayBuffer | Uint8Array | number[]): RawImage | null {
  const b = buf instanceof Uint8Array ? buf : buf instanceof ArrayBuffer ? new Uint8Array(buf) : Uint8Array.from(buf);
  if (b.length < 8) return null;
  const dv = new DataView(b.buffer, b.byteOffset, 8);
  return { w: dv.getUint32(0, true), h: dv.getUint32(4, true), data: b.subarray(8) };
}

function bytes(buf: ArrayBuffer | Uint8Array | number[]): Uint8Array {
  return buf instanceof Uint8Array ? buf : buf instanceof ArrayBuffer ? new Uint8Array(buf) : Uint8Array.from(buf);
}

/** Binary crops never expand a multi-megabyte typed array into JSON numbers. */
function cropPayload(meta:unknown,pixels:Uint8Array):Uint8Array {
  const json=new TextEncoder().encode(JSON.stringify(meta));
  const payload=new Uint8Array(4+json.length+pixels.length);
  new DataView(payload.buffer).setUint32(0,json.length,true);
  payload.set(json,4);payload.set(pixels,4+json.length);return payload;
}

/** Commands that do not touch a session take no tab. */
const STATELESS = new Set(['default_params', 'tone_lut', 'renumber', 'register', 'pdf', 'laser_fit', 'laser_adapters', 'reset_window']);

// Installed with the first core, before the shell enables its quit guard.
// Flush synchronously on the quit event, including the path with no dialog.
let quitFlush: Promise<() => void> | undefined;
/** The tab whose package folder a save dialog starts in (the active one). */
let saveTab = 0;
export function setSaveTab(tab: number) {
  saveTab = tab;
}

export class TauriCore implements Core {
  readonly kind = 'tauri' as const;
  private grainJson=new ImmutableGrainJson();
  private onProgress: ((p: Progress) => void) | null = null;
  private unlisten: Promise<() => void>;

  constructor(readonly tab: number) {
    quitFlush ??= listen('grainatlas://quit-requested', flushWrites);
    // Progress of every tab arrives on one event; each core takes its own.
    this.unlisten = listen<Progress & { tab: number }>('grainatlas://progress', (e) => {
      if (e.payload.tab === this.tab) this.onProgress?.(e.payload);
    });
  }

  async memoryReport(): Promise<import('./types').MemoryReport> {
    return JSON.parse(await this.call<string>('memory_report'));
  }

  async dispose(): Promise<void> {
    this.printClosed = true;
    this.printResults.clear();this.printInputs.clear();this.printGrains.clear();this.printJobs.clear();this.printFrames.clear();
    this.printParser?.terminate();
    for (const reply of this.printReplies.values()) reply.reject(new Error('Project closed'));
    this.printReplies.clear();
    (await this.unlisten)();
    await tauriInvoke('close_tab', { tab: this.tab });
  }

  private workQueue=new CoreWorkQueue();
  prioritizePrint() {return this.workQueue.reserveForeground();}
  requirePrintArea(area:string) {return this.workQueue.allowDependency(`area:${area}`);}
  private call<T = unknown>(cmd: string, args: InvokeArgs = {}, idle = (cmd === 'load_bundle_area' || cmd === 'ownership' || cmd === 'print_band_image'),signal?:AbortSignal): Promise<T> {
    return this.workQueue.run(()=>tauriInvoke<T>(cmd, STATELESS.has(cmd) ? args : { ...(args as Record<string, unknown>), tab: this.tab }),idle,cmd==='load_bundle_area'?`area:${(args as {areaId:string}).areaId}`:undefined,signal);
  }

  async openFiles(_name: string, _files: PackageFile[]): Promise<OpenResult> {
    throw new Error('In the desktop app, choose or drop the folder or files (they are read from disk).');
  }
  async openPaths(paths: string[]): Promise<OpenResult> {
    return JSON.parse(await this.call<string>('open_paths', { paths }));
  }
  async openLoose(spec: LooseSpec): Promise<PackageInfo> {
    return JSON.parse(await this.call<string>('open_loose', { spec: JSON.stringify(spec) }));
  }
  async openProject(path: string): Promise<{ info: PackageInfo; project: Project; modified_ms: number }> {
    return JSON.parse(await this.call<string>('open_project', { path }));
  }
  async blank(name: string): Promise<void> {
    await this.call('blank', { name });
  }
  async loadProject(json: string) {
    await this.call('load_project', { json });
  }
  async loadBundleArea(areaId: string, w: number, h: number, pixels: Uint8Array): Promise<MosaicJson> {
    return this.workQueue.run(async()=>JSON.parse(await tauriInvoke<string>('load_bundle_area', pixels, { headers: { 'x-tab': String(this.tab), 'x-area': encodeURIComponent(areaId), 'x-width': String(w), 'x-height': String(h) } })),true);
  }
  async setPackageDigest(sha256: string, files: number): Promise<void> {
    await this.call('set_package_digest', { sha256, files });
  }
  async bakeBundleArea(areaId: string, displayTone: ToneParams): Promise<MosaicJson> {
    return JSON.parse(await this.call<string>('bake_bundle_area', { areaId, displayTone: JSON.stringify(displayTone) }));
  }
  async projectJson(): Promise<string> {
    return this.call<string>('project_json');
  }
  async navigation(): Promise<RawImage | null> {
    return img(await this.call<ArrayBuffer>('navigation'));
  }
  async tileThumb(area: number, tile: number, max: number): Promise<RawImage> {
    return img(await this.call<ArrayBuffer>('tile_thumb', { area, tile, max }))!;
  }
  async stitch(areaId: string, params: AreaParams, onProgress?: (p: Progress) => void): Promise<StitchSummary> {
    this.onProgress = onProgress ?? null;
    try {
      return JSON.parse(await this.call<string>('stitch', { areaId, params: JSON.stringify(params) }));
    } catch (e) {
      throw new Error(String(e) === 'cancelled' ? 'cancelled' : String(e));
    } finally {
      this.onProgress = null;
    }
  }
  async recompute(areaId: string, params: AreaParams, onProgress?: (p: Progress) => void): Promise<StitchSummary> {
    this.onProgress = onProgress ?? null;
    try {
      return JSON.parse(await this.call<string>('recompute', { areaId, params: JSON.stringify(params) }));
    } finally {
      this.onProgress = null;
    }
  }
  async renderSaved(areaId: string, params: AreaParams, onProgress?: (p: Progress) => void): Promise<StitchSummary> {
    this.onProgress = onProgress ?? null;
    try {
      return JSON.parse(await this.call<string>('render_saved', { areaId, params: JSON.stringify(params) }));
    } finally {
      this.onProgress = null;
    }
  }
  async preview(areaId: string, params: AreaParams, level: number): Promise<RawImage> {
    return img(await this.call<ArrayBuffer>('preview', { areaId, params: JSON.stringify(params), level }))!;
  }
  async autoParams(areaId: string, params: AreaParams): Promise<AreaParams> {
    return JSON.parse(await this.call<string>('auto_params', { areaId, params: JSON.stringify(params) }));
  }
  async setGrains(areaId: string, grains: Grain[]): Promise<void> {
    await this.call('set_grains', { areaId, grains: this.grainJson.area(grains) });
  }
  async defaultParams(): Promise<AreaParams> {
    return JSON.parse(await this.call<string>('default_params'));
  }
  cancel() {
    this.call('cancel');
  }
  async pyramidTile(areaId: string, level: number, col: number, row: number): Promise<RawImage> {
    return img(await this.call<ArrayBuffer>('pyramid_tile', { areaId, level, col, row }))!;
  }
  async histogram(areaId: string): Promise<Uint32Array> {
    return Uint32Array.from(await this.call<number[]>('histogram', { areaId }));
  }
  async retone(areaId: string, tone: ToneParams): Promise<MosaicJson> {
    return JSON.parse(await this.call<string>('retone', { areaId, tone: JSON.stringify(tone) }));
  }
  async toneLut(tone: ToneParams): Promise<Uint8Array> {
    return bytes(await this.call<ArrayBuffer>('tone_lut', { tone: JSON.stringify(tone) }));
  }
  async areaSignal(areaId: string): Promise<'cl' | 'bse'> {
    return JSON.parse(await this.call<string>('area_signal', { areaId }));
  }
  async segmentWarning(areaId: string, params: SegmentParams, grains: Grain[]): Promise<string | null> {
    return JSON.parse(await this.call<string>('segment_warning', { areaId, params: JSON.stringify(params), grains: JSON.stringify(grains) }));
  }
  async segment(areaId: string, params: SegmentParams, previous: Grain[], outline: OutlinePad): Promise<Grain[]> {
    return JSON.parse(await this.call<string>('segment', { areaId, params: JSON.stringify(params), previous: JSON.stringify(previous), outline: JSON.stringify(outline) }));
  }
  async segmentMissing(areaId: string, params: SegmentParams, existing: Grain[], outline: OutlinePad): Promise<Grain[]> {
    return JSON.parse(await this.call<string>('segment_missing', { areaId, params: JSON.stringify(params), existing: JSON.stringify(existing), outline: JSON.stringify(outline) }));
  }
  async grainAt(areaId: string, x: number, y: number, params: SegmentParams, outline: OutlinePad): Promise<Grain | null> {
    return JSON.parse(await this.call<string>('grain_at', { areaId, x, y, params: JSON.stringify(params), outline: JSON.stringify(outline) }));
  }
  async splitGrain(areaId: string, grain: Grain, path_um: [number, number][]): Promise<Grain[]> {
    return JSON.parse(await this.call<string>('split_grain', { areaId, grain: JSON.stringify(grain), pathUm: path_um }));
  }
  async mergeGrains(areaId: string, grains: Grain[]): Promise<Grain> {
    return JSON.parse(await this.call<string>('merge_grains', { areaId, grains: JSON.stringify(grains) }));
  }
  async refineGrain(areaId: string, grain: Grain): Promise<Grain> {
    return JSON.parse(await this.call<string>('refine_grain', { areaId, grain: JSON.stringify(grain) }));
  }
  async snapOutline(areaId: string, path: [number, number][], widthUm: number, contrast: number): Promise<[number, number][]> {
    return JSON.parse(await this.call<string>('snap_outline', { areaId, path: JSON.stringify(path), widthUm, contrast }));
  }
  async outlineGrain(areaId: string, polygon: [number, number][], base: Grain | null, op: EditOp, outline: OutlinePad): Promise<Grain | null> {
    return JSON.parse(await this.call<string>('outline_grain', { areaId, polygon: JSON.stringify(polygon), base: base ? JSON.stringify(base) : '', op, outline: JSON.stringify(outline) }));
  }
  async brushGrain(areaId: string, stroke: [number, number][], sizeUm: number, base: Grain | null, op: EditOp): Promise<Grain | null> {
    return JSON.parse(await this.call<string>('brush_grain', { areaId, stroke: JSON.stringify(stroke), sizeUm, base: base ? JSON.stringify(base) : '', op }));
  }
  async renumber(grains: Grain[], tolerance: number, from?: { grainId: string; number: number }): Promise<Grain[]> {
    return JSON.parse(await this.call<string>('renumber', { grains: JSON.stringify(grains), tolerance, from: from ? JSON.stringify(from) : '' }));
  }
  async checkProject(project: Project, labels: string[] | null): Promise<import('./types').Finding[]> {
    return JSON.parse(await this.call<string>('check_project', { project: JSON.stringify(project), labels: JSON.stringify(labels) }));
  }
  async exportSpots(spots: Spot[], grains: Record<string, Grain[]>, format: 'csv' | 'geojson'): Promise<string> {
    return this.call<string>('export_spots', { spots: JSON.stringify(spots), grains: this.grainJson.map(grains), format });
  }
  async setLink(mountId: string | null, samples: Record<string, string>): Promise<void> {
    await this.call('set_link', { mountId: mountId ?? '', samples: JSON.stringify(samples) });
  }
  async planMosaicExport(project: Project, options: import('./core').MosaicExportOptions): Promise<import('./core').MosaicExportPlan> {
    return JSON.parse(await this.call<string>('mosaic_export_plan', { project: JSON.stringify(project), options: JSON.stringify(options) }));
  }
  cancelMosaicExport(): void { void this.call('cancel_mosaic_export'); }
  async saveMosaicExport(project: Project, options: import('./core').MosaicExportOptions, onProgress?: (p: Progress) => void): Promise<string | null> {
    this.onProgress = onProgress ?? null;
    try { return await this.call<string | null>('save_mosaic_export', { project: JSON.stringify(project), options: JSON.stringify(options) }); }
    finally { this.onProgress = null; }
  }
  async saveGrainExport(project: Project, options: import('./core').GrainExportOptions, onProgress?: (p: Progress) => void): Promise<string | null> {
    if (!canWrite()) return null;
    this.onProgress = onProgress ?? null;
    try { return await this.call<string | null>('save_grain_export', { project: JSON.stringify(project), options: JSON.stringify(options) }); }
    finally { this.onProgress = null; }
  }
  async exportGrains(areaId: string, grains: Grain[]): Promise<string> {
    return this.call<string>('export_grains', { areaId, grains: JSON.stringify(grains) });
  }
  async exportPng(areaId: string, tone: ToneParams): Promise<Uint8Array> {
    return bytes(await this.call<ArrayBuffer>('export_png', { areaId, tone: JSON.stringify(tone) }));
  }
  async layout(params: LayoutParams, grains: Record<string, Grain[]>, spots: Spot[], labels: Label[], tone: Record<string, ToneParams>): Promise<LayoutResult> {
    return this.printJobs.remember(JSON.parse(await this.call<string>('layout', { params: JSON.stringify(params), grains: this.grainJson.map(grains), spots: JSON.stringify(spots), labels: JSON.stringify(labels), tone: JSON.stringify(tone) })) as LayoutResult,()=>this.layout(params,grains,spots,labels,tone));
  }
  async register(pairs: [[number, number], [number, number]][]) {
    return JSON.parse(await this.call<string>('register', { pairs: JSON.stringify(pairs) }));
  }
  async printPages(job: number): Promise<string[]> {
    return this.printJobs.task(job,'full',async(id,action,page,signal)=>{
      if(action==='full')return (await this.printResult<{pages:string[]}>('print_task',{job:id,action,page},signal)).pages;
      await this.call<ArrayBuffer>('print_task',{job:id,action,page},false,signal);return [];
    });
  }
  async printTask(job: number, action: string, page = 0, paper?: import('../paper-brightness').PaperBrightness, idle = false, signal?:AbortSignal): Promise<Uint8Array> {
    return this.printJobs.task(job,action,async(id,op,requestedPage,taskSignal,foreground)=>bytes(await this.call<ArrayBuffer>('print_task', { job:id, action:op, page:requestedPage, ...(paper ? { paper: JSON.stringify(paper) } : {}) },!foreground && op!=='accept' && (idle || op==='notices' || op==='strip_notice'),taskSignal)),page,signal);
  }
  async paperOutput(pages: string[] | null, settings: import('../paper-brightness').PaperBrightness): Promise<string[]> {
    return this.printResult('paper_output', { pages: JSON.stringify(pages), settings: JSON.stringify(settings) });
  }
  async pdf(pages: string[]): Promise<Uint8Array> {
    return bytes(await this.call<ArrayBuffer>('pdf', { pages: JSON.stringify(pages) }));
  }
  async atlasZip(project: Project, options: BundleOptions): Promise<Uint8Array> {
    return bytes(await this.call<ArrayBuffer>('atlas_zip', { project: JSON.stringify(project), options: JSON.stringify(options) }));
  }
  async saveAtlas(project: Project, options: BundleOptions, zip: boolean): Promise<string | null> {
    if (!canWrite()) return null;
    return this.call<string | null>('save_atlas', { project: JSON.stringify(project), options: JSON.stringify(options), zip });
  }
  async laserFit(fiducials: Fiducial[], units: string): Promise<LaserFit> {
    return JSON.parse(await this.call<string>('laser_fit', { fiducials: JSON.stringify(fiducials), units }));
  }
  async laserAdapters(): Promise<LaserAdapterInfo[]> {
    return JSON.parse(await this.call<string>('laser_adapters'));
  }
  async setLaser(areaId: string, reg: AreaRegistration | null): Promise<void> {
    await this.call('set_laser', { areaId, registration: reg ? JSON.stringify(reg) : '' });
  }
  async laserExport(spots: Spot[], areaId: string, adapter?: string): Promise<string> {
    return this.call<string>('laser_export', { spots: JSON.stringify(spots), areaId, adapter: adapter ?? '' });
  }
  async recordPublished(published: Published): Promise<void> {
    await this.call('record_published', { published: JSON.stringify(published) });
  }
  async resetWindow(): Promise<void> {
    await this.call('reset_window');
  }
  async saveProjectFile(project: Project, path: string | null, ask: boolean): Promise<string | null> {
    if (!canWrite()) return null;
    return this.call<string | null>('save_project_file', { project: JSON.stringify(project), path, ask });
  }
  async saveProject(project: Project, _extras: Record<string, string>, dir: string | null = null): Promise<string | null> {
    if (!canWrite()) return null;
    return this.call<string | null>('save_project', { project: JSON.stringify(project), ask: false, dir });
  }
  async ownership(grains: Record<string, Grain[]>): Promise<Ownership> {
    return JSON.parse(await this.call<string>('ownership', { grains: this.grainJson.map(grains) }));
  }
  private printClosed = false;
  private printParser: Worker | null = null;
  private printSequence = 0;
  private printReplies = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private async printResult<T>(command: string, args: InvokeArgs,signal?:AbortSignal): Promise<T> {
    if (this.printClosed) throw new Error('Project closed');
    const body = await this.call<ArrayBuffer>(command, args,false,signal);
    if (this.printClosed) throw new Error('Project closed');
    return this.printMessage<T>({body},[body]);
  }
  private printInputs=new PrintInputTransport();
  private printResults=new PrintResults();
  private printGrains=new GrainTransport();
  private printMessage<T>(message:Record<string,unknown>,transfers:Transferable[]):Promise<T> {
    if(this.printClosed)return Promise.reject(new Error('Project closed'));
    if (!this.printParser) {
      this.printParser = new Worker(new URL('./print-json.worker.ts', import.meta.url), { type: 'module' });
      this.printParser.onmessage = ({ data }) => {
        const reply = this.printReplies.get(data.id);
        this.printReplies.delete(data.id);
        if (data.error) {this.printInputs.clear();this.printGrains.clear();reply?.reject(new Error(data.error));}
        else {try{reply?.resolve(this.printResults.receive(data.value));}catch(error){reply?.reject(error instanceof Error?error:new Error(String(error)));}}
      };
      this.printParser.onerror = () => {
        for (const reply of this.printReplies.values()) reply.reject(new Error('Print response could not be read'));
        this.printReplies.clear();
        this.printParser?.terminate(); this.printParser = null;
        this.printInputs.clear();this.printGrains.clear();
      };
    }
    const id = ++this.printSequence;
    return new Promise<T>((resolve, reject) => {
      this.printReplies.set(id, { resolve: value => resolve(value as T), reject });
      try {this.printParser!.postMessage({ id, ...message }, transfers);}
      catch(error){this.printReplies.delete(id);reject(error instanceof Error?error:new Error(String(error)));}
    });
  }
  async sheetMeta():Promise<SheetPlan['meta']> {return this.call('sheet_meta',{});}
  async printCropPlan(request: import('../print-crops').PrintCropRequest): Promise<import('../print-crops').PrintCropPlan> {return this.call('print_crop_plan',{request:JSON.stringify(request)});}
  async printCropPixels(plan: import('../print-crops').PrintCropPlan,pixels:Uint8Array):Promise<RawImage> {return img(await tauriInvoke<ArrayBuffer>('print_crop_pixels',cropPayload(plan,pixels)))!;}
  async printCropPictures(image:RawImage,rect:SheetRect,grains:Grain[]):Promise<Uint8Array> {return bytes(await tauriInvoke<ArrayBuffer>('print_crop_pictures',cropPayload({w:image.w,h:image.h,rect,grains},image.data)));}
  async printWhole(params: WholeParams, tone: Record<string, ToneParams>): Promise<WholeResult> {
    return this.printJobs.remember(await this.printResult<WholeResult>('print_whole', { params: JSON.stringify(params), tone: JSON.stringify(tone) }),()=>this.printWhole(params,tone));
  }

  async printPageItems(plan: SheetPlan | null, data: unknown, sheet: number, idle=false): Promise<import('../page-items/types').ItemPage | null> { const run=()=>nativeItems((op,args)=>this.call<string | ArrayBuffer>(op,args,idle), plan, data, sheet); return plan?run():this.printJobs.items(data,run,id=>this.printTask(id,'accept')); }
  async printFonts(): Promise<import('../page-items/types').FontData[]> { return nativeFonts((op,args)=>this.call<string | ArrayBuffer>(op,args)); }
  private printFrames = new PrintFrameMerge();
  private printJobs = new PrintJobs();
  async printPlanRender(plan: SheetPlan, edits: StripEdit[] | PrintEdits, grains: Record<string, Grain[]>, tone: Record<string, ToneParams>, page?: number): Promise<SheetResult> {
    const print=this.printInputs.prepare('printPlanRender',{plan,edits,grains,tone});
    const payload=this.printGrains.prepare('printPlanRender',print.args);
    const request=this.printMessage<Record<string,string>>({encode:true,args:payload.args,printReuse:print.reuse,grainKeys:payload.grainKeys,grainOutlines:payload.grainOutlines},payload.transfers);
    const args=await request;
    payload.commit();print.commit();
    return this.printJobs.remember(this.printFrames.accept(await this.printResult<SheetResult>('print_plan_render', {...args,page:page ?? null,frameBase:this.printFrames.job})),items=>this.printPlanRender(items===undefined?plan:{...plan,params:{...plan.params,print_items:items}},restoredPrintItems(edits,items),grains,tone,page));
  }
  async printBandImage(areaId: string, mosaicRectUm: SheetRect, tone: Record<string, ToneParams>): Promise<Uint8Array> {
    return bytes(await this.call<ArrayBuffer>('print_band_image', { areaId, mosaicRectUm, tone: JSON.stringify(tone) }));
  }

  async printSheets(params: SheetParams, grains: Record<string, Grain[]>, tone: Record<string, ToneParams>, edits?: PrintEdits, page?: number): Promise<SheetResult> {
    return this.printJobs.remember(this.printFrames.accept(await this.printResult<SheetResult>('print_sheets', { params: JSON.stringify(params), grains: this.grainJson.map(grains), tone: JSON.stringify(tone), edits: edits ? JSON.stringify(edits) : null, page: page ?? null })),items=>this.printSheets(items===undefined?params:{...params,print_items:items},grains,tone,restoredPrintItems(edits,items),page));
  }
}

/** Saves bytes or text through the native save dialog. */
export async function saveFile(name: string, data: Uint8Array | string): Promise<string | null> {
  if (!canWrite()) return null;
  const body = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return tauriInvoke<string | null>('save_bytes', body, { headers: { 'x-name': encodeURIComponent(name), 'x-tab': String(saveTab) } });
}

/** PDF and sidecar share one native path choice. */
export async function savePrintPdf(name: string, pdf: Uint8Array, registration: string | null): Promise<string | null> {
  if (!canWrite()) return null;
  const { printSavePacket } = await import('../print-save');
  return tauriInvoke<string | null>('save_print_pdf', printSavePacket(pdf, registration), { headers: { 'x-name': encodeURIComponent(name), 'x-tab': String(saveTab) } });
}
