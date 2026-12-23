import { afterEach, expect, test, vi } from 'vitest';
import { TileCache, TILE_CONCURRENCY } from './canvas/tiles';
import { mapGrey, decodeGrey } from './canvas/tile-pixel-data';
import { TilePixels } from './canvas/tile-pixels';
import type { RawImage } from './core/core';
import { pixelRevision } from './canvas/pixel-revision';

const raw = (): RawImage => ({ w: 2, h: 2, data: new Uint8Array([0, 90, 180, 255]) });
const bitmap = () => ({ width: 2, height: 2, close: vi.fn() }) as unknown as ImageBitmap;
const tick = () => vi.advanceTimersByTimeAsync(1);
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

test('thousands of tile requests are bounded and obsolete viewport work never reaches the core', async () => {
  vi.useFakeTimers();
  const calls: number[] = [], release: (() => void)[] = [];
  const cache = new TileCache({ pyramidTile: async (_a, _l, col) => {
    calls.push(col); await new Promise<void>(resolve => release.push(resolve)); return raw();
  } }, undefined, undefined, async () => bitmap());
  const tiles = Array.from({ length: 3000 }, (_, col) => ({ area: 'a', level: 0, col, row: 0 }));
  cache.viewport(tiles);
  for (const t of tiles) cache.get(t.area, t.level, t.col, t.row);
  await tick(); await tick(); await tick();
  expect(calls).toEqual([0, 1]);
  expect(cache.memoryReport().active).toBe(TILE_CONCURRENCY);
  cache.viewport([tiles[2999], tiles[2998]]);
  for (const finish of release.splice(0)) finish();
  await tick(); await tick(); await tick();
  expect(calls).toEqual([0, 1, 2999, 2998]);
  expect(cache.memoryReport().queued).toBe(0);
  for (const finish of release.splice(0)) finish();
  await tick(); cache.clear();
});

test('ready protects export tiles from viewport cancellation and shares the load', async () => {
  vi.useFakeTimers();
  const core = { pyramidTile: vi.fn(async () => raw()) }, b = bitmap();
  const cache = new TileCache(core, undefined, undefined, async () => b);
  const ready = cache.ready('a', 0, 0, 0), duplicate = cache.ready('a', 0, 0, 0);
  cache.viewport([]);
  await tick();
  expect(await ready).toBe(b); expect(await duplicate).toBe(b);
  expect(core.pyramidTile).toHaveBeenCalledTimes(1);
  cache.clear(); expect(b.close).toHaveBeenCalledTimes(1);
});

test('LUT changes remap raw tiles without refetch, close stale bitmaps and stay within both budgets', async () => {
  vi.useFakeTimers();
  const core = { pyramidTile: vi.fn(async () => raw()) }, created: ImageBitmap[] = [], values: number[][] = [];
  const cache = new TileCache(core, 16, 4, async (r, lut) => {
    values.push([...r.data].map(v => lut[v])); const b = bitmap(); created.push(b); return b;
  });
  const first = cache.ready('a', 0, 0, 0); await tick(); await first;
  const lut = Uint8Array.from({ length: 256 }, (_, i) => 255-i);
  cache.setLut(lut); lut.fill(0); // Caller mutation must not change a queued conversion.
  const second = cache.ready('a', 0, 0, 0); await tick(); await second;
  expect(core.pyramidTile).toHaveBeenCalledTimes(1);
  expect(values).toEqual([[0, 90, 180, 255], [255, 165, 75, 0]]);
  expect(created[0].close).toHaveBeenCalledTimes(1);
  const third = cache.ready('a', 0, 1, 0); await tick(); await third;
  expect(cache.peek('a', 0, 0, 0)).toBeNull();
  expect(cache.memoryReport()).toMatchObject({ bitmapBytes: 16, rawBytes: 4 });
  cache.clear();
});

test('clearing during decode closes late bitmaps and does not overrun concurrency in the new generation', async () => {
  vi.useFakeTimers();
  let finish!: (b: ImageBitmap) => void;
  const old = bitmap(), current = bitmap();
  const decode = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(current);
  const cache = new TileCache({ pyramidTile: async () => raw() }, undefined, undefined, decode);
  cache.get('a', 0, 0, 0); await tick();
  cache.clear();
  const next = cache.ready('a', 0, 0, 0); await tick();
  finish(old); await tick();
  expect(await next).toBe(current); expect(old.close).toHaveBeenCalledTimes(1);
  expect(cache.peek('a', 0, 0, 0)).toBe(current);
  expect(cache.memoryReport().active).toBe(0);
  cache.clear();
});

test('rejected core/bitmap jobs release the queue; ready reports the missing tile', async () => {
  vi.useFakeTimers();
  const cache = new TileCache({ pyramidTile: async () => { throw new Error('synthetic missing tile'); } }, undefined, undefined, async () => bitmap());
  const result = expect(cache.ready('a', 0, 0, 0)).rejects.toThrow('could not be loaded');
  await tick(); await result;
  expect(cache.memoryReport()).toMatchObject({ active: 0, queued: 0 }); cache.clear();
});

test('worker and fallback LUT bytes match the original conversion for all intensities and chunk boundaries', () => {
  const data = Uint8Array.from({ length: 65539 }, (_, i) => i%256);
  for (const gamma of [1, 0.4, 2.2]) {
    const lut = Uint8Array.from({ length: 256 }, (_, i) => Math.round(255*(i/255)**gamma));
    const full = new Uint8ClampedArray(data.length*4), chunks = new Uint8ClampedArray(full.length);
    mapGrey(data, lut, full);
    for (let i=0; i<data.length; i+=32768) mapGrey(data, lut, chunks, i, Math.min(i+32768, data.length));
    expect(chunks).toEqual(full);
    expect(full).toEqual(Uint8ClampedArray.from({ length: data.length*4 }, (_, i) => i%4 === 3 ? 255 : lut[data[Math.floor(i/4)]]));
  }
});

test('published decode preserves red-channel grey bytes and closes the source bitmap', async () => {
  const source = bitmap();
  vi.stubGlobal('createImageBitmap', vi.fn(async () => source));
  const rgba = new Uint8ClampedArray([12, 22, 33, 255, 78, 98, 110, 255, 145, 156, 167, 255, 255, 0, 0, 255]);
  vi.stubGlobal('OffscreenCanvas', class { width=0; height=0; getContext() { return { drawImage() {}, getImageData() { return { data: rgba }; } }; } });
  expect(await decodeGrey(new ArrayBuffer(1))).toEqual({ w: 2, h: 2, data: new Uint8Array([12, 78, 145, 255]) });
  expect(source.close).toHaveBeenCalledTimes(1);
});

test('tile worker routes concurrent bitmap/decode replies and keeps cached raw buffers attached', async () => {
  const b = bitmap(), original = raw();
  let transfers = -1;
  vi.stubGlobal('Worker', class {
    onmessage!: (event: { data: object }) => void;
    postMessage(data: { id: number; raw?: RawImage }, ...extra: unknown[]) {
      transfers = extra.length;
      queueMicrotask(() => this.onmessage({ data: data.raw ? { id: data.id, bitmap: b } : { id: data.id, raw: original } }));
    }
    terminate() {}
  });
  const pixels = new TilePixels();
  const [mapped, decoded] = await Promise.all([pixels.bitmap(original, Uint8Array.from({ length:256 },(_,i)=>i)), pixels.decode(new ArrayBuffer(1))]);
  expect(mapped).toBe(b); expect(decoded).toBe(original);
  expect(original.data.byteLength).toBe(4); expect(transfers).toBe(0);
});

test('worker startup failure falls back silently, yields between chunks, and uses exact LUT bytes', async () => {
  vi.useFakeTimers();
  let starts = 0;
  vi.stubGlobal('Worker', class { constructor() { starts++; throw new Error('synthetic blocked worker'); } });
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
  const b = bitmap(), create = vi.fn(async (_image: ImageData) => b);
  vi.stubGlobal('createImageBitmap', create);
  const pixels = new TilePixels(), r = { w:256, h:256, data:new Uint8Array(65536).fill(90) };
  const lut = Uint8Array.from({ length:256 },(_,i)=>255-i);
  const pending = pixels.bitmap(r,lut);
  expect(create).not.toHaveBeenCalled();
  await vi.runAllTimersAsync(); expect(await pending).toBe(b);
  const image = create.mock.calls[0][0] as unknown as ImageData;
  expect([...image.data.subarray(0,4)]).toEqual([165,165,165,255]);
  expect([...image.data.subarray(-4)]).toEqual([165,165,165,255]);
  const again=pixels.bitmap(raw(),lut); await vi.runAllTimersAsync(); await again;
  expect(starts).toBe(1);
});

test('worker runtime failure settles every pending job through the portable fallback', async () => {
  const terminate=vi.fn(), b=bitmap();
  vi.stubGlobal('Worker', class {
    onerror!: () => void;
    postMessage() { queueMicrotask(() => this.onerror()); }
    terminate=terminate;
  });
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
  vi.stubGlobal('createImageBitmap', vi.fn(async () => b));
  const pixels=new TilePixels(), lut=Uint8Array.from({length:256},(_,i)=>i);
  expect(await Promise.all([pixels.bitmap(raw(),lut),pixels.bitmap(raw(),lut)])).toEqual([b,b]);
  expect(terminate).toHaveBeenCalledTimes(1);
});

test('fallback retains sharp tiles and atomically swaps the entire visible set at the latest tone', async () => {
  vi.useFakeTimers();
  const old = [bitmap(), bitmap()], replacements: ImageBitmap[] = [], releases: (() => void)[] = [];
  let maps = 0;
  const core = { pyramidTile: vi.fn(async () => raw()) };
  const cache = new TileCache(core, 32, 8, async () => {
    if (maps < 2) return old[maps++];
    maps++;
    const b = bitmap(); replacements.push(b);
    await new Promise<void>(resolve => releases.push(resolve)); return b;
  });
  cache.atomic = true;
  const visible = [0, 1].map(col => ({ area: 'a', level: 0, col, row: 0 }));
  cache.viewport(visible);
  const first = visible.map(t => cache.ready(t.area, t.level, t.col, t.row));
  await tick(); await tick(); await Promise.all(first);
  cache.setLut(Uint8Array.from({ length: 256 }, (_, i) => 255-i));
  const current = visible.map(t => cache.ready(t.area, t.level, t.col, t.row));
  await tick(); await tick();
  releases.shift()!(); await tick();
  cache.commitDisplay(visible.every(t => !!cache.peek(t.area, t.level, t.col, t.row)));
  expect(cache.hasPrevious).toBe(true);
  expect(visible.map(t => cache.peekPrevious(t.area, t.level, t.col, t.row))).toEqual(old);
  old.forEach(b => expect(b.close).not.toHaveBeenCalled());
  // An intermediate partially completed tone must never become the retained frame.
  const latest = Uint8Array.from({ length: 256 }, (_, i) => Math.min(255,i+20));
  cache.setLut(latest);
  cache.get('a',0,0,0); await tick();
  expect(cache.peekPrevious('a',0,0,0)).toBe(old[0]);
  for (const release of releases.splice(0)) release();
  await tick();
  for (const release of releases.splice(0)) release();
  await tick(); await Promise.all(current);
  expect(cache.peek('a',0,0,0)).not.toBeNull(); expect(cache.peek('a',0,1,0)).not.toBeNull();
  cache.commitDisplay(true);
  expect(cache.hasPrevious).toBe(false);
  old.forEach(b => expect(b.close).toHaveBeenCalledOnce());
  expect(core.pyramidTile).toHaveBeenCalledTimes(2);
  expect(cache.memoryReport().retainedBitmapBytes).toBe(0);
  cache.clear();
});

for (const rawOnly of [false,true]) test(`pixel revisions keep the last displayed generation until every replacement arrives (${rawOnly?'GL':'2D'})`, async () => {
  vi.useFakeTimers();
  let generation = 0;
  const cache = new TileCache({ pyramidTile: async () => ({...raw(), data:new Uint8Array([generation,0,0,0])}) }, 32, 8, async () => bitmap());
  cache.atomic = true; cache.rawOnly = rawOnly;
  const load = async () => { cache.get('a',0,0,0); await tick(); };
  await load();
  const displayed = rawOnly ? cache.peekRaw('a',0,0,0) : cache.peek('a',0,0,0);
  for (generation = 1; generation <= 3; generation++) {
    cache.invalidatePixels(); await load(); cache.commitDisplay(false);
    expect(cache.peekPrevious('a',0,0,0)).toBe(displayed);
    const memory = cache.memoryReport();
    expect(memory.rawBytes + memory.retainedRawBytes).toBeLessThanOrEqual(16);
    expect(memory.bitmapBytes + memory.retainedBitmapBytes).toBeLessThanOrEqual(64);
  }
  cache.commitDisplay(true); expect(cache.hasPrevious).toBe(false);
  if (rawOnly) expect(cache.peekRaw('a',0,0,0)!.data[0]).toBe(3);
  cache.clear();
});

test('interactive CPU tone publishes completed obsolete work during continuous input and refines to exact latest bytes', async () => {
  vi.useFakeTimers();
  const releases: (() => void)[] = [], mapped: number[][] = [];
  const created: ImageBitmap[] = [];
  let initial = true;
  const core = { pyramidTile: vi.fn(async () => raw()) };
  const cache = new TileCache(core, 32, 8, async (r,lut) => {
    mapped.push([...r.data].map(v=>lut[v]));
    const b = bitmap(); created.push(b);
    if (!initial) await new Promise<void>(resolve=>releases.push(resolve));
    return b;
  });
  cache.atomic = cache.progressive = true;
  const first = cache.ready('a',0,0,0); await tick(); await first; initial = false;
  cache.setLut(Uint8Array.from({length:256},(_,i)=>255-i));
  cache.get('a',0,0,0); await tick();
  // Change tone while the first CPU job is running, then complete it.
  const latest = Uint8Array.from({length:256},(_,i)=>Math.min(255,i+20));
  cache.setLut(latest);releases.shift()!();await tick();
  expect(cache.peekPrevious('a',0,0,0)).toBe(created[1]);
  expect(cache.peek('a',0,0,0)).toBeNull();
  expect(core.pyramidTile).toHaveBeenCalledTimes(1);
  expect(mapped).toEqual([[0,90,180,255],[255,165,75,0],[20,110,200,255]]);
  releases.shift()!();await tick();
  expect(cache.peek('a',0,0,0)).toBe(created[2]);
  cache.commitDisplay(true);expect(cache.hasPrevious).toBe(false);
  expect(created[1].close).toHaveBeenCalledOnce();
  cache.clear();expect(created[2].close).toHaveBeenCalledOnce();
});

test('progressive tones across areas retain at most one budget of fallback bitmaps', async () => {
  vi.useFakeTimers();
  const created: ImageBitmap[] = [];
  const cache = new TileCache({ pyramidTile: async () => raw() }, 32, 8, async () => {
    const b = bitmap(); created.push(b); return b;
  });
  cache.atomic = cache.progressive = true;
  for (let i = 0; i < 100; i++) {
    cache.setLut(new Uint8Array(256).fill(i));
    const next = cache.ready(`area-${i % 6}`, 0, i, 0);
    await tick(); await next;
    const m = cache.memoryReport();
    expect(m.retainedBitmapBytes).toBeLessThanOrEqual(32);
    expect(m.bitmapBytes).toBeLessThanOrEqual(32);
    expect(m.rawBytes).toBeLessThanOrEqual(8);
  }
  cache.clear();
  for (const b of created) expect(b.close).toHaveBeenCalledOnce();
});

test('six area switches reuse exact cached tiles and pixel revisions still discard stale pixels', async () => {
  vi.useFakeTimers();
  const core = { pyramidTile: vi.fn(async () => raw()) }, cache = new TileCache(core, 1024, 1024, async () => bitmap());
  const revision = pixelRevision(), displayed = new Map<string, ImageBitmap>();
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < 6; i++) {
    const area = `area-${i}`; expect(revision(area, 0)).toBeNull();
    const promise = cache.ready(area, 0, 0, 0); await tick(); const image = await promise;
    if (pass) expect(image).toBe(displayed.get(area)); else displayed.set(area, image);
  }
  expect(core.pyramidTile).toHaveBeenCalledTimes(6);
  expect(revision('area-5', 1)).toBe('invalidate'); cache.invalidatePixels();
  const refreshed = cache.ready('area-5', 0, 0, 0); await tick();
  expect(await refreshed).not.toBe(displayed.get('area-5')); expect(core.pyramidTile).toHaveBeenCalledTimes(7);
  expect(revision('area-0', 2)).toBe('clear'); cache.clear();
  expect(cache.peek('area-5', 0, 0, 0)).toBeNull();
});
