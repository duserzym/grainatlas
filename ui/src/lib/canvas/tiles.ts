// Pyramid tile cache: raw grey tiles from the core, display bitmaps with the
// black / white / gamma LUT applied. LUT changes re-map cached raw tiles
// without another trip to the core. Viewer revisions retain one bounded old
// generation until the visible replacement set is ready. Late work from a
// cleared pixel generation is dropped when it lands.

import type { Core, RawImage } from '../core/core';
import { tileBitmap } from './tile-pixels';
import { timedAsync } from '../sync-perf';

export const BITMAP_BUDGET = 96 * 1024 * 1024;
export const RAW_BUDGET = 32 * 1024 * 1024;
export const TILE_CONCURRENCY = 2;
export type Tile = { area: string; level: number; col: number; row: number };
const keyOf = (t: Tile) => `${t.area}/${t.level}/${t.col}/${t.row}`;
type Job = { tile: Tile; finish: () => void; required: boolean };

export class TileCache {
  private raw = new Map<string, RawImage>();
  private bmp = new Map<string, ImageBitmap>();
  private inflight = new Map<string, Promise<void>>();
  private queued = new Map<string, Job>();
  private active = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private priority = new Map<string, number>();
  private lut: Uint8Array = identity();
  private lutKey = 'id';
  private gen = 0;
  private bitmapBytes = 0;
  private rawBytes = 0;
  rawOnly = false;
  /** Viewer transactions retain one bounded displayed generation until every
   * visible replacement is ready. Export caches keep their immediate semantics. */
  atomic = false;
  /** Interactive viewers may show completed CPU mappings while refining. */
  progressive = false;
  private previous: { raw: Map<string, RawImage>; bmp: Map<string, ImageBitmap> } | null = null;
  get hasPrevious() { return this.previous !== null; }

  private retainDisplay() {
    if (!this.previous) this.previous = { raw: new Map(this.raw), bmp: this.bmp };
    else if (!this.progressive) for (const b of this.bmp.values()) b.close();
    else for (const [key, b] of this.bmp) {
      this.retainBitmap(key, b);
    }
    this.bmp = new Map(); this.bitmapBytes = 0;
  }

  private retainBitmap(key: string, bitmap: ImageBitmap) {
    const images = this.previous!.bmp;
    images.get(key)?.close();
    images.delete(key); images.set(key, bitmap);
    let bytes = [...images.values()].reduce((sum, b) => sum + b.width * b.height * 4, 0);
    while (bytes > this.bitmapBudget) {
      const first = images.keys().next().value!;
      const old = images.get(first)!;
      bytes -= old.width * old.height * 4;
      old.close(); images.delete(first);
    }
  }

  commitDisplay(ready: boolean) {
    if (!ready || !this.previous) return;
    for (const b of this.previous.bmp.values()) b.close();
    this.previous = null;
  }

  peekPrevious(area: string, level: number, col: number, row: number) {
    const key = `${area}/${level}/${col}/${row}`;
    if (!this.rawOnly) return this.previous?.bmp.get(key) ?? null;
    const r = this.previous?.raw.get(key);
    return r ? Object.assign(r, { width: r.w, height: r.h }) : null;
  }

  /** New mosaic pixels, unlike a LUT change, need a fresh raw generation. */
  invalidatePixels() {
    this.retainDisplay();
    const previous = this.previous;
    this.previous = null;
    this.clear();
    this.previous = previous;
  }
  onLoad: () => void = () => {};

  private core: Pick<Core, 'pyramidTile'>;
  private bitmapBudget: number;
  private rawBudget: number;

  constructor(core: Pick<Core, 'pyramidTile'>, bitmapBudget = BITMAP_BUDGET, rawBudget = RAW_BUDGET,
    private bitmap = tileBitmap) {
    this.core = core;
    this.bitmapBudget = bitmapBudget;
    this.rawBudget = rawBudget;
  }

  memoryReport() {
    return { bitmapBytes: this.bitmapBytes, rawBytes: this.rawBytes,
      retainedBitmapBytes: [...(this.previous?.bmp.values() ?? [])].reduce((n, b) => n + b.width * b.height * 4, 0),
      retainedRawBytes: [...(this.previous?.raw.values() ?? [])].reduce((n, r) => n + r.w * r.h, 0), active: this.active, queued: this.queued.size };
  }

  /** Latest viewport, centre first. Drop obsolete queued work before starting
   * another core/decode task; already running work remains bounded to two. */
  viewport(tiles: Tile[]) {
    this.priority = new Map(tiles.map((tile, i) => [keyOf(tile), i]));
    for (const [key, job] of this.queued) if (!job.required && !this.priority.has(key)) {
      this.queued.delete(key);
      this.inflight.delete(key);
      job.finish();
    }
  }

  /** Only use already cached tiles for coarser-level fallback. Never request a level here. */
  peek(area: string, level: number, col: number, row: number): ImageBitmap | null {
    const k = `${area}/${level}/${col}/${row}`;
    const b = this.bmp.get(k);
    if (!b) return null;
    this.bmp.delete(k);
    this.bmp.set(k, b);
    const r = this.raw.get(k);
    if (r) { this.raw.delete(k); this.raw.set(k, r); }
    return b;
  }

  setLut(lut: Uint8Array) {
    const key = Array.from(lut.subarray(0, 256)).join(',');
    if (key === this.lutKey) return;
    this.lut = lut.slice();
    this.lutKey = key;
    if (!this.rawOnly) {
      if (this.atomic) this.retainDisplay();
      else {
        for (const b of this.bmp.values()) b.close();
        this.bmp.clear(); this.bitmapBytes = 0;
      }
      this.onLoad();
    }
  }

  clear() {
    this.commitDisplay(true);
    this.gen++;
    for (const b of this.bmp.values()) b.close();
    this.bmp.clear();
    this.bitmapBytes = 0;
    this.raw.clear();
    this.rawBytes = 0;
    for (const job of this.queued.values()) job.finish();
    this.queued.clear();
    this.priority.clear();
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.inflight.clear();
  }

  get(area: string, level: number, col: number, row: number): ImageBitmap | null {
    const k = `${area}/${level}/${col}/${row}`;
    const b = this.peek(area, level, col, row);
    if (b) return b;
    if (!this.inflight.has(k)) {
      let finish!: () => void;
      const p = new Promise<void>(resolve => { finish = resolve; });
      this.inflight.set(k, p);
      this.queued.set(k, { tile: { area, level, col, row }, finish, required: false });
      this.pump();
    }
    return null;
  }

  peekRaw(area:string,level:number,col:number,row:number) {
    const key=`${area}/${level}/${col}/${row}`,raw=this.raw.get(key);
    if(!raw)return null;
    this.raw.delete(key);this.raw.set(key,raw);
    const tile = raw as RawImage & { width: number; height: number };
    tile.width = raw.w; tile.height = raw.h;
    return tile;
  }
  getRaw(area:string,level:number,col:number,row:number) {
    const raw=this.peekRaw(area,level,col,row);
    if(!raw)this.get(area,level,col,row);
    return raw;
  }

  /** Export callers await the same tile loader and display LUT as the viewer. */
  async ready(area: string, level: number, col: number, row: number): Promise<ImageBitmap> {
    const bitmap = this.get(area, level, col, row);
    if (bitmap) return bitmap;
    const key = `${area}/${level}/${col}/${row}`;
    const job = this.queued.get(key);
    if (job) job.required = true;
    await this.inflight.get(key);
    const loaded = this.peek(area, level, col, row);
    if (!loaded) throw new Error(`Image tile ${area}/${level}/${col}/${row} could not be loaded`);
    return loaded;
  }

  private pump() {
    if (this.timer !== null || this.active >= TILE_CONCURRENCY || !this.queued.size) return;
    // Task boundaries also let WebKit deliver input between completed tiles.
    this.timer = setTimeout(() => {
      this.timer = null;
      const next = [...this.queued].sort(([a, x], [b, y]) =>
        (x.required ? -1 : this.priority.get(a) ?? Infinity) - (y.required ? -1 : this.priority.get(b) ?? Infinity))[0];
      if (!next) return;
      const [key, job] = next, pending = this.inflight.get(key);
      this.queued.delete(key);
      this.active++;
      const { area, level, col, row } = job.tile;
      void this.load(key, area, level, col, row).catch(() => {}).finally(() => {
        this.active--;
        if (this.inflight.get(key) === pending) this.inflight.delete(key);
        job.finish();
        this.pump();
      });
      this.pump();
    }, 0);
  }

  private async load(k: string, area: string, level: number, col: number, row: number) {
    const gen = this.gen;
    let r = this.raw.get(k);
    if (!r) {
      try {
        r = await timedAsync('tile-core', () => this.core.pyramidTile(area, level, col, row));
      } catch {
        return;
      }
      if (gen !== this.gen) return;
      this.rawBytes += r.w * r.h;
      this.raw.set(k, r);
      while (this.rawBytes > this.rawBudget) {
        const first = this.raw.keys().next().value!;
        const old = this.raw.get(first)!;
        this.rawBytes -= old.w * old.h;
        this.raw.delete(first);
      }
    }
    if (this.raw.has(k)) { this.raw.delete(k); this.raw.set(k, r); }
    if(this.rawOnly){this.onLoad();return;}
    // Coalesce all updates arriving during the fetch/task boundary.
    const raw = r;
    let bmp:ImageBitmap;
    // One mapping in flight per tile. Intermediate LUTs are never queued:
    // after completion only the newest requested curve is mapped.
    for(;;){
      const lut=this.lut;
      bmp=await timedAsync('tile-bitmap',()=>this.bitmap(raw,lut));
      if(gen!==this.gen){bmp.close();return;}
      if(lut===this.lut)break;
      // A completed CPU mapping is useful immediately during a continuous
      // slider gesture. Keep it as a bounded fallback, then refine to the
      // newest LUT. Never publish an obsolete mapping as the final generation.
      if (this.atomic && this.progressive && this.previous) {
        this.retainBitmap(k, bmp);
        this.onLoad();
      } else bmp.close();
    }
    this.bmp.set(k, bmp);
    this.bitmapBytes += bmp.width * bmp.height * 4;
    while (this.bitmapBytes > this.bitmapBudget) {
      const first = this.bmp.keys().next().value!;
      const old = this.bmp.get(first)!;
      this.bitmapBytes -= old.width * old.height * 4;
      old.close();
      this.bmp.delete(first);
    }
    this.onLoad();
  }
}

function identity(): Uint8Array {
  const a = new Uint8Array(256);
  for (let i = 0; i < 256; i++) a[i] = i;
  return a;
}
