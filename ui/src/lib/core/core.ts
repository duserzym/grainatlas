// The one interface the UI talks to. Two implementations: the wasm core in a
// Web Worker (static web page, and the page hosted by UPb Lab) and the native
// core through grainatlas's own Tauri commands (desktop app).

import { isHosted } from '@lab/bridge';

import type {
  AreaParams, EditOp, AreaRegistration, BundleOptions, Fiducial, Grain, LaserAdapterInfo, LaserFit, LayoutParams, Published, LayoutResult, LooseSpec, MosaicJson, OpenResult, PackageInfo, Progress, Spot, Label, StitchSummary, ToneParams, SegmentParams, OutlinePad, Project,
  Ownership, WholeParams, WholeResult, SheetParams, SheetResult, SheetPlan, StripEdit, PrintEdits, SheetRect,
} from './types';

export interface RawImage { w: number; h: number; data: Uint8Array }

export interface PackageFile { path: string; file: Blob }

export interface GrainExportOptions {
  pixel_values: 'original' | 'displayed'; format: 'png' | 'tiff'; margin_um: number;
  include_crops: boolean; include_masks: boolean; selected: string[] | null;
  area_id: string | null; exported: string; display_tone: Record<string, ToneParams>;
}
export interface GrainExportBatch { data: Uint8Array; done: boolean }
export interface MosaicExportOptions { area_ids: string[]; whole_mount: boolean; values: 'original' | 'displayed'; display_tone: Record<string, ToneParams>; format?: 'tiff' | 'png' | 'jpg'; png_bits?: number; quality?: number; size_choice?: 'full' | 'downsample' | 'split'; downsample?: number }
export interface MosaicImagePlan { name: string; format?: 'tiff' | 'png' | 'jpg'; downsample?: number; source_origin?: [number, number]; limit_reason?: string | null; area_ids: string[]; width: number; height: number; bit_depth: number; estimated_bytes: number; big_tiff: boolean; pixel_size_um: [number, number]; pixel_to_stage_um: number[] | null; coordinate_reason: string | null }
export interface MosaicExportPlan { images: MosaicImagePlan[]; whole_mount_reason: string | null }
export interface MosaicExportChunk { name?: string; data?: Uint8Array; last?: boolean; done: boolean; tiles_done: number; tiles_total: number }
export interface Core {
  prioritizePrint?():()=>void;
  requirePrintArea?(area:string):()=>void;
  printPageItems?(plan: SheetPlan | null, data: unknown, sheet: number, idle?:boolean): Promise<import('../page-items/types').ItemPage | null>;
  printFonts?(): Promise<import('../page-items/types').FontData[]>;
  planMosaicExport?(project: Project, options: MosaicExportOptions): Promise<MosaicExportPlan>;
  beginMosaicExport?(project: Project, options: MosaicExportOptions): Promise<MosaicExportPlan>;
  mosaicExportNext?(): Promise<MosaicExportChunk>;
  abortMosaicExport?(): Promise<void>;
  cancelMosaicExport?(): void;
  saveMosaicExport?(project: Project, options: MosaicExportOptions, onProgress?: (p: Progress) => void): Promise<string | null>;
  beginGrainExport?(project: Project, options: GrainExportOptions): Promise<void>;
  grainExportBatch?(zipStream: boolean, onProgress?: (p: Progress) => void): Promise<GrainExportBatch>;
  abortGrainExport?(): Promise<void>;
  saveGrainExport?(project: Project, options: GrainExportOptions, onProgress?: (p: Progress) => void): Promise<string | null>;

  readonly kind: 'wasm' | 'tauri';
  /** Web: hand over the files of a package folder, an area folder or loose images. */
  openFiles(name: string, files: PackageFile[], onProgress?: (p: Progress) => void): Promise<OpenResult>;
  /** Desktop: open one folder, or a set of files, by path. */
  openPaths(paths: string[]): Promise<OpenResult>;
  /** After `needs_scale`: open the same images as loose files with the user's scale. */
  openLoose(spec: LooseSpec): Promise<PackageInfo>;
  /** Desktop: open a saved `<name>.grainatlas/` folder (its package and project). */
  openProject(path: string): Promise<{ info: PackageInfo; project: Project; modified_ms: number }>;
  /** Drops the open package and project: an empty session for a project without its package. */
  blank(name: string): Promise<void>;
  loadProject(json: string): Promise<void>;
  loadBundleArea(areaId: string, w: number, h: number, pixels: Uint8Array): Promise<MosaicJson>;
  setPackageDigest(sha256: string, files: number): Promise<void>;
  bakeBundleArea(areaId: string, displayTone: ToneParams): Promise<MosaicJson>;
  projectJson(): Promise<string>;
  memoryReport(): Promise<import('./types').MemoryReport>;
  navigation(): Promise<RawImage | null>;
  tileThumb(area: number, tile: number, max: number): Promise<RawImage>;
  stitch(areaId: string, params: AreaParams, onProgress?: (p: Progress) => void): Promise<StitchSummary>;
  /** New parameters on a stitched area (re-tone, re-correct from the solved placement, or re-stitch). */
  recompute(areaId: string, params: AreaParams, onProgress?: (p: Progress) => void): Promise<StitchSummary>;
  /** The whole mosaic at pyramid `level` with `params`, for a live preview while a control moves. */
  preview(areaId: string, params: AreaParams, level: number): Promise<RawImage>;
  /** One-click Auto: `params` with background leveling on and an automatic tone (stretch, CLAHE). */
  autoParams(areaId: string, params: AreaParams): Promise<AreaParams>;
  /** Atomic pixel edit using the saved frame, regardless of pending stitch settings. */
  renderSaved?(areaId: string, params: AreaParams, onProgress?: (p: Progress) => void): Promise<StitchSummary>;
  /** The UI's grains of an area, for per-grain tone normalisation (applies on the next recompute). */
  setGrains(areaId: string, grains: Grain[]): Promise<void>;
  /** The core's default parameters (Reset). */
  defaultParams(): Promise<AreaParams>;
  /** Stops the running step, keeping the area's last committed image and saved placement. */
  cancel(): void;
  pyramidTile(areaId: string, level: number, col: number, row: number): Promise<RawImage>;
  histogram(areaId: string): Promise<Uint32Array>;
  retone(areaId: string, tone: ToneParams): Promise<MosaicJson>;
  toneLut(tone: ToneParams): Promise<Uint8Array>;
  /** Metadata signal used by Auto (unknown metadata falls back to CL). */
  areaSignal(areaId: string): Promise<'cl' | 'bse'>;
  /** Shared warning text after segmentation, or null when the profile fits. */
  segmentWarning(areaId: string, params: SegmentParams, grains: Grain[]): Promise<string | null>;
  segment(areaId: string, params: SegmentParams, previous: Grain[], outline: OutlinePad): Promise<Grain[]>;
  segmentMissing(areaId: string, params: SegmentParams, existing: Grain[], outline: OutlinePad): Promise<Grain[]>;
  /** Click-grow a grain at a point (manual add). */
  grainAt(areaId: string, xUm: number, yUm: number, params: SegmentParams, outline: OutlinePad): Promise<Grain | null>;
  /** Split a grain along a line (um), returns the parts. */
  /** Polyline in µm, at least two points; each open end extends through the grain bbox. */
  splitGrain(areaId: string, grain: Grain, path_um: [number, number][]): Promise<Grain[]>;
  mergeGrains(areaId: string, grains: Grain[]): Promise<Grain>;
  /** GrabCut refinement of one grain. */
  refineGrain(areaId: string, grain: Grain): Promise<Grain>;
  /** A drawn outline (um, closed) snapped to the mosaic's edges within `widthUm` of it. */
  snapOutline(areaId: string, path: [number, number][], widthUm: number, contrast: number): Promise<[number, number][]>;
  /** A grain from a drawn outline: new, or `base` grown or cut by it; null when nothing is left. */
  outlineGrain(areaId: string, polygon: [number, number][], base: Grain | null, op: EditOp, outline: OutlinePad): Promise<Grain | null>;
  /** A grain from a brush stroke (um, diameter `sizeUm`) grown to the nearby edges. */
  brushGrain(areaId: string, stroke: [number, number][], sizeUm: number, base: Grain | null, op: EditOp): Promise<Grain | null>;
  renumber(grains: Grain[], tolerance: number, from?: { grainId: string; number: number }): Promise<Grain[]>;
  checkProject(project: Project, labels: string[] | null): Promise<import('./types').Finding[]>;
  exportSpots(spots: Spot[], grains: Record<string, Grain[]>, format: 'csv' | 'geojson'): Promise<string>;
  /** UPbDB mount id and per-area sample names into the project record. */
  setLink(mountId: string | null, samples: Record<string, string>): Promise<void>;
  exportGrains(areaId: string, grains: Grain[]): Promise<string>;
  exportPng(areaId: string, tone: ToneParams): Promise<Uint8Array>;
  layout(params: LayoutParams, grains: Record<string, Grain[]>, spots: Spot[], labels: Label[], tone: Record<string, ToneParams>): Promise<LayoutResult>;
  pdf(pages: string[]): Promise<Uint8Array>;
  printPages(job: number): Promise<string[]>;
  printTask(job: number, action: string, page?: number, paper?: import('../paper-brightness').PaperBrightness, idle?:boolean, signal?:AbortSignal): Promise<Uint8Array>;
  paperOutput(pages: string[] | null, settings: import('../paper-brightness').PaperBrightness): Promise<string[]>;
  /** Reference-image registration: pairs of [image px, mosaic um] → affine (image px → um). */
  register(pairs: [[number, number], [number, number]][]): Promise<{ matrix: [number, number, number, number, number, number]; rms_um: number; residuals_um: number[] } | null>;
  /** The atlas bundle (WORKFLOW.md 3.1) of the full project as a zip, every stitched area included. */
  atlasZip(project: Project, options: BundleOptions): Promise<Uint8Array>;
  /** Desktop: save the atlas bundle as a `<project_id>.atlas/` folder or a zip (native dialogs). */
  saveAtlas(project: Project, options: BundleOptions, zip: boolean): Promise<string | null>;
  /** Laser registration from fiducials (stage units "mm" or "um"); throws when fewer than 3 or collinear. */
  laserFit(fiducials: Fiducial[], units: string): Promise<LaserFit>;
  laserAdapters(): Promise<LaserAdapterInfo[]>;
  /** Stores an area's laser registration in the project (null removes it). */
  setLaser(areaId: string, reg: AreaRegistration | null): Promise<void>;
  /** The area's spot list in the laser software's format. */
  laserExport(spots: Spot[], areaId: string, adapter?: string): Promise<string>;
  /** Records a publish in the project's UPbDB link. */
  recordPublished(p: Published): Promise<void>;
  /** Desktop: the window back to its default size, centred (Reset layout); nothing in a browser. */
  resetWindow(): Promise<void>;
  /** The project file `<name>.gaproj` (the project record, no pixels): desktop writes it to
   * `path`, next to the package, or where a dialog says (`ask`); the web downloads it. */
  saveProjectFile(project: Project, path: string | null, ask: boolean): Promise<string | null>;
  /** Desktop: write the project folder (project.json, pyramid, masks, spots): into `dir` (the
   * folder it was opened from) when given, else `<name>.grainatlas` next to the package. */
  saveProject(project: Project, extras: Record<string, string>, dir?: string | null): Promise<string | null>;
  /** Which area owns each detection (a grain seen in overlapping areas is kept once). */
  ownership(grains: Record<string, Grain[]>): Promise<Ownership>;
  /** Print sheets of the mount: pages (SVG), the print_sheet registration, stats and ownership. */
  sheetMeta(): Promise<import('./types').SheetPlan['meta']>;
  printCropPlan(request: import('../print-crops').PrintCropRequest): Promise<import('../print-crops').PrintCropPlan>;
  printCropPixels(plan: import('../print-crops').PrintCropPlan, pixels: Uint8Array): Promise<RawImage>;
  printCropPictures(image: RawImage, rect: SheetRect, grains: Grain[]): Promise<Uint8Array>;
  printWhole(params: WholeParams, tone: Record<string, ToneParams>): Promise<WholeResult>;
  printSheets(params: SheetParams, grains: Record<string, Grain[]>, tone: Record<string, ToneParams>, edits?: PrintEdits, page?: number): Promise<SheetResult>;
  printPlanRender(plan: SheetPlan, edits: StripEdit[] | PrintEdits, grains: Record<string, Grain[]>, tone: Record<string, ToneParams>, page?: number): Promise<SheetResult>;
  printBandImage(areaId: string, mosaicRectUm: SheetRect, tone: Record<string, ToneParams>): Promise<Uint8Array>;
  /** The tab closed: free the session (desktop) or the worker (web). */
  dispose(): Promise<void>;
}

export { isHosted };

/**
 * True only in grainatlas's own desktop app, where its Tauri commands exist.
 * Ask the bridge first: UPb Lab hosts this page in a Tauri webview too
 * (`__TAURI_INTERNALS__` is present there), but only the bridge commands are
 * allowed in it, so a hosted page uses the wasm core and the web file paths.
 */
export function isDesktop(): boolean {
  if (typeof window === 'undefined' || isHosted()) return false;
  return '__TAURI_INTERNALS__' in window;
}

/** The core of one tab: a native session keyed by `tab` in the desktop app, its own wasm worker on the web. */
export function newCore(tab: number): Promise<Core> {
  const pending = isDesktop() ? import('./tauri').then((m) => new m.TauriCore(tab)) : import('./wasm').then((m) => new m.WasmCore());
  // A published viewer may never use its local core before the frame reloads.
  // Mark unused initialization failures handled; callers still await the original promise.
  void pending.catch(() => {});
  return pending;
}
