import { frameView } from './frame-view.ts';
import { zoomAt, type View } from './view.ts';
import { timed } from '../sync-perf.ts';

export const ZOOM_DURATION_MS = 120;

/** Discrete commands and native gestures share one camera publication/paint path. */
export function animatedView(read: () => View, publish: (view: View) => void, options: {
  request?: typeof requestAnimationFrame;
  cancel?: typeof cancelAnimationFrame;
  now?: () => number;
  reducedMotion?: () => boolean;
  onanimating?: (active: boolean) => void;
} = {}) {
  const request = options.request ?? requestAnimationFrame, cancel = options.cancel ?? cancelAnimationFrame;
  const now = options.now ?? (() => performance.now());
  const reduced = options.reducedMotion ?? (() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  const frame = frameView(read, publish, request, cancel);
  let raf: number | null = null, target: View | null = null;
  let from = 1, started = 0, sx = 0, sy = 0, expected: View | null = null;
  let disposed = false;
  function stop() {
    if (raf !== null) cancel(raf);
    raf = null;
    if (target) options.onanimating?.(false);
    target = expected = null;
  }
  function unchanged(a: View, b: View) {
    return a.cx === b.cx && a.cy === b.cy && a.zoom === b.zoom && a.rot === b.rot
      && a.w === b.w && a.h === b.h && a.image === b.image;
  }
  function apply(next: View) {
    frame.set(next);
    // Already inside rAF: publish and draw now, without adding a frame of lag.
    timed('camera.frame', () => frame.flush());
    expected = frame.get();
  }
  function step(time: number) {
    raf = null;
    if (!target || disposed) return;
    const current = frame.get();
    // An external camera replacement (e.g. focus/resize) always wins.
    if (expected && !unchanged(current, expected)) { stop(); return; }
    const t = reduced() ? 1 : Math.min(1, Math.max(0, (time - started) / ZOOM_DURATION_MS));
    if (t === 1) {
      apply(target); // Exact clamped destination, including the focal point.
      stop();
    } else {
      const eased = t * (2 - t);
      const zoom = from * Math.exp(Math.log(target.zoom / from) * eased);
      apply(zoomAt(current, sx, sy, zoom / current.zoom));
      raf = request(step);
    }
  }
  return {
    frame,
    get animating() { return target !== null; },
    zoomBy(factor: number, x: number, y: number) {
      if (disposed) return;
      const current = frame.get();
      if (expected && !unchanged(current, expected)) stop();
      const next = zoomAt(target ?? current, x, y, factor);
      if (unchanged(next, current)) { stop(); return; }
      if (reduced()) {
        stop();
        apply(next);
        return;
      }
      const running = target !== null;
      target = next;
      from = current.zoom; started = now(); sx = x; sy = y; expected = current;
      if (!running) options.onanimating?.(true);
      if (raf === null) raf = request(step);
    },
    cancelZoom: stop,
    clear() { stop(); frame.clear(); },
    dispose() { stop(); frame.clear(); disposed = true; },
  };
}
