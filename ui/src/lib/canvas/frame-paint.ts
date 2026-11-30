/** Image work is keyed by its actual inputs, not overlay edits. Camera frames
 * can paint immediately after publication; the subsequent reactive effect is
 * a duplicate and must not schedule a second image paint or contrast pass. */
export function framePaint(inputs: () => readonly unknown[], paint: () => void,
  request = requestAnimationFrame, cancel = cancelAnimationFrame) {
  let frame: number | null = null;
  let previous: readonly unknown[] | null = null;
  let disposed = false;
  const changed = (next: readonly unknown[]) => !previous || next.length !== previous.length
    || next.some((value, i) => value !== previous![i]);
  function clear() {
    if (frame !== null) cancel(frame);
    frame = null;
  }
  function flush() {
    clear();
    if (disposed) return;
    const next = inputs();
    if (!changed(next)) return;
    paint();
    previous = next;
  }
  return {
    schedule() { if (!disposed && frame === null && changed(inputs())) frame = request(flush); },
    flush,
    dispose() { disposed = true; clear(); },
  };
}
