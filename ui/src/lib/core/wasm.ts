import {PrintJobs,restoredPrintItems} from './print-jobs';
import {PrintInputTransport,PrintResults} from './print-transport';
// Core implementation over the wasm worker. Cancelling terminates the worker
// (wasm cannot be interrupted from outside without shared memory), starts a
// fresh one, hands the package files over again and re-renders the saved placements that were
// already stitched, so only the cancelled step is lost.

import type { Core, PackageFile, RawImage } from './core';
import type { AreaParams, EditOp, AreaRegistration, BundleOptions, Fiducial, Grain, LaserAdapterInfo, LaserFit, Published, LayoutParams, LayoutResult, LooseSpec, MosaicJson, OpenResult, Ownership, PackageInfo, Progress, Project, SegmentParams, OutlinePad, WholeParams, WholeResult, SheetParams, SheetResult, SheetPlan, StripEdit, PrintEdits, SheetRect, Spot, Label, StitchSummary, ToneParams } from './types';

import {CoreWorkQueue} from './work-queue';
import { PrintFrameMerge } from '../print-cache';
import { transportSnapshot, GrainTransport } from './transport';

import wasmUrl from './pkg/grainatlas_bg.wasm?url';

// Structured cloning a Module shares the compiled code with every tab and respawn.
let compiled: Promise<WebAssembly.Module> | null = null;
function compiledModule(): Promise<WebAssembly.Module> {
  return compiled ??= (async () => {
    const response = await fetch(wasmUrl);
    if (!response.ok) throw new Error(`wasm load failed: ${response.status}`);
    return WebAssembly.compile(await response.arrayBuffer());
  })();
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; onProgress?: (p: Progress) => void };

export class WasmCore implements Core {
  readonly kind = 'wasm' as const;
  private printFrames = new PrintFrameMerge();
  private printJobs = new PrintJobs();
  private worker!: Worker;
  private grainTransport = new GrainTransport();
  private printInputs = new PrintInputTransport();
  private printResults = new PrintResults();
  private workerReady!: Promise<void>;
  private disposed = false;
  private lutWorker: Worker | null = null;
  private lutReady: Promise<void> | null = null;
  private lutPending = new Map<number, Pending>();
  private seq = 0;
  private pending = new Map<number, Pending>();
  private opened: { name: string; files: PackageFile[] } | null = null;
  private loose: LooseSpec | null = null;
  private project: string | null = null;
  private stitched = new Map<string, AreaParams>();
  private grains = new Map<string, Grain[]>();
  private restoring: Promise<void> | null = null;

  constructor() {
    this.spawn();
  }

  private spawn() {
    this.grainTransport.clear();
    this.printInputs.clear();
    this.printResults.clear();
    this.printFrames.clear();this.printJobs.lost();
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const worker = this.worker;
    this.workerReady = compiledModule().then((module) => {
      if (!this.disposed && this.worker === worker) worker.postMessage({ op: 'init', module });
    });
    // An unused core can lose its fetch when the hosted page reloads after sign-in.
    // Keep the rejection for call(), without reporting it as an unhandled promise.
    void this.workerReady.catch(() => {});
    this.worker.onmessage = (e) => {
      const m = e.data;
      const p = this.pending.get(m.id);
      if (!p) return;
      if (m.progress) {
        p.onProgress?.(m.progress);
        return;
      }
      this.pending.delete(m.id);
      if (m.ok) {try{p.resolve(this.printResults.receive(m.value));}catch(error){p.reject(error instanceof Error?error:new Error(String(error)));}}
      else p.reject(new Error(m.error));
    };
    this.worker.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new Error(e.message || 'worker error'));
      this.pending.clear();
    };
  }

  private workQueue=new CoreWorkQueue();
  prioritizePrint() {return this.workQueue.reserveForeground();}
  requirePrintArea(area:string) {return this.workQueue.allowDependency(`area:${area}`);}
  private async call<T>(op: string, args: unknown = {}, onProgress?: (p: Progress) => void, transfer: Transferable[] = [], idle = (op === 'loadBundleArea' || op === 'ownership' || op === 'printBandImage'), signal?:AbortSignal): Promise<T> {
    const worker = this.worker;
    await this.workerReady;
    if (this.disposed || worker !== this.worker) throw new Error('cancelled');
    const id = ++this.seq;
    return this.workQueue.run(() => new Promise<T>((resolve, reject) => {
      if(this.disposed || worker!==this.worker){reject(new Error('cancelled'));return;}
      this.pending.set(id, { resolve, reject, onProgress });
      try {
        const print = this.printInputs.prepare(op,args);
        const payload = this.grainTransport.prepare(op, print.args);
        this.worker.postMessage({ id, op, args: payload.args, ...(print.reuse ? {printReuse:print.reuse} : {}), ...(payload.grainKeys ? { grainKeys: payload.grainKeys, grainOutlines: payload.grainOutlines } : {}) }, [...transfer, ...payload.transfers]);
        payload.commit(); print.commit();
      }
      catch (error) { this.pending.delete(id); reject(error instanceof Error ? error : new Error(String(error))); }
    }),idle,op==='loadBundleArea'?`area:${(args as {areaId:string}).areaId}`:undefined,signal);
  }

  private async ready() {
    if (this.restoring) await this.restoring;
  }

  async memoryReport(): Promise<import('./types').MemoryReport> {
    await this.ready();
    return this.call('memory_report');
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.printResults.clear();this.printInputs.clear();this.grainTransport.clear();this.printFrames.clear();this.printJobs.clear();
    this.worker.terminate();
    this.lutWorker?.terminate();
    for (const p of this.lutPending.values()) p.reject(new Error('cancelled'));
    this.lutPending.clear();
    for (const p of this.pending.values()) p.reject(new Error('cancelled'));
    this.pending.clear();
    this.opened = null;
  }

  cancel() {
    if (this.disposed) return;
    // A bundle has no package to replay after termination. Keep its published source alive.
    if (!this.opened && this.project) return;
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error('cancelled'));
    this.pending.clear();
    this.spawn();
    const opened = this.opened;
    const project = this.project;
    const redo = [...this.stitched.entries()];
    this.restoring = (async () => {
      if (!opened) return;
      await this.call('open', opened);
      if (this.loose) await this.call('openLoose', { spec: this.loose });
      if (project) await this.call('loadProject', { json: project });
      for (const [areaId, grains] of this.grains) await this.call('setGrains', { areaId, grains });
      for (const [areaId, params] of redo) await this.call('renderSaved', { areaId, params });
    })().finally(() => {
      this.restoring = null;
    });
  }

  async openFiles(name: string, files: PackageFile[], onProgress?: (p: Progress) => void): Promise<OpenResult> {
    this.opened = { name, files };
    this.loose = null;
    this.project = null;
    this.stitched.clear();
    this.grains.clear();
    return this.call('open', { name, files }, onProgress);
  }

  async openPaths(): Promise<OpenResult> {
    throw new Error('opening by path needs the desktop app; choose the folder or files instead');
  }

  async openLoose(spec: LooseSpec): Promise<PackageInfo> {
    await this.ready();
    const info = await this.call<PackageInfo>('openLoose', { spec });
    this.loose = spec;
    this.project = null;
    this.stitched.clear();
    return info;
  }

  async openProject(): Promise<{ info: PackageInfo; project: Project; modified_ms: number }> {
    throw new Error('opening a project folder needs the desktop app; open the package, then load its project.json');
  }

  async blank(name: string): Promise<void> {
    await this.ready();
    this.opened = null;
    this.loose = null;
    this.project = null;
    this.stitched.clear();
    this.grains.clear();
    await this.call('blank', { name });
  }

  async loadProject(json: string) {
    await this.ready();
    await this.call('loadProject', { json });
    this.project = json;
    const project = JSON.parse(json) as Project;
    for (const id of this.stitched.keys()) {
      const area = project.areas.find(a => a.id === id);
      if (area?.placement) this.stitched.set(id, area.params);
      else this.stitched.delete(id);
    }
  }

  async loadBundleArea(areaId: string, w: number, h: number, pixels: Uint8Array): Promise<MosaicJson> {
    await this.ready();
    return this.call('loadBundleArea', { areaId, w, h, pixels }, undefined, [pixels.buffer as ArrayBuffer]);
  }
  async setPackageDigest(sha256: string, files: number): Promise<void> {
    await this.ready();
    return this.call('setPackageDigest', { sha256, files });
  }
  async bakeBundleArea(areaId: string, displayTone: ToneParams): Promise<MosaicJson> {
    await this.ready();
    return this.call('bakeBundleArea', { areaId, displayTone });
  }
  async projectJson(): Promise<string> {
    await this.ready();
    const j = await this.call<string>('projectJson');
    this.project = j;
    return j;
  }

  async navigation(): Promise<RawImage | null> {
    await this.ready();
    return this.call('navigation');
  }

  async tileThumb(area: number, tile: number, max: number): Promise<RawImage> {
    await this.ready();
    return this.call('tileThumb', { area, tile, max });
  }

  async stitch(areaId: string, params: AreaParams, onProgress?: (p: Progress) => void): Promise<StitchSummary> {
    await this.ready();
    const r = await this.call<StitchSummary>('stitch', { areaId, params }, onProgress);
    this.stitched.set(areaId, params);
    this.project = await this.call<string>('projectJson');
    return r;
  }

  async recompute(areaId: string, params: AreaParams, onProgress?: (p: Progress) => void): Promise<StitchSummary> {
    await this.ready();
    const r = await this.call<StitchSummary>('recompute', { areaId, params }, onProgress);
    this.stitched.set(areaId, params);
    this.project = await this.call<string>('projectJson');
    return r;
  }

  async renderSaved(areaId: string, params: AreaParams, onProgress?: (p: Progress) => void): Promise<StitchSummary> {
    await this.ready();
    const r = await this.call<StitchSummary>('renderSaved', { areaId, params }, onProgress);
    const project = await this.call<string>('projectJson');
    this.stitched.set(areaId, params);
    this.project = project;
    return r;
  }

  async autoParams(areaId: string, params: AreaParams): Promise<AreaParams> {
    await this.ready();
    return this.call('autoParams', { areaId, params });
  }

  async setGrains(areaId: string, grains: Grain[]): Promise<void> {
    await this.ready();
    this.grains.set(areaId, grains);
    await this.call('setGrains', { areaId, grains });
  }

  async defaultParams(): Promise<AreaParams> {
    return this.call('defaultParams');
  }

  async preview(areaId: string, params: AreaParams, level: number): Promise<RawImage> {
    await this.ready();
    return this.call('preview', { areaId, params, level });
  }

  async pyramidTile(areaId: string, level: number, col: number, row: number): Promise<RawImage> {
    await this.ready();
    return this.call('pyramidTile', { areaId, level, col, row });
  }

  async histogram(areaId: string): Promise<Uint32Array> {
    await this.ready();
    return this.call('histogram', { areaId });
  }

  async retone(areaId: string, tone: ToneParams): Promise<MosaicJson> {
    await this.ready();
    const p = this.stitched.get(areaId);
    if (p) this.stitched.set(areaId, { ...p, tone });
    return this.call('retone', { areaId, tone });
  }

  async toneLut(tone: ToneParams): Promise<Uint8Array> {
    if (this.disposed) throw new Error('cancelled');
    if (!this.lutWorker) {
      const worker = new Worker(new URL('./tone-lut.worker.ts', import.meta.url), { type: 'module' });
      this.lutWorker = worker;
      worker.onmessage = ({ data: m }) => {
        const pending = this.lutPending.get(m.id);
        if (!pending) return;
        this.lutPending.delete(m.id);
        if (m.ok) pending.resolve(m.value); else pending.reject(new Error(m.error));
      };
      worker.onerror = e => {
        for (const pending of this.lutPending.values()) pending.reject(new Error(e.message || 'tone worker error'));
        this.lutPending.clear();
        worker.terminate();
        if (this.lutWorker === worker) this.lutWorker = null;
      };
      this.lutReady = compiledModule().then(module => {
        if (!this.disposed && this.lutWorker === worker) worker.postMessage({ op: 'init', module });
      });
    }
    await this.lutReady;
    if (this.disposed || !this.lutWorker) throw new Error('cancelled');
    const id = ++this.seq;
    return new Promise<Uint8Array>((resolve, reject) => {
      this.lutPending.set(id, { resolve, reject });
      this.lutWorker!.postMessage({ id, op: 'toneLut', args: { tone: JSON.parse(JSON.stringify(tone)) } });
    });
  }

  async areaSignal(areaId: string): Promise<'cl' | 'bse'> {
    await this.ready();
    return this.call('areaSignal', { areaId });
  }

  async segmentWarning(areaId: string, params: SegmentParams, grains: Grain[]): Promise<string | null> {
    await this.ready();
    return this.call('segmentWarning', { areaId, params, grains });
  }

  async segment(areaId: string, params: SegmentParams, previous: Grain[], outline: OutlinePad): Promise<Grain[]> {
    await this.ready();
    return this.call('segment', { areaId, params, previous, outline });
  }

  async segmentMissing(areaId: string, params: SegmentParams, existing: Grain[], outline: OutlinePad): Promise<Grain[]> {
    await this.ready();
    return this.call('segmentMissing', { areaId, params, existing, outline });
  }

  async grainAt(areaId: string, x: number, y: number, params: SegmentParams, outline: OutlinePad): Promise<Grain | null> {
    await this.ready();
    return this.call('grainAt', { areaId, x, y, params, outline });
  }

  async splitGrain(areaId: string, grain: Grain, path_um: [number, number][]): Promise<Grain[]> {
    await this.ready();
    return this.call('splitGrain', { areaId, grain, path_um });
  }

  async mergeGrains(areaId: string, grains: Grain[]): Promise<Grain> {
    await this.ready();
    return this.call('mergeGrains', { areaId, grains });
  }

  async refineGrain(areaId: string, grain: Grain): Promise<Grain> {
    await this.ready();
    return this.call('refineGrain', { areaId, grain });
  }

  async snapOutline(areaId: string, path: [number, number][], widthUm: number, contrast: number): Promise<[number, number][]> {
    await this.ready();
    return this.call('snapOutline', { areaId, path, widthUm, contrast });
  }

  async outlineGrain(areaId: string, polygon: [number, number][], base: Grain | null, op: EditOp, outline: OutlinePad): Promise<Grain | null> {
    await this.ready();
    return this.call('outlineGrain', { areaId, polygon, base, op, outline });
  }

  async brushGrain(areaId: string, stroke: [number, number][], sizeUm: number, base: Grain | null, op: EditOp): Promise<Grain | null> {
    await this.ready();
    return this.call('brushGrain', { areaId, stroke, sizeUm, base, op });
  }

  async renumber(grains: Grain[], tolerance: number, from?: { grainId: string; number: number }): Promise<Grain[]> {
    return this.call('renumber', { grains, tolerance, from });
  }

  async setLink(mountId: string | null, samples: Record<string, string>): Promise<void> {
    await this.ready();
    await this.call('setLink', { mountId: mountId ?? '', samples });
    this.project = await this.call<string>('projectJson');
  }

  async checkProject(project: Project, labels: string[] | null): Promise<import('./types').Finding[]> {
    await this.ready();
    return this.call('checkProject', { project, labels });
  }
  async exportSpots(spots: Spot[], grains: Record<string, Grain[]>, format: 'csv' | 'geojson'): Promise<string> {
    await this.ready();
    return this.call('exportSpots', { spots, grains, format });
  }

  async beginMosaicExport(project: Project, options: import('./core').MosaicExportOptions): Promise<import('./core').MosaicExportPlan> {
    // Both arguments can come from Svelte $state. Only JSON crosses the worker
    // boundary; destination handles, streams and callbacks stay with the caller.
    await this.ready(); return this.call('mosaicExportBegin', { project: JSON.stringify(project), options: JSON.stringify(options) });
  }
  async planMosaicExport(project: Project, options: import('./core').MosaicExportOptions): Promise<import('./core').MosaicExportPlan> {
    await this.ready(); return this.call('mosaicExportPlan', { project: JSON.stringify(project), options: JSON.stringify(options) });
  }
  async mosaicExportNext(): Promise<import('./core').MosaicExportChunk> { return this.call('mosaicExportNext'); }
  async abortMosaicExport(): Promise<void> { await this.call('mosaicExportAbort'); }
  async beginGrainExport(project: Project, options: import('./core').GrainExportOptions): Promise<void> {
    await this.ready(); return this.call('grainExportBegin', { project, options });
  }
  async grainExportBatch(zipStream: boolean, onProgress?: (p: Progress) => void): Promise<import('./core').GrainExportBatch> {
    await this.ready(); return this.call('grainExportBatch', { zipStream }, onProgress);
  }
  async abortGrainExport(): Promise<void> { await this.call('grainExportAbort'); }
  async exportGrains(areaId: string, grains: Grain[]): Promise<string> {
    await this.ready();
    return this.call('exportGrains', { areaId, grains });
  }

  async exportPng(areaId: string, tone: ToneParams): Promise<Uint8Array> {
    await this.ready();
    return this.call('exportPng', { areaId, tone });
  }

  async layout(params: LayoutParams, grains: Record<string, Grain[]>, spots: Spot[], labels: Label[], tone: Record<string, ToneParams>): Promise<LayoutResult> {
    await this.ready();
    return this.printJobs.remember(await this.call<LayoutResult>('layout', { params, grains, spots, labels, tone }),()=>this.layout(params,grains,spots,labels,tone));
  }

  async register(pairs: [[number, number], [number, number]][]) {
    return this.call<{ matrix: [number, number, number, number, number, number]; rms_um: number; residuals_um: number[] } | null>('register', { pairs });
  }

  async printPages(job: number): Promise<string[]> {
    await this.ready();
    return this.printJobs.task(job,'full',async(id,action,page,signal)=>{
      if(action==='full')return this.call<string[]>('printPages',{job:id},undefined,[],false,signal);
      await this.call('printTask',{job:id,action,page},undefined,[],false,signal);return [];
    });
  }
  async printTask(job: number, action: string, page = 0, paper?: import('../paper-brightness').PaperBrightness, idle = false, signal?:AbortSignal): Promise<Uint8Array> {
    // Snapshot the flat settings before awaiting or posting reactive UI state.
    const args = { job, action, page, paper: paper ? { enabled: paper.enabled, gamma: paper.gamma } : undefined };
    await this.ready(); return this.printJobs.task(job,action,(id,op,requestedPage,taskSignal,foreground)=>this.call('printTask', {...args,job:id,action:op,page:requestedPage}, undefined, [], !foreground && op!=='accept' && (idle || op==='notices' || op==='strip_notice'),taskSignal),page,signal);
  }
  async paperOutput(pages: string[] | null, settings: import('../paper-brightness').PaperBrightness): Promise<string[]> {
    // Page strings are immutable; copy their reactive container and settings.
    const args = { pages: pages === null ? null : Array.from(pages), settings: { enabled: settings.enabled, gamma: settings.gamma } };
    await this.ready(); return this.call('paperOutput', args);
  }
  async pdf(pages: string[]): Promise<Uint8Array> {
    return this.call('pdf', { pages: Array.from(pages) });
  }

  async atlasZip(project: Project, options: BundleOptions): Promise<Uint8Array> {
    await this.ready();
    return this.call('atlasZip', { project, options });
  }

  async saveAtlas(): Promise<string | null> {
    return null; // the web build saves through lib/atlas.ts (download, or a folder where the browser allows it)
  }

  async laserFit(fiducials: Fiducial[], units: string): Promise<LaserFit> {
    return this.call('laserFit', { fiducials, units });
  }

  async laserAdapters(): Promise<LaserAdapterInfo[]> {
    return this.call('laserAdapters');
  }

  async setLaser(areaId: string, reg: AreaRegistration | null): Promise<void> {
    await this.ready();
    await this.call('setLaser', { areaId, reg });
    this.project = await this.call<string>('projectJson');
  }

  async laserExport(spots: Spot[], areaId: string, adapter?: string): Promise<string> {
    await this.ready();
    return this.call('laserExport', { spots, areaId, adapter });
  }

  async recordPublished(published: Published): Promise<void> {
    await this.ready();
    await this.call('recordPublished', { published });
    this.project = await this.call<string>('projectJson');
  }

  async resetWindow(): Promise<void> {
    /* the browser owns the window */
  }

  async saveProjectFile(project: Project): Promise<string | null> {
    const { download } = await import('../files');
    download(JSON.stringify(project, null, 2), `${project.name || project.package.name}.gaproj`, 'application/json');
    return null;
  }
  async saveProject(_project: Project, _extras: Record<string, string>): Promise<string | null> {
    return null; // the web build downloads files instead (see lib/files.ts)
  }

  async ownership(grains: Record<string, Grain[]>): Promise<Ownership> {
    await this.ready();
    return this.call('ownership', { grains });
  }

  async sheetMeta():Promise<SheetPlan['meta']> {await this.ready();return this.call('sheetMeta',{});}
  async printCropPlan(request: import('../print-crops').PrintCropRequest): Promise<import('../print-crops').PrintCropPlan> {await this.ready();return this.call('printCropPlan',{request});}
  async printCropPixels(plan: import('../print-crops').PrintCropPlan,pixels:Uint8Array):Promise<RawImage> {await this.ready();return this.call('printCropPixels',{plan,pixels});}
  async printCropPictures(image:RawImage,rect:SheetRect,grains:Grain[]):Promise<Uint8Array> {await this.ready();return this.call('printCropPictures',{image,rect,grains});}
  async printWhole(params: WholeParams, tone: Record<string, ToneParams>): Promise<WholeResult> {
    await this.ready();
    return this.printJobs.remember(await this.call<WholeResult>('printWhole', { params, tone }),()=>this.printWhole(params,tone));
  }

  async printPageItems(plan: SheetPlan | null, data: unknown, sheet: number, idle=false): Promise<import('../page-items/types').ItemPage | null> { await this.ready(); const run=()=>this.call<import('../page-items/types').ItemPage | null>('printPageItems', { plan, data, sheet },undefined,[],idle); return plan?run():this.printJobs.items(data,run,id=>this.printTask(id,'accept')); }
  async printFonts(): Promise<import('../page-items/types').FontData[]> { await this.ready(); return this.call('printFonts'); }
  async printPlanRender(plan: SheetPlan, edits: StripEdit[] | PrintEdits, grains: Record<string, Grain[]>, tone: Record<string, ToneParams>, page?: number): Promise<SheetResult> {
    await this.ready();
    return this.printJobs.remember(this.printFrames.accept(await this.call('printPlanRender', { plan, edits, grains, tone, page, frameBase:this.printFrames.job })),items=>this.printPlanRender(items===undefined?plan:{...plan,params:{...plan.params,print_items:items}},restoredPrintItems(edits,items),grains,tone,page));
  }
  async printBandImage(areaId: string, mosaicRectUm: SheetRect, tone: Record<string, ToneParams>): Promise<Uint8Array> {
    await this.ready();
    return this.call('printBandImage', { areaId, mosaicRectUm, tone });
  }

  async printSheets(params: SheetParams, grains: Record<string, Grain[]>, tone: Record<string, ToneParams>, edits?: PrintEdits, page?: number): Promise<SheetResult> {
    await this.ready();
    return this.printJobs.remember(this.printFrames.accept(await this.call('printSheets', { params, grains, tone, edits, page })),items=>this.printSheets(items===undefined?params:{...params,print_items:items},grains,tone,restoredPrintItems(edits,items),page));
  }
}
