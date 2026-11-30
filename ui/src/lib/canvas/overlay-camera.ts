import { composeAffine, inverseAffine, type Affine } from '../image-edits.ts';
import { matrix, type View } from './view.ts';

/** Transform a frozen screen-space overlay into the current camera. Geometry,
 * label axes and screen-sized decorations refresh once input has been idle. */
export function overlayDelta(current: View, rendered: View): Affine {
  return composeAffine(matrix(current), inverseAffine(matrix(rendered)));
}

export const OVERLAY_SETTLE_MS = 160;
// Fixed CSS-pixel overscan: at 1440 × 900 each surface is at most
// 2464 × 1924 px (18.1 MiB RGBA at DPR1, 72.3 MiB at DPR2), independent of
// mosaic size. Refresh at the coverage boundary so long pans and large
// zoom-outs never hide visible geometry. The underlying image draws live.
export const OVERLAY_MARGIN = 512;

/** Whether the bounded overscan layer still covers the viewport.
 * Check in the frozen layer's coordinates, including arbitrary view rotation. */
export function overlayCovered(current: View, rendered: View): boolean {
  const inverse = inverseAffine(overlayDelta(current, rendered));
  return [[0, 0], [current.w, 0], [0, current.h], [current.w, current.h]].every(([x, y]) => {
    const sx = inverse[0] * x + inverse[2] * y + inverse[4];
    const sy = inverse[1] * x + inverse[3] * y + inverse[5];
    return sx >= -OVERLAY_MARGIN && sy >= -OVERLAY_MARGIN
      && sx <= rendered.w + OVERLAY_MARGIN && sy <= rendered.h + OVERLAY_MARGIN;
  });
}

/** No mosaic-sized bitmap or duplicated geometry: the browser composites
 * viewport-bounded paint roots containing the existing SVG geometry. */
export function overlayCamera(options: {
  read(): View;
  publish(view: View): void;
  render(view: View, moving: boolean): void;
  delay?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  cancel?: (timer: ReturnType<typeof setTimeout>) => void;
}) {
  const delay = options.delay ?? setTimeout, cancel = options.cancel ?? clearTimeout;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let moving = false, disposed = false, held = false;
  let rendered: View | undefined;
  function schedule() {
    if (timer !== undefined) cancel(timer);
    timer = undefined;
    if (!disposed && moving && !held) timer = delay(settle, OVERLAY_SETTLE_MS);
  }
  function settle() {
    if (timer !== undefined) cancel(timer);
    timer = undefined;
    if (disposed || !moving) return;
    moving = false;
    rendered = options.read();
    options.render(rendered, false);
  }
  return {
    // Pointer drags and native pinches have an explicit lifetime. A pause while
    // still holding them must not rebuild the overlay; wheels use idle instead.
    hold(active: boolean) {
      if (disposed) return;
      held = active;
      schedule();
    },
    move(view: View) {
      if (disposed) return;
      if (!moving) {
        moving = true;
        rendered = options.read();
        options.render(rendered, true);
      }
      // Preserve cached paint for ordinary input, but never trade visible
      // geometry for compositor reuse when a gesture exhausts the overscan.
      if (!overlayCovered(view, rendered!)) {
        rendered = view;
        options.render(view, true);
      }
      options.publish(view);
      schedule();
    },
    settle,
    immediate(view: View) {
      if (disposed) return;
      if (timer !== undefined) cancel(timer);
      timer = undefined;
      moving = false;
      rendered = view;
      options.publish(view);
      options.render(view, false);
    },
    dispose() {
      disposed = true;
      if (timer !== undefined) cancel(timer);
      timer = undefined;
    },
  };
}
