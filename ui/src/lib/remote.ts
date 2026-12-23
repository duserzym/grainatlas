import { decodeTile } from './canvas/tile-pixels';
import { mountMirror } from './mount-mirror';
import { boundMirror, relativeTime, mountSession } from './mount-browser';
import { cacheBundle, readBundle } from './offline-bundles';
import { oversightSession } from './oversight';
import { fetchWithTimeout, HttpNetworkError } from './http.ts';
import { serverFetch } from './oversight';
import { canWrite } from './presentation';
// Open from server: a published atlas bundle read from `<server>/atlas/projects/<id>/`
// (WORKFLOW.md 3.1). Nothing is stitched: the canvas draws the bundle's WebP tiles, and the
// grains, spots, labels and scale bars come from its project.json. Read-only until "Edit a
// copy" makes it a local project (annotations, tone and print sheets editable). This is how UPbDB's mount page embeds grainatlas and how a spot link from
// anywhere reaches the images (`?server=&project=&spot=`).

import { isBridgeCommand, isHosted } from '@lab/bridge';
import { hostedSync, ATLAS_EVENTS } from './hosted-sync';
import { draftElements, keepDraftPrintRecipe, listDrafts, storedDraftProject } from './drafts';
import { draftSyncStatus } from './sync-status';
import { groupedGrains, uiSpots } from './sync';
import type { RawImage } from './core/core';
import type { LevelInfo, MosaicJson, Project, StitchSummary } from './core/types';
import { normalizeServer } from './upbdb';
import { fileRequest, publishedFile } from './published-files';
import { current, type AppState } from './store.svelte';
import { savedProject, sameId } from './deeplink';
import { authToken } from './atlas';
import { pixelSignature } from './sync-pixels';
import { readLabelOptions } from './print-labels';

export interface AtlasArea {
  id: string;
  uuid: string;
  name: string;
  sample: string;
  path: string;
  w: number;
  h: number;
  um_per_px: number;
  levels: { z: number; w: number; h: number; cols: number; rows: number; scale: number }[];
  mosaic_sha256?: string | null;
}

export interface AtlasJson {
  format: string;
  version: number;
  project_id: string;
  name: string;
  mount_id: string | null;
  opened_from: string;
  tile_size: number;
  tile_format: string;
  tile_encoding: string;
  areas: AtlasArea[];
  package: { name: string; content_sha256: string; content_files: number; nas_path: string | null; path: string };
  grainatlas_version: string;
  exported: string;
  files: { path: string; size: number; sha256: string }[];
}

export interface Remote {
  server: string;
  projectId: string;
  atlas: AtlasJson;
  /** Published bundle version from X-Atlas-Version (not the atlas format version). */
  version?: number;
  /** Pixel baseline from the fetched project.json, before local recipes or edits. */
  pixelsSignature?: string;
  readOnly: boolean;
  offlineAt?: string;
  /** Offline image reads can download again after a successful database check. */
  cacheOnly?: () => boolean;
  /** UPbDB serves bundles to a bearer token or a signed read-only `access` token (12 h). */
  token: string | null;
  access: string | null;
  /** The mount the server says the project is published on (`?mount=`), when given. */
  mount: string | null;
}

/** The pyramid tiles of a published bundle, decoded to grey like the core's tiles. */
export class RemoteTiles {
  constructor(private r: Remote) {}

  async pyramidTile(areaId: string, level: number, col: number, row: number, signal?: AbortSignal): Promise<RawImage> {
    const area = this.r.atlas.areas.find((a) => a.id === areaId);
    if (!area) throw new Error(`no area ${areaId}`);
    const bytes = await publishedFile(this.r, `${area.path}/${level}/${col}_${row}.webp`, signal);
    return decodeTile(bytes);
  }
}

async function getJson<T>([url, init]: [string, RequestInit], what: string, received?: (response: Response) => void, signal?: AbortSignal): Promise<T> {
  let r: Response;
  try {
    r = await serverFetch(url, init, undefined, (url, init) => fetchWithTimeout(url, init, { signal }));
  } catch (e) {
    if (signal?.aborted) throw signal.reason;
    if (e instanceof HttpNetworkError) throw e;
    throw new Error(`${what}: cannot reach ${url.split('?')[0]} (${e instanceof Error ? e.message : e})`);
  }
  const hint = r.status === 401 ? ' (sign in, paste a token in Settings, or use a link with ?access=)' : r.status === 404 ? ' (not published, or not visible to you)' : '';
  if (!r.ok) throw new Error(`${what}: ${r.status} ${r.statusText}${hint} at ${url.split('?')[0]}`);
  received?.(r);
  return (await r.json()) as T;
}

function mosaicOf(a: AtlasArea, tile: number): MosaicJson {
  const levels: LevelInfo[] = a.levels.map((l) => ({ level: l.z, w: l.w, h: l.h, cols: l.cols, rows: l.rows, scale: l.scale }));
  return { w: a.w, h: a.h, um_per_px: a.um_per_px, origin_um: [0, 0], tile_size: tile, format: 'webp', levels, sha256: a.mosaic_sha256 ?? '' };
}

/** Loads a published bundle and shows it on the Canvas, read-only; selects `spot` when given. */
export async function openFromServer(serverIn: string, projectId: string, spot: string | null = null, access: string | null = null, mount: string | null = null, given?: AppState, refreshView = false) {
  // Callers that pass a tab chose it (and may reload the project there). Without one
  // (Settings, links), the project's own tab, the empty active tab or a new tab.
  let app = given ?? current();
  if (!given) {
    const { targetTab } = await import('./actions');
    app = targetTab(projectId);
  }
  // A start-screen database Open explicitly refreshes a reused view as well.
  if (!given && !refreshView && sameId(app.project?.uuid, projectId)) {
    if (spot) {
      const { applyShellFocus } = await import('./shellcmd');
      await applyShellFocus(app, { type: 'focus-spot', project: projectId, spot, flash: false });
    }
    return true;
  }
  await app.sync.settled();
  const server = normalizeServer(serverIn);
  if (!server) {
    app.error = `Not a server address: ${serverIn}`;
    return false;
  }
  if (!isBridgeCommand({ type: 'open-project', project: projectId, server })) { app.error = 'Enter a valid project id and server address.'; return false; }
  hostedSync.status({ type: ATLAS_EVENTS.status, project: projectId, mount: null, name: projectId, mode: 'view', state: 'checking', revision: null, atlasVersion: null, changes: null, syncedAt: null }, true);
  const token = await authToken(app, server);
  const epoch = mountSession();
  const at: Pick<Remote, 'server' | 'projectId' | 'token' | 'access' | 'version'> = { server, projectId, token, access };
  const controller = new AbortController();
  const cancel = () => controller.abort(new DOMException('Published load cancelled', 'AbortError'));
  app.cancelTask = cancel;
  let r: { atlas: AtlasJson; project: Project } | undefined;
  try {
    r = await app.run(`Opening ${projectId} from ${new URL(server).host}`, async () => {
      const atlasRequest = getJson<AtlasJson>(fileRequest(at, 'atlas.json'), 'atlas.json', response => {
        const version = Number(response.headers.get('X-Atlas-Version'));
        if (Number.isSafeInteger(version) && version > 0) at.version = version;
      }, controller.signal);
      let projectVersion: number | undefined;
      // Handle rejection immediately: atlas validation still takes precedence, and a
      // fast project failure must not become an unhandled rejection while atlas loads.
      const projectRequest = getJson<Project>(fileRequest(at, 'project.json'), 'project.json', response => {
        const version = Number(response.headers.get('X-Atlas-Version'));
        if (Number.isSafeInteger(version) && version > 0) projectVersion = version;
      }, controller.signal).then(project => ({ project }), error => ({ error }));
      let atlas: AtlasJson, project: Project;
      try {
        atlas = await atlasRequest;
        if (atlas.format !== 'grainatlas-atlas') throw new Error('atlas.json: not a grainatlas atlas bundle');
        if (atlas.version > 1) throw new Error(`atlas.json: version ${atlas.version} is newer than this grainatlas reads (1)`);
        const opened = await projectRequest;
        // A publish between the two reads must not mix bundles. Older servers with
        // no version headers keep the original atlas-then-project request path.
        if (at.version !== undefined && projectVersion === at.version) {
          if ('error' in opened) throw opened.error;
          project = opened.project;
        } else {
          controller.signal.throwIfAborted();
          project = await getJson<Project>(fileRequest(at, 'project.json'), 'project.json', undefined, controller.signal);
        }
      } catch (error) {
        controller.abort(error);
        throw error;
      }
      // Published bundles are immutable; ones from before the UPbDB rename have no `upbdb`
      // link. The mount this viewer was opened for stands in until the sync check confirms it.
      project.upbdb ??= { mount_id: mount ?? null };
      // check() overlays current identified database elements (or a pending draft)
      // on this bundle; the bundle still supplies pixels and display metadata.
      return { atlas, project };
    });
  } finally { if (app.cancelTask === cancel) app.cancelTask = null; }
  if (!r || controller.signal.aborted) return false;
  const snapshot = JSON.parse(JSON.stringify(r)) as typeof r;
  await showBundle(app, r, server, projectId, token, access, mount, at.version);
  const serverRead = app.sync.lastServerRead;
  const revision = app.sync.status?.revision ?? null;
  if (!isHosted() && !app.hosted && token && !access && !oversightSession.state?.viewAs && sameId(app.project?.uuid, projectId)) {
    // Cache failure never prevents opening. Reuse the established identity without a request.
    void (async () => {
      if (epoch !== mountSession()) return;
      const account = await boundMirror(server, token, mountMirror);
      if (!account || await authToken(app, server) !== token || epoch !== mountSession() || oversightSession.state?.viewAs) return;
      await cacheBundle(mountMirror, account.mirrorId, account.id, { ...snapshot,
        elements: serverRead, revision,
        at: new Date().toISOString(), version: at.version });
    })().catch(() => {});
  }
  if (spot) {
    const s = app.spots.find((x) => sameId(x.id, spot));
    if (s) {
      app.areaId = s.area_id;
      app.selection = [s.id];
      app.focusSpot = s.id;
    } else app.notice = `Spot ${spot} is not in ${r.atlas.name}.`;
  }
  return true;
}

async function showBundle(app: AppState, r: { atlas: AtlasJson; project: Project }, server: string, projectId: string,
  token: string | null, access: string | null, mount: string | null, version?: number, offlineAt?: string, elements?: import('./sync').ReadElements | null) {
  const pixelsSignature = pixelSignature(r.project);
  // A clean element outbox can still carry a newer local print recipe.
  const openedProject = r.project;
  keepDraftPrintRecipe(openedProject, listDrafts(server).find(d => d.uuid === openedProject.uuid && (!d.server || normalizeServer(d.server) === server)) ?? null);
  const remote: Remote = { server, projectId, atlas: r.atlas, version, pixelsSignature, readOnly: true, token, access, mount, offlineAt, cacheOnly: offlineAt ? () => app.sync.reachable !== true : undefined };
  app.cancelPixelsLoad?.();
  app.pixelsLoad = null;
  app.clearHistory(); app.viewMode = false; app.draftHere = null;
  app.bundle = null;
  app.remote = remote;
  app.publishedAreas = {};
  app.remoteTiles = new RemoteTiles(remote);
  app.pkg = null;
  app.params = {};
  app.grains = {};
  app.spots = [];
  app.labels = [];
  app.selection = [];
  app.overlays = {};
  app.project = r.project;
  app.adopt(r.project);
  // The tiles carry the display tone already.
  app.tone = {};
  app.stitched = Object.fromEntries(r.atlas.areas.map((a) => [a.id, { mosaic: mosaicOf(a, r.atlas.tile_size), placement: null, photometric: null, timings: [] } as unknown as StitchSummary]));
  app.preview = {};
  app.pixelsVersion++;
  app.areaId = r.atlas.areas[0]?.id ?? null;
  if (elements) {
    app.spots = uiSpots(elements.spots, elements.grains, app.spots);
    app.grains = groupedGrains(elements.grains, app.grains); app.labels = elements.labels.filter(l => !l.retired);
  }
  app.sync.openedView();
  await app.sync.check();
  app.screen = 'canvas';
}

/** Open only this signed-in account's bundle; image reads use the content cache. */
export async function openOfflineCopy(server: string, projectId: string, mount: string | null = null, name?: string, given?: AppState) {
  if (oversightSession.state?.viewAs) return false;
  const token = await authToken(given ?? current(), server);
  if (!token) return false;
  const epoch = mountSession();
  const account = await boundMirror(server, token, mountMirror);
  if (!account) return false;
  const record = await readBundle(mountMirror, account.mirrorId, account.id, projectId);
  if (!record || await authToken(given ?? current(), server) !== token || epoch !== mountSession() || oversightSession.state?.viewAs) return false;
  const app = given ?? (await import('./actions')).targetTab(projectId);
  // An already editable tab is a local mirror: keep its unsynced work intact.
  if (sameId(app.project?.uuid, projectId) && !app.readOnly) {
    await app.sync.check(); app.screen = 'canvas'; return true;
  }
  await app.sync.settled();
  await showBundle(app, record, server, projectId, token, null, mount, record.version, record.at, record.elements);
  app.notice = `Offline copy of ${name ?? record.atlas.name} · as of ${relativeTime(record.at)} · read-only`;
  return true;
}

/**
 * Makes the opened bundle a local project: same project id (a re-publish becomes the next
 * version), kept in this browser like any project, editable. Area and Layout load the published
 * images into the core; only stitching and shading correction need the raw package.
 */
export async function editCopy(app: AppState = current()) {
  if (!canWrite()) return;
  if (app.remote?.offlineAt && app.sync.reachable !== true) { app.notice = 'Offline copy: read-only until the database is reachable'; return; }
  const remote = app.remote;
  const p = app.project;
  if (!remote || !p) return;
  const draft = listDrafts(remote.server).find(d => d.uuid === p.uuid && (!d.server || normalizeServer(d.server) === normalizeServer(remote.server)));
  const sameUuid = draft ? storedDraftProject(draft) : null;
  const packageCopy = savedProject(p.package.name);
  // Image and recipe drafts can have no pending elements. Keep their complete local project record for the resumable publication.
  const imageDraft = !!draft && (!!draft.publish_job || draftSyncStatus(draft).pixels);
  const local = sameUuid ?? (draft ? packageCopy : null);
  const existing = draft?.pending === null && !imageDraft ? null : local;
  const pending = draft ? draftElements(draft) : null;
  // The view already contains canonical database rows. Re-adopting the published
  // JSON must not replace them with old geometry or churn unchanged collections.
  // An image draft restores pixels/processing, not an older acknowledged list
  // of registered rows. A clean element outbox keeps the current database view
  // even when its local image project must be re-adopted below.
  const shown = !pending ? { spots: app.spots, grains: app.grains, labels: app.labels } : null;
  if (packageCopy && !sameId(packageCopy.uuid, p.uuid) && !confirm(`This computer already has a project for ${p.package.name} (${packageCopy.uuid}). Replace it with this project from the server?`)) return;
  if (app.bundle) {
    app.remote = { ...remote, readOnly: false };
    await app.sync.editBase();
    return;
  }
  const core = await app.core;
  const ok = await app.run('Making a local copy', async () => {
    await core.blank(p.package.name);
    app.publishedAreas = {}; // The new engine session has no resident areas.
    const { grainatlas_ui: _ui, ...record } = p as Project & { grainatlas_ui?: unknown };
    await core.loadProject(JSON.stringify(record));
    return true;
  });
  if (!ok) return;
  // Keep the published JSON numbers verbatim; the core's f32 serialization can spell them differently.
  app.project = p;
  app.adopt(p);
  app.remote = { ...remote, readOnly: false };
  if (existing && sameId(existing.uuid, p.uuid)) { app.project = existing; app.adopt(existing); }
  if (shown) { app.spots = shown.spots; app.grains = shown.grains; app.labels = shown.labels; }
  // A clean element outbox still has local print preferences. Restore them
  // independently of the registered rows, which come from the current database.
  if (local && sameId(local.uuid, p.uuid)) app.printLabels = readLabelOptions(local.grainatlas_ui);
  keepDraftPrintRecipe(app.project!, draft ?? null);
  app.tone = {}; // Server tiles already carry the raw display tone.
  if (pending) {
    app.spots = uiSpots(pending.spots, pending.grains, app.spots);
    app.grains = groupedGrains(pending.grains, app.grains); app.labels = pending.labels;
    app.draftHere = draft!.base_revision ?? 'unknown';
  }
  app.sync.opened();
  await app.sync.editBase();
  if (pending) app.draftHere = app.sync.draft?.base_revision ?? 'unknown';
  app.persist();
  app.notice = `Editing ${remote.atlas.name}. Spots, grains and labels can be changed. Tone and print sheets are in Area and Layout. Re-stitching needs the raw package.`;
}


export { loadPublishedPixels } from './published-pixels';
