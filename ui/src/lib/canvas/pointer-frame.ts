/** One reactive publication per frame. Path tools retain every event (and each
 * event's historical samples); point tools only need the newest position. */
export function pointerFrame<T>(run: (value: T) => void, path: () => boolean,
  request: (fn: () => void) => number = requestAnimationFrame, cancel: (id: number) => void = cancelAnimationFrame) {
  let frame: number | null = null;
  let pending: T[] = [];
  function clear() { if (frame !== null) cancel(frame); frame = null; pending = []; }
  function flush() {
    if (frame !== null) cancel(frame);
    frame = null;
    const values = pending; pending = [];
    for (const value of values) run(value);
  }
  return { push(value: T) { if (path()) pending.push(value); else pending = [value]; if (frame === null) frame = request(flush); }, flush, clear };
}
