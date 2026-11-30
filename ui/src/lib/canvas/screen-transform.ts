import type { Affine } from '../image-edits.ts';
import type { View } from './view.ts';

/** A rendered CTM can force layout. Reuse it until either camera or the host
 * bounds change; settling the frozen camera can change browser precision too. */
export function screenTransform(sample: () => Affine | null) {
  let cached: { live: View; rendered: View; bounds: DOMRect; inverse: Affine | null } | undefined;
  return (live: View, rendered: View, bounds: DOMRect): Affine | null => {
    if (cached?.live === live && cached.rendered === rendered && cached.bounds === bounds) return cached.inverse;
    const inverse = sample();
    cached = inverse ? { live, rendered, bounds, inverse } : undefined;
    return inverse;
  };
}
