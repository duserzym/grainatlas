import { savedProjectJSON, savedCopyJSON } from './saved-json.ts';
import { transportSnapshot } from './core/transport.ts';
import { readProjectTone } from './project-tone.ts';
import { timed } from './sync-perf.ts';
import { canWrite } from './presentation.ts';
import { appStorage } from './app-storage.ts';
import { grainMapWithoutBlankArtifacts } from './sync.ts';
import type { Grain, Label, Project, Spot, ToneParams } from './core/types';
import type { AppState } from './store.svelte';
import { PROJECT_PREFIX, readRecent, RECENT_KEY } from './deeplink.ts';
import { normalizedTone } from './tone-controls.ts';

type CopyStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export interface StoredCopy {
  saved_at: string;
  path: string;
  project: Project;
  /** Do not offer the choice until the file and its mosaics have finished loading. */
  ready: boolean;
}

export function storedCopyKey(uuid: string, path: string): string {
  return `grainatlas.copy.${uuid}|${path}`;
}

/** A stitch completed after the last explicit file save is kept at that exact location.
 * Recover only its pixel recipe; registered elements still come from the opened file and
 * the existing recovery choice. Never borrow a different package or a relocated file's copy. */
export function recoverStitchResults(file: Project, path: string, modifiedMs: number, storage?: CopyStorage): Project {
  try {
    const raw = (storage ?? appStorage).getItem(storedCopyKey(file.uuid, path));
    if (!raw || !Number.isFinite(modifiedMs)) return file;
    const copy = JSON.parse(raw) as StoredCopy;
    if (copy.path !== path || copy.project.uuid !== file.uuid || copy.project.package.name !== file.package.name
      || (copy.project.package.kind ?? 'package') !== (file.package.kind ?? 'package')
      || !Number.isFinite(Date.parse(copy.saved_at)) || Date.parse(copy.saved_at) <= modifiedMs) return file;
    const recovered: string[] = [];
    const areas = file.areas.map(area => {
      const saved = copy.project.areas.find(a => a.id === area.id);
      if (!saved?.placement || !saved.mosaic || area.pixel_size_nm !== saved.pixel_size_nm
        || (area.uuid && saved.uuid && area.uuid !== saved.uuid)
        || canonical(area.stage_sign) !== canonical(saved.stage_sign)
        || canonical(area.tiles.map(t => [t.file, t.pos_um])) !== canonical(saved.tiles.map(t => [t.file, t.pos_um]))) return area;
      recovered.push(area.id);
      return { ...area, params: saved.params, tiles: saved.tiles, placement: saved.placement,
        photometric: saved.photometric, mosaic: saved.mosaic, failed_tiles: saved.failed_tiles };
    });
    if (!recovered.length) return file;
    const ui = { ...(file.grainatlas_ui as Record<string, unknown> | undefined) };
    const copiedUI = copy.project.grainatlas_ui as Record<string, Record<string, unknown>> | undefined;
    for (const field of ['stitch_settings', 'stitch_sources']) {
      const values = { ...(ui[field] as Record<string, unknown> | undefined) };
      for (const id of recovered) {
        if (copiedUI?.[field]?.[id]) values[id] = copiedUI[field][id];
        else delete values[id];
      }
      if (Object.keys(values).length) ui[field] = values;
      else delete ui[field];
    }
    return { ...file, areas, ...(file.grainatlas_ui || Object.keys(ui).length ? { grainatlas_ui: ui } : {}) };
  } catch { return file; }
}

export function projectChanges(project: Project) {
  const ui = project.grainatlas_ui as {
    grains?: Record<string, Grain[]>; spots?: Spot[]; labels?: Label[]; tone?: Record<string, ToneParams>;
  } | undefined;
  return { grains: ui?.grains ?? {}, spots: ui?.spots ?? [], labels: ui?.labels ?? [], tone: ui?.tone ?? {}, toneState: (project.grainatlas_ui as { tone_defaults?: import('./project-tone.ts').ProjectToneState } | undefined)?.tone_defaults, image_edits: project.image_edits, print_sheets: project.print_sheets, print_items: project.print_items };
}

// Object key order in JSON is not a content change.
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
}

/** Missing UI tone records and neutral extension fields in old files are not edits. */
function recoveryChanges(project: Project) {
  const changes = projectChanges(project);
  const tone = { ...changes.tone };
  for (const area of project.areas) {
    const saved = tone[area.id] ?? area.params?.tone;
    if (saved) tone[area.id] = normalizedTone(saved);
  }
  return { ...changes, tone };
}

/** Prefer this path's copy; an absent copy falls back to the package-name key. */
export function newerStoredCopy(file: Project, path: string, modifiedMs: number, storage?: CopyStorage): StoredCopy | null {
  try {
    const target = storage ?? appStorage;
    const scoped = target.getItem(storedCopyKey(file.uuid, path));
    let copy: StoredCopy;
    if (scoped) {
      copy = JSON.parse(scoped) as StoredCopy;
      if (copy.path !== path) return null;
    } else {
      const legacy = target.getItem(PROJECT_PREFIX + file.package.name);
      if (!legacy) return null;
      const recent = JSON.parse(target.getItem(RECENT_KEY) || '[]') as ReturnType<typeof readRecent>;
      copy = { project: JSON.parse(legacy) as Project, path, saved_at: recent.find(r => r.name === file.package.name && !r.path)?.when ?? '', ready: false };
    }
    if (copy.project.uuid !== file.uuid || !copy.saved_at || !Number.isFinite(modifiedMs)) return null;
    const savedMs = Date.parse(copy.saved_at);
    if (!Number.isFinite(savedMs) || savedMs <= modifiedMs) return null;
    const fileContent = recoveryChanges(file);
    const copyContent = recoveryChanges(copy.project);
    if (canonical(fileContent) === canonical(copyContent)) return null;
    return { ...copy, ready: false };
  } catch {
    return null;
  }
}

/** Saved projects use their uuid and location; packages alone retain their legacy storage.
 * Only the interactive store opts into caching its immutable rows. */
export function persistProject(project: Project, path: string | null, when = new Date().toISOString(), storage?: CopyStorage, immutableRows = false): boolean {
  if (!canWrite()) return true;
  try {
    const target = storage ?? appStorage;
    if (immutableRows) {
      const saved = timed('project.stringify', () => {
        const json = savedProjectJSON(project);
        return path ? savedCopyJSON(json, when, path) : json;
      });
      if (storage) storage.setItem(path ? storedCopyKey(project.uuid, path) : PROJECT_PREFIX + project.package.name, saved.text);
      else appStorage.setItem(path ? storedCopyKey(project.uuid, path) : PROJECT_PREFIX + project.package.name, saved.text, saved.quoted);
    } else if (path) target.setItem(storedCopyKey(project.uuid, path), timed('project.stringify', () => `{"saved_at":${JSON.stringify(when)},"path":${JSON.stringify(path)},"project":${JSON.stringify(project)}}`));
    else target.setItem(PROJECT_PREFIX + project.package.name, timed('project.stringify', () => JSON.stringify(project)));
    const recent = JSON.parse(target.getItem(RECENT_KEY) || '[]') as ReturnType<typeof readRecent>;
    const thumbnail = recent.find(r => r.id === project.uuid)?.thumbnail;
    const entries = recent.filter((r) => r.name !== project.package.name);
    entries.unshift({ ...(thumbnail ? { thumbnail } : {}), id: project.uuid, name: project.package.name, when, areas: project.areas.length, spots: projectChanges(project).spots.length, ...(path ? { path } : project.package.path ? { package_path: project.package.path } : {}) });
    target.setItem(RECENT_KEY, JSON.stringify(entries.slice(0, 12)));
    return true;
  } catch {
    return false;
  }
}

export function clearStoredCopy(uuid: string, path: string, storage?: CopyStorage) {
  if (!canWrite()) return;
  try { (storage ?? appStorage).removeItem(storedCopyKey(uuid, path)); } catch { /* storage unavailable */ }
}

/** Short English date in the viewer's local time. */
export function storedCopyDate(when: string | null | undefined): string | null {
  if (!when) return null;
  const date = new Date(when);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    .format(date).replace(',', '');
}

export function storedCopyCounts(file: Project, copy: Project) {
  const changes = projectChanges(copy);
  const ids = new Set(projectChanges(file).spots.map((s) => s.id));
  return { areas: Object.values(changes.grains).filter((g) => g.length).length, spots: changes.spots.length, extra: changes.spots.filter((s) => !ids.has(s.id)).length };
}

/** Keep the guard through the checkpoint so it cannot overwrite the unanswered copy. */
export function answerStoredCopy(app: AppState, restore: boolean, storage?: CopyStorage) {
  if (!canWrite()) return;
  const pending = app.storedCopy;
  if (!pending?.ready) return;
  if (restore) {
    app.checkpoint();
    const changes = transportSnapshot(projectChanges(pending.project));
    app.grains = grainMapWithoutBlankArtifacts(changes.grains);
    app.spots = changes.spots;
    app.labels = changes.labels;
    app.tone = changes.tone;
    app.toneState = changes.toneState ?? readProjectTone(pending.project);
    if (app.project) {
      if (changes.image_edits !== undefined) app.project.image_edits = changes.image_edits;
      else delete app.project.image_edits;
      if (changes.print_sheets !== undefined) app.project.print_sheets = changes.print_sheets;
      else delete app.project.print_sheets;
      if (changes.print_items !== undefined) app.project.print_items = changes.print_items;
      else delete app.project.print_items;
    }
    app.selection = [];
    app.notice = `Restored changes from ${storedCopyDate(pending.saved_at)}. Save the project to keep them in the folder; ⌘Z undoes.`;
  } else {
    clearStoredCopy(pending.project.uuid, pending.path, storage);
    app.notice = 'Kept the project file.';
  }
  app.storedCopy = null;
  if (restore) app.persist();
  void app.sync?.check();
}
