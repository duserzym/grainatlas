import type { AppState } from './store.svelte';
import type { AreaParams } from './core/types';
import { bundlePixels } from './bundle-tone';
import { liveIdle, liveKey } from './actions';
import { printCache } from './print-cache';

export function oldLighting(p: AreaParams): boolean {
  return !p.photometric.grain_guard || !p.blend.grain_ownership;
}

export function lightingUpdates(app: AppState): string[] {
  if (!app.pkg || app.readOnly || bundlePixels(app) || app.loadingProject || app.storedCopy) return [];
  return (app.project?.areas ?? []).filter(a => a.placement && oldLighting(a.params)
    && app.pkg!.areas.some(m => m.id === a.id)).map(a => a.id);
}

const dismissed = new Set<string>();
const dismissalKey = (uuid: string) => `grainatlas.lighting-dismissed.${uuid}`;
export function lightingDismissed(uuid: string): boolean {
  try { return dismissed.has(uuid) || localStorage.getItem(dismissalKey(uuid)) === '1'; }
  catch { return dismissed.has(uuid); }
}
export function dismissLighting(uuid: string) {
  dismissed.add(uuid);
  try { localStorage.setItem(dismissalKey(uuid), '1'); } catch { /* Keep the session dismissal. */ }
}

/** Only adopt the two safety flags. Keep manual gains, exclusions, blending and tone choices. */
export function updatedLighting(p: AreaParams): AreaParams {
  const next = JSON.parse(JSON.stringify(p)) as AreaParams;
  next.photometric.grain_guard = true;
  next.blend.grain_ownership = true;
  return next;
}

export async function updateLighting(app: AppState, requested: string[]) {
  if (app.busy) return;
  const ids = [...new Set(requested)].filter(id => lightingUpdates(app).includes(id));
  if (!ids.length) return;
  const uuid = app.project!.uuid, core = await app.core;
  if (app.busy || app.project?.uuid !== uuid) return;
  if (!core.renderSaved) { app.error = 'Lighting update needs the current image processor.'; return; }
  let cancelled = false, inFlight = false, checkpointed = false, completed = 0;
  const errors: string[] = [];
  const previousCancel = app.cancelTask;
  const cancel = () => { if (cancelled) return; cancelled = true; if (inFlight) core.cancel(); };
  app.cancelTask = cancel;
  try {
    await app.run('Updating lighting', async progress => {
      for (const [index, id] of ids.entries()) {
        await liveIdle(id, app);
        if (cancelled || app.project?.uuid !== uuid) break;
        if (!lightingUpdates(app).includes(id)) continue;
        const saved = app.project.areas.find(a => a.id === id)!;
        const params = updatedLighting(saved.params);
        params.tone = JSON.parse(JSON.stringify(app.tone[id] ?? saved.params.tone));
        // UI annotations are authoritative, but their records never change here.
        try {
          await core.setGrains(id, JSON.parse(JSON.stringify(app.grains[id] ?? [])));
          if (cancelled) break;
          inFlight = true;
          const result = await core.renderSaved!(id, params, p => progress({
            stage: `${index + 1} of ${ids.length} images · ${saved.name} · ${p.stage}`,
            fraction: (index + p.fraction) / ids.length,
          }));
          inFlight = false;
          if (app.project?.uuid !== uuid) break;
          // A resolved render is a committed area, including a cancel arriving just after it.
          if (!checkpointed) { app.checkpoint(); checkpointed = true; }
          const next = { ...saved, params, mosaic: result.mosaic, photometric: result.photometric };
          const pending = { ...(app.params[id] ?? params), photometric: params.photometric, blend: params.blend };
          app.liveKeys[id] = liveKey(pending, app.tone[id] ?? params.tone, app.grains[id]);
          app.project = { ...app.project, areas: app.project.areas.map(a => a.id === id ? next : a) };
          app.params = { ...app.params, [id]: pending };
          app.stitched = { ...app.stitched, [id]: { ...result, placement: saved.placement! } };
          app.preview = { ...app.preview, [id]: null };
          app.pixelsVersion++;
          printCache.clearOwner(app.id);
          app.persist();
          completed++;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (!cancelled && message !== 'cancelled') errors.push(`${saved.name}: ${message}`);
        } finally { inFlight = false; }
        if (cancelled) break;
      }
      // Wait for wasm cancellation recovery before exports or another edit can use the core.
      if (cancelled) await core.projectJson();
    });
  } finally {
    if (app.cancelTask === cancel) app.cancelTask = previousCancel;
  }
  if (errors.length) app.error = errors.join('\n');
  app.notice = `${completed} ${completed === 1 ? 'image updated' : 'images updated'}${cancelled ? '; update cancelled' : ''}.`;
  if (completed) {
    app.noticeAction = { label: 'Undo', run: () => {
      if (app.project?.uuid === uuid && !app.busy && !app.readOnly) app.undo();
    } };
  }
}
