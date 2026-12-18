import { OVERLAY_SETTLE_MS } from './overlay-camera.ts';

/** Readback lifetime is independent of SVG rendering mode. Block synchronously
 * on input (before the camera's rAF), throughout held gestures/animations, and
 * until the last published camera has been idle. */
export function navigationIdle(change: (busy: boolean) => void,
  delay = setTimeout, cancel = clearTimeout) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let held = false, busy = false;
  function set(value: boolean) {
    if (busy !== value) { busy = value; change(value); }
  }
  function clear() {
    if (timer !== undefined) cancel(timer);
    timer = undefined;
  }
  function moved() {
    clear(); set(true);
    if (!held) timer = delay(() => { timer = undefined; set(false); }, OVERLAY_SETTLE_MS);
  }
  return {
    moved,
    hold(value: boolean) { held = value; moved(); },
    dispose() { clear(); },
  };
}
