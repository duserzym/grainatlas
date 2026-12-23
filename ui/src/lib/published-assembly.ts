/** Worker-only, exact red-channel assembly. At most 64 compressed tiles and
 * eight bitmaps are in flight, with one full-size area buffer. */
import { ImageCache } from './tile-cache.ts';
export interface PublishedArea { id: string; path: string; w: number; h: number; level?: number; sha256?: string | null; tileHashes?: string[]; reused?: boolean }
const assembledCache = new ImageCache();

/** Published level-zero tile hashes identify actual images. mosaic_sha256 is a
 * raw recipe hash and can remain unchanged when publishing a tone overlay. */
async function assemblyKey(area: PublishedArea, tile: number): Promise<string | undefined> {
  const count = Math.ceil(area.w / tile) * Math.ceil(area.h / tile);
  if (area.tileHashes?.length !== count || !area.tileHashes.every(hash => /^[a-f0-9]{64}$/i.test(hash))) return undefined;
  const identity = JSON.stringify(['red-channel-v1', area.w, area.h, tile, area.level ?? 0, area.tileHashes]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

/** Same capped disposable store as compressed tiles; no second JS mount. */
export async function assemblePublishedAreas(
  areas: PublishedArea[], tile: number,
  read: (path: string) => Promise<ArrayBuffer>,
  ready: (area: PublishedArea, pixels: Uint8Array) => Promise<void>,
  controller: AbortController,
  cache: ImageCache = assembledCache,
): Promise<void> {
  try {
    if (areas.every(area => !area.tileHashes)) {
      await assembleTiles(areas, tile, read, ready, controller);
    } else for (const area of areas) {
      controller.signal.throwIfAborted();
      const key = await assemblyKey(area, tile);
      const cached = key ? await cache.getAssembly(key) : undefined;
      controller.signal.throwIfAborted();
      if (cached && cached.byteLength === area.w * area.h) {
        await ready({ ...area, reused: true }, new Uint8Array(cached));
      } else {
        // Each subassembly has its own failure controller; a successful area must
        // not cancel the following area or the host's request acknowledgements.
        const local = new AbortController();
        const cancel = () => local.abort(controller.signal.reason);
        controller.signal.addEventListener('abort', cancel, { once: true });
        try {
          await assembleTiles([area], tile, read, async (area, pixels, verified) => {
            if (key && verified) await cache.putAssembly(key, pixels.buffer as ArrayBuffer);
            controller.signal.throwIfAborted();
            await ready(area, pixels);
          }, local);
        } finally { controller.signal.removeEventListener('abort', cancel); }
      }
    }
  } finally {
    // Finish cache writes before the host acknowledges cancellation/sign-out.
    await cache.flush();
  }
}
async function assembleTiles(
  areas: PublishedArea[], tile: number,
  read: (path: string) => Promise<ArrayBuffer>,
  ready: (area: PublishedArea, pixels: Uint8Array, verified: boolean) => Promise<void>,
  controller: AbortController,
): Promise<void> {
  const unverified = new Set<PublishedArea>();
  const check = () => controller.signal.throwIfAborted();
  const tiles = areas.flatMap(area => Array.from({ length: Math.ceil(area.w / tile) * Math.ceil(area.h / tile) }, (_, i) => {
    const x = i % Math.ceil(area.w / tile), y = Math.floor(i / Math.ceil(area.w / tile));
    return { area, x, y, hash: area.tileHashes?.[i], path: `${area.path}/${area.level ?? 0}/${x}_${y}.webp` };
  }));
  const ahead = new Map<number, Promise<{ bytes: ArrayBuffer } | { error: unknown }>>();
  const decoded = new Map<number, Promise<{ bmp: ImageBitmap } | { error: unknown }>>();
  let index = 0, nextFetch = 0, fetching = 0, nextDecode = 0;
  let failure: unknown;
  function fetchAhead() {
    while (!controller.signal.aborted && fetching < 16 && nextFetch < Math.min(tiles.length, index + 64)) startFetch(nextFetch++);
  }
  function startFetch(index: number) {
    fetching++;
    ahead.set(index, (async () => {
      try {
        check();
        const bytes = await read(tiles[index].path);
        const expected = tiles[index].hash;
        if (expected) {
          const digest = await crypto.subtle.digest('SHA-256', bytes);
          const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
          if (actual !== expected.toLowerCase()) unverified.add(tiles[index].area);
        } else unverified.add(tiles[index].area);
        check();
        return { bytes };
      } catch (error) {
        failure ??= error;
        controller.abort(error);
        return { error };
      } finally {
        fetching--;
        fetchAhead();
      }
    })());
  }
  function decodeAhead() {
    // At most eight bitmaps are decoding or waiting for the ordered copy.
    while (!controller.signal.aborted && nextDecode < Math.min(tiles.length, index + 8)) {
      const at = nextDecode++;
      decoded.set(at, (async () => {
        let bmp: ImageBitmap | undefined;
        try {
          const result = await ahead.get(at)!;
          ahead.delete(at);
          if ('error' in result) throw failure ?? result.error;
          check();
          bmp = await createImageBitmap(new Blob([result.bytes], { type: 'image/webp' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
          check();
          return { bmp };
        } catch (error) {
          bmp?.close();
          failure ??= error;
          controller.abort(error);
          return { error };
        }
      })());
    }
  }
  try {
    check();
    fetchAhead();
    decodeAhead();
    const canvas = new OffscreenCanvas(tile, tile);
    canvas.width = canvas.height = tile;
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
    for (const area of areas) {
      check();
      const pixels = new Uint8Array(area.w * area.h);
      while (index < tiles.length && tiles[index].area === area) {
        const { x, y } = tiles[index];
        const result = await untilStopped(decoded.get(index)!, controller.signal);
        decoded.delete(index);
        if ('error' in result) throw failure ?? result.error;
        const { bmp } = result;
        try {
          check();
          const w = Math.min(tile, area.w - x * tile), h = Math.min(tile, area.h - y * tile);
          if (bmp.width !== w || bmp.height !== h) throw new Error('Published tile dimensions do not match atlas.json.');
          ctx.clearRect(0, 0, tile, tile);
          ctx.drawImage(bmp, 0, 0);
          const rgba = ctx.getImageData(0, 0, w, h).data;
          for (let yy = 0; yy < h; yy++) {
            let dest = (y * tile + yy) * area.w + x * tile;
            const end = (yy + 1) * w * 4;
            for (let src = yy * w * 4; src < end; src += 4) pixels[dest++] = rgba[src];
          }
        } finally { bmp.close(); }
        index++;
        fetchAhead();
        decodeAhead();
      }
      check();
      await ready(area, pixels, !unverified.has(area));
    }
  } catch (error) {
    throw failure ?? error;
  } finally {
    controller.abort(new DOMException('Assembly finished', 'AbortError'));
    await Promise.all([
      ...ahead.values(),
      ...Array.from(decoded.values(), async pending => {
        const result = await pending;
        if ('bmp' in result) result.bmp.close();
      }),
    ]);
  }
}

function untilStopped<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}
