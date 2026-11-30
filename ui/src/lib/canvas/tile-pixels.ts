import type { RawImage } from '../core/core';

import { mapGrey, decodeGrey } from './tile-pixel-data';

type Reply = { id: number; bitmap?: ImageBitmap; raw?: RawImage; error?: string };

/** One shared worker; the viewer bounds work through TileCache.
 * Raw cache buffers are cloned, never detached. Older WebKit/blocked workers
 * use the same bytes with a task boundary every 32K pixels. */
export class TilePixels {
  private worker: Worker | null = null;
  private failed = false;
  private serial = 0;
  private pending = new Map<number, { resolve: (b: ImageBitmap | RawImage) => void; reject: (e: Error) => void }>();

  private disableWorker() {
    this.failed = true;
    this.worker?.terminate();
    this.worker = null;
    for (const request of this.pending.values()) request.reject(new Error('Tile worker unavailable'));
    this.pending.clear();
  }

  private getWorker() {
    if (this.worker || this.failed) return this.worker;
    try {
      if (typeof Worker === 'undefined') return null;
      const worker = new Worker(new URL('./tile-pixels.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        const request = this.pending.get(data.id);
        this.pending.delete(data.id);
        if (!request) { data.bitmap?.close(); return; }
        if (data.bitmap || data.raw) request.resolve(data.bitmap ?? data.raw!);
        else request.reject(new Error(data.error ?? 'Tile conversion failed'));
      };
      worker.onerror = () => this.disableWorker();
      this.worker = worker;
    } catch { this.failed = true; }
    return this.worker;
  }

  private request(worker: Worker, payload: object) {
    return new Promise<ImageBitmap | RawImage>((resolve, reject) => {
      const id = this.serial++;
      this.pending.set(id, { resolve, reject });
      try { worker.postMessage({ id, ...payload }); }
      catch (error) { this.pending.delete(id); reject(error); }
    });
  }

  async decode(bytes: ArrayBuffer): Promise<RawImage> {
    const worker = this.getWorker();
    if (worker) {
      try { return await this.request(worker, { bytes }) as RawImage; }
      catch { this.disableWorker(); }
    }
    return decodeGrey(bytes);
  }

  async bitmap(raw: RawImage, lut: Uint8Array): Promise<ImageBitmap> {
    const worker = this.getWorker();
    if (worker) {
      try {
        return await this.request(worker, { raw, lut }) as ImageBitmap;
      } catch { this.disableWorker(); }
    }
    const rgba = new Uint8ClampedArray(raw.w * raw.h * 4);
    for (let start = 0; start < raw.data.length; start += 32768) {
      mapGrey(raw.data, lut, rgba, start, Math.min(raw.data.length, start + 32768));
      if (start + 32768 < raw.data.length) await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
    return createImageBitmap(new ImageData(rgba, raw.w, raw.h));
  }
}

const pixels = new TilePixels();
export const tileBitmap = (raw: RawImage, lut: Uint8Array) => pixels.bitmap(raw, lut);
export const decodeTile = (bytes: ArrayBuffer) => pixels.decode(bytes);
