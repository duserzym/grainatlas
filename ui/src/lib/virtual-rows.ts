/** Bounded fixed-height table window, preserving the full source order. */
export function rowWindow(length: number, scroll: number, height: number, rowHeight = 30, overscan = 8) {
  const start = Math.max(0, Math.min(Math.max(0,length-1), Math.floor(Math.max(0,scroll)/rowHeight)-overscan));
  const end = Math.min(length, start + Math.ceil(height/rowHeight) + 2*overscan);
  return { start, end, before: start*rowHeight, after: (length-end)*rowHeight };
}
