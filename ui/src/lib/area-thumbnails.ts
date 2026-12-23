/** Cancellation is checked on both sides of each awaited decode. Stitched
 * areas never enter this loader. No stale result is encoded or published. */
export async function loadAreaThumbnails<T>(tiles: { index: number }[], read: (index: number) => Promise<T>,
  has: (index: number) => boolean, publish: (index: number, image: T) => Promise<void>, cancelled: () => boolean) {
  for (const tile of tiles) {
    if (cancelled()) return;
    if (has(tile.index)) continue;
    try {
      const image = await read(tile.index);
      if (cancelled()) return;
      await publish(tile.index, image);
    } catch { /* unreadable tile: leave blank */ }
  }
}
