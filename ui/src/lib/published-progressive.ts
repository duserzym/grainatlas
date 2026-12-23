import { publishedManifests } from './published-manifest.ts';
import { bundlePixels } from './bundle-tone.ts';
import { decodePublishedAreas } from './published-decoder.ts';
import { cancelPublishedPixels, loadPublishedPixels, type PublishedFullArea } from './published-pixels.ts';
import { publishedFile, registerPublishedReader } from './published-files.ts';
import type { AppState } from './store.svelte';

/** Deliberately neither RawImage, MosaicJson nor BundleSources. This type is only
 * for screen composition. It is never inserted into the core or app.bundle. */
export interface PublishedScreenArea {
  kind: 'coarse'; screenOnly: true; areaId: string; level: number; scale: number;
  width: number; height: number; screenPixels: Uint8Array;
}
export type PublishedAreaReady = PublishedScreenArea | PublishedFullArea;
export function requirePublishedFullArea(area: PublishedAreaReady): PublishedFullArea {
  if (area.kind !== 'full') throw new Error('Screen-only published pixels cannot be used for full-resolution output.');
  return area;
}

/** Current area first: screen levels for all areas, then exact full sources.
 * Release each screenPixels buffer when replaced. No coarse data enters the core.
 * full:false is useful when preparing a screen without starting the full download. */
export async function loadPublishedAreas(
  app: AppState, onArea: (area: PublishedAreaReady) => void | Promise<void>,
  options: { signal?: AbortSignal; full?: boolean } = {},
): Promise<boolean> {
  if (!app.remote || app.readOnly || options.signal?.aborted) return false;
  if (options.full !== false && bundlePixels(app)) {
    try {
      return await loadPublishedPixels(app, async area => {
        options.signal?.throwIfAborted(); await onArea(area); options.signal?.throwIfAborted();
      });
    } catch { return false; }
  }
  const remote = app.remote, controller = new AbortController();
  let fullStarted = false;
  const cancel = () => {
    controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError'));
    const stopFull = app.cancelPixelsLoad;
    if (fullStarted && stopFull && stopFull !== cancel) stopFull();
  };
  const stop = () => cancel();
  options.signal?.addEventListener('abort', stop, { once: true });
  app.cancelPixelsLoad?.();
  app.cancelPixelsLoad = cancel;
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  const unregister = registerPublishedReader(() => { cancel(); return finished; });
  const check = () => {
    controller.signal.throwIfAborted();
    if (app.readOnly || app.remote?.atlas !== remote.atlas || app.remote?.server !== remote.server || app.remote?.projectId !== remote.projectId) {
      controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError'));
      throw new Error('Published image loading stopped.');
    }
  };
  try {
    if (options.signal?.aborted) cancel();
    await cancelPublishedPixels(app);
    check();
    const areas = [...remote.atlas.areas].sort((a, b) => Number(b.id === app.areaId) - Number(a.id === app.areaId));
    const coarse = areas.flatMap(area => {
      const level = area.levels?.filter(l => l.z > 0 && Math.max(l.w, l.h) <= 1600).sort((a, b) => a.z - b.z)[0];
      return level ? [{ id: area.id, path: area.path, w: level.w, h: level.h, level: level.z, scale: level.scale }] : [];
    });
    try {
      if (coarse.length) await decodePublishedAreas(publishedManifests(coarse, remote.atlas.tile_size, remote.atlas.files), remote.atlas.tile_size, async path => {
        check();
        const bytes = await publishedFile(remote, path, controller.signal);
        check();
        return bytes;
      }, async (area, screenPixels) => {
        check();
        const level = coarse.find(a => a.id === area.id)!;
        await onArea({ kind: 'coarse', screenOnly: true, areaId: area.id, level: level.level,
          scale: level.scale, width: area.w, height: area.h, screenPixels });
        check();
      }, controller.signal);
    } catch (error) {
      // Older/offline caches may have only level zero. Missing coarse tiles must
      // not prevent opening the exact full source that is available locally.
      if (controller.signal.aborted || options.full === false) throw error;
    }
    check();
    if (options.full === false) return true;
    fullStarted = true;
    return await loadPublishedPixels(app, async area => { check(); await onArea(area); check(); });
  } catch (error) {
    if (!controller.signal.aborted && app.remote?.atlas === remote.atlas) {
      app.pixelsLoad = { done: 0, total: 0, error: error instanceof Error ? error.message : String(error) };
    }
    return false;
  } finally {
    unregister(); finish();
    options.signal?.removeEventListener('abort', stop);
    if (app.cancelPixelsLoad === cancel) app.cancelPixelsLoad = null;
  }
}

/** Intended for Edit a copy's completion: start only after the UI has idle time.
 * Cancellation must be called when the tab closes or its bundle changes. */
export function startPublishedAreasWhenIdle(app: AppState, onArea: (area: PublishedAreaReady) => void | Promise<void>): () => void {
  const controller = new AbortController();
  let idle: number | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  const begin = () => { if (!controller.signal.aborted) void loadPublishedAreas(app, onArea, { signal: controller.signal }); };
  if (typeof requestIdleCallback === 'function') {
    const wait = () => { if (!controller.signal.aborted) idle = requestIdleCallback(deadline => { if (deadline.timeRemaining() < 8) wait(); else begin(); }); };
    wait();
  } else timer = setTimeout(begin, 50);
  return () => {
    controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError'));
    if (idle !== undefined) cancelIdleCallback(idle);
    if (timer !== undefined) clearTimeout(timer);
  };
}
