import { matrix, type View } from './view';
import type { Affine } from '../image-edits';

/** A viewport-clipped surface around world geometry, including screen-space strokes. */
export function previewWindow(view: View, bounds: readonly number[], umPerPx: number, padding = 8) {
  const axes = matrix(view).map(n => n / umPerPx) as Affine;
  // Translation is in screen pixels, unlike the linear micrometre axes.
  const camera = matrix(view);
  axes[4] = camera[4]; axes[5] = camera[5];
  const corners = [[bounds[0], bounds[1]], [bounds[2], bounds[1]], [bounds[0], bounds[3]], [bounds[2], bounds[3]]]
    .map(([x, y]) => [axes[0] * x + axes[2] * y + axes[4], axes[1] * x + axes[3] * y + axes[5]]);
  const left = Math.max(0, Math.min(view.w, Math.floor(Math.min(...corners.map(p => p[0])) - padding)));
  const top = Math.max(0, Math.min(view.h, Math.floor(Math.min(...corners.map(p => p[1])) - padding)));
  const right = Math.max(left, Math.min(view.w, Math.ceil(Math.max(...corners.map(p => p[0])) + padding)));
  const bottom = Math.max(top, Math.min(view.h, Math.ceil(Math.max(...corners.map(p => p[1])) + padding)));
  axes[4] -= left; axes[5] -= top;
  return { left, top, width: right - left, height: bottom - top, axes };
}
