import { publishedManifests } from './published-manifest.ts';
import { decodePublishedAreas } from './published-decoder.ts';
import { transportSnapshot } from './core/transport.ts';
import { bundlePixels, isNeutral, overlayFor, type BundleSources } from './bundle-tone.ts';
import { publishedFile, registerPublishedReader } from './published-files.ts';
import type { Remote } from './remote';
import type { AppState } from './store.svelte';
import type { Grain, MosaicJson } from './core/types';

export interface PublishedFullArea { kind: 'full'; areaId: string; mosaic: MosaicJson }
export type FullAreaReady = (event: PublishedFullArea) => void | Promise<void>;

// One background load per tab, independent of the modal task runner.
const loading = new WeakMap<AppState, { remote: Remote; promise: Promise<boolean>; cancel: () => void; listeners: Set<FullAreaReady>; selective: boolean; foreground: boolean; areas: readonly string[] | undefined; cancelled: () => boolean }>();
const foreground = new WeakMap<AppState, number>();
const lastDemand=new WeakMap<AppState,{atlas:Remote['atlas'];areas?:readonly string[]}>();
export function loadPublishedPixels(app: AppState, onArea?: FullAreaReady, areaIds?: readonly string[], signal?:AbortSignal): Promise<boolean> {
  if(signal?.aborted)return Promise.resolve(false);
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
    if (pending.remote.atlas === remote.atlas) {
      if (!signal) pending.foreground = true;
      if (onArea) pending.listeners.add(onArea);
      if (!areaIds && !pending.selective) return pending.promise;
      return pending.promise.then(ok => {
        if(signal?.aborted)return false;
        if(!ok && !pending.cancelled())return false;
        if(ok && (areaIds ? areaIds.every(id=>app.publishedAreas?.[id]) : bundlePixels(app)))return true;
        return loadPublishedPixels(app,onArea,areaIds,signal);
      });
    }
    pending.cancel();
    return pending.promise.then(() => loadPublishedPixels(app, onArea, areaIds,signal));
  }
  const listeners = new Set<FullAreaReady>(onArea ? [onArea] : []);
  lastDemand.set(app,{atlas:remote.atlas,areas:areaIds?[...areaIds]:undefined});
  // Image acquisition is background work, never a reason to finish a gesture
  // or flush a pending edit in another control.
  const project = app.fullProject(false)!;
  const available = app.publishedAreas ?? {};
  const absent=remote.atlas.areas.find(a=>(!areaIds || areaIds.includes(a.id)) && !available[a.id] && !publishedAreaLoadable(app,a.id));
  if(absent) {
    app.pixelsLoad={done:0,total:0,error:`Published area ${absent.id} has no full-resolution image tiles. Geometry remains editable with Draw.`};
    return Promise.resolve(false);
  }
  if (areaIds?.some(id => !remote.atlas.areas.some(a => a.id === id))) {
    app.pixelsLoad = {done:0,total:0,error:'A requested published area is missing from the bundle.'};
    return Promise.resolve(false);
  }
  const controller = new AbortController();
  const sameProject = () => app.remote?.atlas === remote.atlas && app.remote?.server === remote.server && app.remote?.projectId === remote.projectId && !app.readOnly;
  function check() {
    controller.signal.throwIfAborted();
    if (!sameProject()) { controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError')); throw new Error('Published image loading stopped.'); }
  }
  let cancelled=false;
  const cancel = () => {cancelled=true;controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError'));};
  app.cancelPixelsLoad = cancel;
  const tile = remote.atlas.tile_size;
  const areas = [...remote.atlas.areas].filter(a => !areaIds || areaIds.includes(a.id)).sort((a, b) => Number(b.id === app.areaId) - Number(a.id === app.areaId));
  const initialDisplay = new Map(areas.map(area => [area.id, JSON.stringify(app.tone[area.id])]));
  const curveFor = (id:string,sha256:string) => {
    const current=app.params[id]?.tone,raw=project.areas.find(a=>a.id===id)?.params.tone;
    return current && JSON.stringify(current)!==JSON.stringify(raw) ? current : overlayFor(project,id,sha256).curve;
  };
  const total = areas.reduce((n, area) => n + Math.ceil(area.w / tile) * Math.ceil(area.h / tile), 0);
  app.pixelsLoad = { done: 0, total, error: null };
  const earlyGrains = new Map<string, Grain[]>();
  const earlyCurves = new Map<string,string>();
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
      for (const area of areas) if (available[area.id]) {
        sources[area.id] = available[area.id];
        mosaics[area.id] = app.stitched[area.id];
        if (app.pixelsLoad) app.pixelsLoad.done += Math.ceil(area.w / tile) * Math.ceil(area.h / tile);
      }
      await decodePublishedAreas(publishedManifests(areas.filter(a => !available[a.id]).map(({ id, path, w, h, mosaic_sha256 }) => ({ id, path, w, h, sha256: mosaic_sha256 })), tile, remote.atlas.files), tile, async path => {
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
          const grains = app.grains[area.id] ?? [];
          await core.setGrains(area.id, grains);
          check();
          earlyGrains.set(area.id, grains);
          const curve = curveFor(area.id,mosaic.sha256);
          if (!isNeutral(curve)) mosaics[area.id].mosaic = await core.retone(area.id, curve);
          earlyCurves.set(area.id,JSON.stringify(curve));
          check();
          await emit(area.id, mosaics[area.id].mosaic);
        }
      }, controller.signal);
      // Canvas edits made during the download must reach every area, including
      // areas assembled early. Do this after all pixels arrive, before re-toning.
      for (const area of areas) {
        check();
        const grains = app.grains[area.id] ?? [];
        if(earlyGrains.get(area.id)!==grains)await core.setGrains(area.id, grains);
        check();
        const curve = curveFor(area.id,sources[area.id].sha256);
        const early = earlyGrains.get(area.id);
        if (earlyCurves.has(area.id) ? earlyCurves.get(area.id)!==JSON.stringify(curve) || (curve.grain_norm.enabled && early !== grains) : !isNeutral(curve)) {
          mosaics[area.id].mosaic = await core.retone(area.id, curve);
          if (listeners.size) await emit(area.id, mosaics[area.id].mosaic, early !== undefined);
        } else if (listeners.size) await emit(area.id, mosaics[area.id].mosaic);
        // Warm-cache/core replies can all settle as microtasks. Yield between
        // areas so grain transport cannot become one mount-sized UI task.
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
      check();
      if (!areaIds || remote.atlas.areas.every(a=>available[a.id] || sources[a.id])) await core.setPackageDigest(remote.atlas.package.content_sha256, remote.atlas.package.content_files);
      check();
      for (const area of areas) if (listeners.size) await emit(area.id, mosaics[area.id].mosaic);
      for (const [id, source] of Object.entries(sources)) {
        const overlay = overlayFor(project, id, source.sha256);
        app.params[id] = { ...app.params[id], tone: curveFor(id,source.sha256) };
        // Screen-only display controls may have been used while other areas
        // loaded. Do not replace a newer display edit with the opening snapshot.
        if (initialDisplay.get(id) === undefined && app.tone[id] === undefined) app.tone[id] = overlay.display;
      }
      // The only readiness switch: never expose a partially loaded pixel bundle.
      app.stitched = areaIds ? { ...app.stitched, ...mosaics } : mosaics;
      app.publishedAreas = { ...available, ...sources };
      const complete = remote.atlas.areas.every(a => app.publishedAreas[a.id]);
      if (complete) app.bundle = app.publishedAreas;
      if (complete) app.remoteTiles = null;
      // publishedAreas/bundle are the reactive readiness boundary. Replacing
      // remote here also reconnects TIMS and briefly empties its ready rows.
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
      controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError'));
    }
  })().finally(() => {
    unregister();
    loading.delete(app);
    if (app.cancelPixelsLoad === cancel) app.cancelPixelsLoad = null;
  });
  const unregister = registerPublishedReader(() => { cancel(); return promise; });
  loading.set(app, { remote, promise, cancel, listeners, selective: !!areaIds, foreground: !signal, areas: areaIds, cancelled:()=>cancelled });
  return promise;
}

/** Join an existing full load before starting a different preparation path. */
export async function cancelPublishedPixels(app: AppState): Promise<void> {
  const pending = loading.get(app);
  if (pending) { pending.cancel(); await pending.promise; }
}

/** Retry the failed request, retaining its exact area demand. */
export function retryPublishedPixels(app:AppState):Promise<boolean> {
  const demand=lastDemand.get(app);
  if(!app.remote || demand?.atlas!==app.remote.atlas)return Promise.resolve(false);
  return loadPublishedPixels(app,undefined,demand.areas);
}

/** Pixel tools name their area. A failed or cancelled read never looks ready. */
export async function requirePublishedAreas(app: AppState, ids: readonly string[], signal?: AbortSignal): Promise<void> {
  if (!app.remote) return;
  signal?.throwIfAborted();
  const missing = [...new Set(ids)].filter(id => !(app.bundle?.[id] || app.publishedAreas?.[id]));
  if (!missing.length) return;
  const unknown=missing.find(id=>!app.remote!.atlas.areas.some(area=>area.id===id));
  if(unknown)throw new Error(`Published area ${unknown} is missing from the bundle.`);
  // Input may discard idle work, but must not cancel a tool that joined it.
  const interactive = !signal;
  if (interactive) foreground.set(app, (foreground.get(app) ?? 0) + 1);
  const stop = () => { if (!foreground.get(app) && !loading.get(app)?.foreground) app.cancelPixelsLoad?.(); };
  signal?.addEventListener('abort', stop, {once:true});
  try {
    const pending = loading.get(app);
    // A foreground tool requests its own area, never queues behind an unrelated
    // idle area (or a whole-mount background download).
    if (interactive && foreground.get(app) === 1 && pending && !pending.foreground && (!pending.areas || missing.some(id => !pending.areas!.includes(id)))) {
      pending.cancel(); await pending.promise;
    }
    if (!await loadPublishedPixels(app, undefined, missing,signal)) {
      signal?.throwIfAborted();
      if (app.pixelsLoad?.error === 'Stopped.') throw new DOMException('Published image loading cancelled', 'AbortError');
      throw new Error(app.pixelsLoad?.error ?? 'Published images could not be loaded.');
    }
    signal?.throwIfAborted();
  } finally {
    signal?.removeEventListener('abort', stop);
    if (interactive) { const n = (foreground.get(app) ?? 1) - 1; if (n) foreground.set(app,n); else foreground.delete(app); }
  }
}
export function publishedAreaReady(app: Pick<AppState,'remote'|'readOnly'|'bundle'|'publishedAreas'>, id: string | null): boolean {
  return !app.remote || !!id && !app.readOnly && !!(app.bundle?.[id] ?? app.publishedAreas?.[id]);
}
/** Metadata can offer an overview without an editable level-zero source. */
export function publishedAreaLoadable(app:Pick<AppState,'remote'>,id:string|null):boolean {
  if(!app.remote)return true;
  const area=app.remote.atlas.areas.find(a=>a.id===id);
  return !!area && (!area.levels || area.levels.some(level=>level.z===0));
}

const remaining=new WeakMap<AppState,{promise:Promise<void>;signal?:AbortSignal}>();
/** One area at a time after the sharp page; re-read priority at every boundary.
 * Foreground requirePublishedAreas joins an in-flight area and does not restart. */
export function loadRemainingPublished(app:AppState,priority:()=>readonly string[],signal?:AbortSignal):Promise<void> {
  const prior=remaining.get(app);if(prior)return prior.signal?.aborted ? prior.promise.catch(()=>{}).then(()=>loadRemainingPublished(app,priority,signal)) : prior.promise;
  const remote=app.remote;
  if(!remote || app.readOnly)return Promise.resolve();
  const promise=(async()=>{
    while(app.remote?.atlas===remote.atlas && !app.readOnly) {
      signal?.throwIfAborted();
      const ids=[...new Set([...priority(),...remote.atlas.areas.map(a=>a.id)])];
      const next=ids.find(id=>!app.publishedAreas?.[id]);
      if(!next) {if(!bundlePixels(app) && !await loadPublishedPixels(app,undefined,undefined,signal))throw new Error(app.pixelsLoad?.error??'Published images could not be loaded.');return;}
      await requirePublishedAreas(app,[next],signal);
      await new Promise<void>(resolve=>setTimeout(resolve,0));
    }
  })().finally(()=>{if(remaining.get(app)?.promise===promise)remaining.delete(app);});
  remaining.set(app,{promise,signal});return promise;
}
