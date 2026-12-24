import type { PrintScreen } from './print-screen';
import { revokeScreenPage } from './print-page-urls.ts';
import type { PrintQuality } from './print-quality';
import type { StripKey, DroppedEdit, LayoutParams, LayoutResult, SheetParams, SheetPlan, SheetResult, WholeParams, WholeResult } from './core/types.ts';
import type { StripHistory } from './strip-edit.ts';

// Grain/spot/label collections are immutable in AppState. Their identities are
// exact revisions for this session, including undo, without walking polygons.
const identities = new WeakMap<object, number>();
let serial = 0;
export function revision(value: object | null | undefined): number {
  if (!value) return 0;
  let id = identities.get(value);
  if (!id) { id = ++serial; identities.set(value, id); }
  return id;
}
/** Canonical keys compare JSON values, not insertion order from different transports. */
export function printKey(value: unknown): string {
  return JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}
export function printFingerprint(inputs: {
  identity: unknown; controls: unknown; areas: unknown; tone: unknown;
  grains: Record<string, object | undefined>; spots?: object; labels?: object; edits: unknown; image_edits?: unknown;
}): string {
  return printKey([inputs.identity, inputs.controls, inputs.areas, inputs.tone,
    Object.keys(inputs.grains).sort().map(id => [id, revision(inputs.grains[id])]),
    revision(inputs.spots), revision(inputs.labels), Array.isArray(inputs.edits) ? inputs.edits.map(value => value && typeof value === 'object' ? revision(value) : value) : inputs.edits, inputs.image_edits]);
}

/** A taken entry belongs to the mounted screen; only idle results consume this budget. */
export class PrintLRU<T> {
  private entries = new Map<string, { value: T; bytes: number; owner: number }>();
  private closed = new Set<number>();
  bytes = 0;
  readonly limit: number;
  readonly budget: number;
  private dispose: (value: T) => void;
  constructor(limit = 2, budget = 96 * 1024 * 1024, dispose: (value: T) => void = () => {}) {
    this.limit = limit; this.budget = budget; this.dispose = dispose;
  }
  has(key: string): boolean { return this.entries.has(key); }
  take(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key); this.bytes -= entry.bytes;
    return entry.value;
  }
  put(key: string, owner: number, value: T, bytes: number): boolean {
    this.remove(key);
    if (this.closed.has(owner) || bytes > this.budget || this.limit < 1) { this.dispose(value); return false; }
    this.entries.set(key, { value, bytes, owner }); this.bytes += bytes;
    while (this.entries.size > this.limit || this.bytes > this.budget) this.remove(this.entries.keys().next().value!);
    return true;
  }
  remove(key: string) {
    const e = this.entries.get(key);
    if (e) { this.entries.delete(key); this.bytes -= e.bytes; this.dispose(e.value); }
  }
  /** An in-flight page may finish after a screen has put its paused job here. */
  reweigh(key: string, value: T, bytes: number) {
    const entry = this.entries.get(key);
    if (!entry || entry.value !== value) return;
    this.bytes += bytes - entry.bytes; entry.bytes = bytes;
    if (bytes > this.budget) this.remove(key);
    while (this.bytes > this.budget) this.remove(this.entries.keys().next().value!);
  }
  clearOwner(owner: number, closing = false) {
    if (closing) this.closed.add(owner);
    for (const [key, e] of this.entries) if (e.owner === owner) this.remove(key);
  }
}
export interface PrintControls {
  params: LayoutParams; sheet: SheetParams; style: 'sheets' | 'spots' | 'layout' | 'picklist'; pick?: import('./tims-picklist').PickListOptions; sheetMode: 'grains' | 'whole';
  spotLabels?: import("./core/types.ts").SpotLabelOptions;
  orientation: WholeParams['orientation']; wholeScale: number | 'auto'; grid: boolean; wholeArea: string; spotText: string;
}
export interface PrintEditorState { arrange?: boolean; selections?: StripKey[]; snap?: boolean; selection: StripKey | null; splitting: boolean; axis: 'x' | 'y' }
export interface CachedPrint {
  quality: PrintQuality | null;
  screen: PrintScreen | null;
  fingerprint: string; controls: PrintControls;
  sheets: SheetResult | null; whole: WholeResult | null; result: LayoutResult | null;
  plannedWith?: string;
  automaticPlan: SheetPlan | null; history: StripHistory; savedDrops: DroppedEdit[];
  pageIdx: number; editMode: boolean; editor: PrintEditorState; urls: string[];
  compactEditing?: boolean; modeTouched?: boolean;
}
export const printCache = new PrintLRU<CachedPrint>(2, 96 * 1024 * 1024, entry => {
  entry.quality?.release(); entry.screen?.release();
  for (const url of entry.urls) if (url) revokeScreenPage(url);
});

/** Reconstruct the existing screen contract while sharing unchanged frame strings.
 * The engine keeps complete data for export. This state retains only frames/items. */
export class PrintFrameMerge {
  job = 0;
  private pages: string[] = [];
  private items: NonNullable<SheetResult['items']> = [];
  clear() { this.pages=[]; this.items=[]; this.job=0; }
  accept(value: SheetResult & {page_delta?: boolean;frame_base?:number}): SheetResult {
    if (!value.page_delta) {this.clear(); return value;}
    const partial=(value.pages as unknown[]).some(page=>page===null) || (value.items as unknown[] | undefined)?.some(page=>page===null);
    if (partial && value.frame_base !== undefined && value.frame_base !== this.job) throw new Error('Print frame predecessor changed; make sheets again');
    const merge = <T>(incoming: (T | null)[], previous:T[], name:string):T[] => incoming.map((entry,i)=> {
      if (entry !== null) return entry;
      if (previous[i] === undefined) throw new Error(`Print ${name} delta has no previous sheet ${i+1}; make sheets again`);
      return previous[i];
    });
    // Do not advance either cache if the other half is malformed.
    const pages=merge(value.pages as (string|null)[],this.pages,'page');
    const items=merge((value.items ?? []) as (NonNullable<SheetResult['items']>[number]|null)[],this.items,'items');
    this.pages=pages;this.items=items;this.job=value.job_id ?? 0;
    const {page_delta:_,frame_base:__,...result}=value;
    return {...result,pages,items};
  }
}
