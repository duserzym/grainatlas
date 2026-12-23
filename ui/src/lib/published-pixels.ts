import { publishedManifests } from './published-manifest.ts';
import { decodePublishedAreas } from './published-decoder.ts';
import { transportSnapshot } from './core/transport.ts';
import { bundlePixels, isNeutral, overlayFor, type BundleSources } from './bundle-tone.ts';
import { publishedFile, registerPublishedReader } from './published-files.ts';
import type { Remote } from './remote';
import type { AppState } from './store.svelte';
import type { MosaicJson } from './core/types';

export interface PublishedFullArea { kind: 'full'; areaId: string; mosaic: MosaicJson }
export type FullAreaReady = (event: PublishedFullArea) => void | Promise<void>;

// One background load per tab, independent of the modal task runner.
const loading = new WeakMap<AppState, { remote: Remote; promise: Promise<boolean>; cancel: () => void; listeners: Set<FullAreaReady> }>();
export function loadPublishedPixels(app: AppState, onArea?: FullAreaReady): Promise<boolean> {
  if (bundlePixels(app)) {
    if (!onArea) return Promise.resolve(true);
    return (async () => {
      const areas = [...app.remote!.atlas.areas].sort((a, b) => Number(b.id === app.areaId) - Number(a.id === app.areaId));
      for (const area of areas) await onArea({ kind: 'full', areaId: area.id, mosaic: app.stitched[area.id].mosaic });
      return true;
    })();
  }
  if (!app.remote || app.readOnly) return Promise.resolve(false);
  const remote = app.remote;
  const pending = loading.get(app);
  if (pending) {
    if (pending.remote.atlas === remote.atlas) { if (onArea) pending.listeners.add(onArea); return pending.promise; }
    pending.cancel();
    return pending.promise.then(() => loadPublishedPixels(app, onArea));
  }
  const listeners = new Set<FullAreaReady>(onArea ? [onArea] : []);
  const project = app.fullProject()!;
  const controller = new AbortController();
  const sameProject = () => app.remote?.atlas === remote.atlas && app.remote?.server === remote.server && app.remote?.projectId === remote.projectId && !app.readOnly;
  function check() {
    controller.signal.throwIfAborted();
    if (!sameProject()) { controller.abort(); throw new Error('Published image loading stopped.'); }
  }
  const cancel = () => controller.abort();
  app.cancelPixelsLoad = cancel;
  const tile = remote.atlas.tile_size;
  const areas = [...remote.atlas.areas].sort((a, b) => Number(b.id === app.areaId) - Number(a.id === app.areaId));
  const initialDisplay = new Map(areas.map(area => [area.id, JSON.stringify(app.tone[area.id])]));
  const total = areas.reduce((n, area) => n + Math.ceil(area.w / tile) * Math.ceil(area.h / tile), 0);
  app.pixelsLoad = { done: 0, total, error: null };
  const earlyGrains = new Map<string, string>();
  const delivered = new Map<FullAreaReady, Set<string>>();
  const emit = async (areaId: string, mosaic: MosaicJson, changed = false) => {
    for (const listener of listeners) {
      const seen = delivered.get(listener) ?? new Set<string>();
      delivered.set(listener, seen);
      if (!changed && seen.has(areaId)) continue;
      check(); await listener({ kind: 'full', areaId, mosaic }); check(); seen.add(areaId);
    }
  };
  const promise = (async () => {
    try {
      const core = await app.core;
      check();
      const sources: BundleSources = {};
      const mosaics: typeof app.stitched = {};
      await decodePublishedAreas(publishedManifests(areas.map(({ id, path, w, h, mosaic_sha256 }) => ({ id, path, w, h, sha256: mosaic_sha256 })), tile, remote.atlas.files), tile, async path => {
        check();
        const bytes = await publishedFile(remote, path, controller.signal);
        check();
        if (app.pixelsLoad) app.pixelsLoad.done++;
        return bytes;
      }, async (area, pixels) => {
        check();
        if (area.reused && app.pixelsLoad) app.pixelsLoad.done += Math.ceil(area.w / tile) * Math.ceil(area.h / tile);
        const mosaic = await core.loadBundleArea(area.id, area.w, area.h, pixels);
        check();
        const raw = project.areas.find(a => a.id === area.id);
        if (!raw) throw new Error(`Published area ${area.id} is missing from the project.`);
        const rawDisplay = (project.grainatlas_ui as { tone?: Record<string, import('./core/types').ToneParams> })?.tone?.[area.id] ?? raw.params.tone;
        sources[area.id] = { rawCurve: transportSnapshot(raw.params.tone), rawDisplay: transportSnapshot(rawDisplay), sha256: mosaic.sha256 };
        mosaics[area.id] = { ...app.stitched[area.id], mosaic };
        if (listeners.size) {
          const grains = JSON.stringify(app.grains[area.id] ?? []);
          await core.setGrains(area.id, JSON.parse(grains));
          check();
          earlyGrains.set(area.id, grains);
          const overlay = overlayFor(project, area.id, mosaic.sha256);
          if (!isNeutral(overlay.curve)) mosaics[area.id].mosaic = await core.retone(area.id, overlay.curve);
          check();
          await emit(area.id, mosaics[area.id].mosaic);
        }
      }, controller.signal);
      // Canvas edits made during the download must reach every area, including
      // areas assembled early. Do this after all pixels arrive, before re-toning.
      for (const area of areas) {
        check();
        const grains = JSON.stringify(app.grains[area.id] ?? []);
        await core.setGrains(area.id, JSON.parse(grains));
        check();
        const overlay = overlayFor(project, area.id, sources[area.id].sha256);
        const early = earlyGrains.get(area.id);
        if (!isNeutral(overlay.curve) && (early === undefined || (overlay.curve.grain_norm.enabled && early !== grains))) {
          mosaics[area.id].mosaic = await core.retone(area.id, overlay.curve);
          if (listeners.size) await emit(area.id, mosaics[area.id].mosaic, early !== undefined);
        } else if (listeners.size) await emit(area.id, mosaics[area.id].mosaic);
        // Warm-cache/core replies can all settle as microtasks. Yield between
        // areas so grain transport cannot become one mount-sized UI task.
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
      check();
      await core.setPackageDigest(remote.atlas.package.content_sha256, remote.atlas.package.content_files);
      check();
      for (const area of areas) if (listeners.size) await emit(area.id, mosaics[area.id].mosaic);
      for (const [id, source] of Object.entries(sources)) {
        const overlay = overlayFor(project, id, source.sha256);
        app.params[id] = { ...app.params[id], tone: overlay.curve };
        // Screen-only display controls may have been used while other areas
        // loaded. Do not replace a newer display edit with the opening snapshot.
        if (JSON.stringify(app.tone[id]) === initialDisplay.get(id)) app.tone[id] = overlay.display;
      }
      // The only readiness switch: never expose a partially loaded pixel bundle.
      app.stitched = mosaics;
      app.bundle = sources;
      app.remoteTiles = null;
      // remoteTiles is not reactive. Refresh the remote reference so an already
      // mounted Canvas also switches its tile provider to the completed core.
      app.remote = { ...app.remote! };
      app.liveKeys = {};
      app.pixelsVersion++;
      app.pixelsLoad = null;
      return true;
    } catch (error) {
      if (sameProject() && app.pixelsLoad) {
        const reason = error;
        app.pixelsLoad.error = reason instanceof Error && reason.name !== 'AbortError' ? reason.message : 'Stopped.';
      }
      return false;
    } finally {
      controller.abort();
    }
  })().finally(() => {
    unregister();
    loading.delete(app);
    if (app.cancelPixelsLoad === cancel) app.cancelPixelsLoad = null;
  });
  const unregister = registerPublishedReader(() => { cancel(); return promise; });
  loading.set(app, { remote, promise, cancel, listeners });
  return promise;
}

/** Join an existing full load before starting a different preparation path. */
export async function cancelPublishedPixels(app: AppState): Promise<void> {
  const pending = loading.get(app);
  if (pending) { pending.cancel(); await pending.promise; }
}
