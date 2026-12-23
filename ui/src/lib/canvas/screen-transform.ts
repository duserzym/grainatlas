import type { Affine } from '../image-edits.ts';
import type { View } from './view.ts';

/** A rendered CTM can force layout. Reuse it until either camera or the host
 * bounds change; settling the frozen camera can change browser precision too. */
export function screenTransform(sample: () => Affine | null) {
  let cached: { live: View; rendered: View; bounds: DOMRect; inverse: Affine | null } | undefined;
  return (live: View, rendered: View, bounds: DOMRect): Affine | null => {
    if (cached?.live === live && cached.rendered === rendered && cached.bounds.x === bounds.x && cached.bounds.y === bounds.y && cached.bounds.width === bounds.width && cached.bounds.height === bounds.height && cached.bounds.left === bounds.left && cached.bounds.top === bounds.top) return cached.inverse;
    const inverse = sample();
    cached = inverse ? { live, rendered, bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, left: bounds.left, top: bounds.top } as DOMRect, inverse } : undefined;
    return inverse;
  };
}
