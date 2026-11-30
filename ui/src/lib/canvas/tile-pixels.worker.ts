import type { RawImage } from '../core/core';
import { mapGrey, decodeGrey } from './tile-pixel-data';

self.onmessage = async ({ data }: MessageEvent<{ id: number; raw: RawImage; lut: Uint8Array; bytes?: ArrayBuffer }>) => {
  const { id, raw, lut } = data;
  try {
    if (data.bytes) {
      const decoded = await decodeGrey(data.bytes);
      self.postMessage({ id, raw: decoded }, { transfer: [decoded.data.buffer] });
      return;
    }
    const rgba = new Uint8ClampedArray(raw.w * raw.h * 4);
    mapGrey(raw.data, lut, rgba);
    const bitmap = await createImageBitmap(new ImageData(rgba, raw.w, raw.h));
    self.postMessage({ id, bitmap }, { transfer: [bitmap] });
  } catch (error) {
    self.postMessage({ id, error: String(error) });
  }
};
