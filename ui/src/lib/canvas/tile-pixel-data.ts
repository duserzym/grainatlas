import type { RawImage } from '../core/core';

/** Exact grey/LUT conversion, shared with the worker and its portable fallback. */
export function mapGrey(data: Uint8Array, lut: Uint8Array, rgba: Uint8ClampedArray, start = 0, end = data.length) {
  for (let i = start, j = start * 4; i < end; i++, j += 4) {
    rgba[j] = rgba[j + 1] = rgba[j + 2] = lut[data[i]];
    rgba[j + 3] = 255;
  }
}

/** Preserve the published tile's red-channel grey conversion exactly. */
export async function decodeGrey(bytes: ArrayBuffer): Promise<RawImage> {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }));
  try {
    const w = bitmap.width, h = bitmap.height;
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (!ctx) throw new Error('Image tile canvas is unavailable');
    ctx.drawImage(bitmap, 0, 0);
    const rgba = ctx.getImageData(0, 0, w, h).data, data = new Uint8Array(w * h);
    for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = rgba[j];
    return { w, h, data };
  } finally { bitmap.close(); }
}
