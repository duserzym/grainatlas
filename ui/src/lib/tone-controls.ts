import type { ToneParams } from './core/types.ts';
export const DISPLAY_DEFAULTS = { black: 0, white: 1, gamma: 1, exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, invert: false };
export type ToneSlider = 'exposure' | 'contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks';
export const identityLut = () => Uint8Array.from({ length: 256 }, (_, i) => i);
export function midpoint(black: number, white: number, gamma: number) {
  return black + (white - black) * 0.5 ** gamma;
}
export function midpointGamma(position: number, black: number, white: number) {
  return Math.max(0.1, Math.min(5, Math.log(Math.max(1e-6, Math.min(1 - 1e-6, (position - black) / Math.max(1e-4, white - black)))) / Math.log(0.5)));
}
export function remapBins(bins: ArrayLike<number> | null, lut: Uint8Array): Float64Array {
  const out = new Float64Array(256);
  if (bins)
    for (let i = 0; i < 256; i++)
      out[lut[i]] += bins[i] ?? 0;
  return out;
}
export function clipping(bins: ArrayLike<number> | null, lut: Uint8Array) {
  const h = remapBins(bins, lut), total = h.reduce((a, b) => a + b, 0);
  return { black: total ? h[0] / total * 100 : 0, white: total ? h[255] / total * 100 : 0 };
}
export function normalizedTone(tone: ToneParams): ToneParams {
  return { ...DISPLAY_DEFAULTS, ...tone };
}
/** Separate the point curve from the expensive base operations. */
export function baseTone(tone: ToneParams) {
  const out = { ...tone };
  for (const key of Object.keys(DISPLAY_DEFAULTS))
    delete out[key as keyof ToneParams];
  delete out.extended_range;
  return out;
}

/** Range limits change the controls, never the interpretation of saved values. */
export function sliderRange(key: ToneSlider) {
  return key === 'exposure' ? { min: -6, max: 6, step: .01 }
    : { min: -100, max: key === 'contrast' ? 300 : 100, step: 1 };
}
