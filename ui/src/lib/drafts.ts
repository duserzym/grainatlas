import { savedDraftJSON } from './saved-json.ts';
import { timed } from './sync-perf.ts';
import { canWrite } from './presentation.ts';
import { appStorage } from './app-storage.ts';
import type { Project } from './core/types.ts';
import { applyPrintRecipe, projectPrintRecipe, type PrintRecipe } from './project-print.ts';
import { diffElements, elementsOf, emptyElements, withoutBlankArtifacts, changeCounts, hasChanges, heldKind, KINDS, type Kind, type Counts, type Elements, type ReadElements } from './sync.ts';
import { draftSyncStatus } from './sync-status.ts';
export const DRAFT_PREFIX = 'grainatlas.draft.';
export const DRAFT_INDEX = 'grainatlas.drafts';
const DISCARDED = 'grainatlas.discarded-drafts';
export const DRAFTS_CHANGED = 'grainatlas:drafts-changed';
function changed(draft?: Draft) { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(DRAFTS_CHANGED, { detail: draft })); }
export interface Draft {
  uuid: string; name: string; server: string | null; mount: string | null;
  base_revision: number | null; base: ReadElements | null; updated_at: string; changes: Counts | null;
  /** Content displayed when Edit began, before a first acknowledged sync. */
  base_seen?: ReadElements | null;
  /** Versioned semantic comparisons; older pending rows need an explicit review. */
  element_semantics?: 1;
  review_required?: { kind: Kind; id: string }[];
  /** This baseline was read from the database, without adopting bundle edits. */
  database_base?: boolean;
  /** Exact untouched bundle rows, retained until the first database read succeeds. */
  bundle_base?: Elements | null;
  /** Database additions pulled conservatively, retained for the details drawer. */
  database_added?: Elements;
  incomplete?: { reason: string; omissions: Record<keyof Elements, string[]> } | null;
  /** Narrowed unsynced elements. Missing fields identify legacy records. */
  pending?: Elements | null; pending_at?: string | null;
  /** Local print recipe, independent of the element outbox. An empty envelope
   * resets page edits; a missing envelope identifies an older draft. */
  print_recipe?: PrintRecipe;
  /** Legacy pre-B1 alias. New links always register the local UUID. */
  linked_uuid?: string; link_offered?: boolean; link_conflict?: boolean; link_candidates?: import('./sync-api').Candidate[];
  /** Opaque hashes returned by the server, never computed by the browser. */
  base_hashes?: Record<keyof Counts, string> | null; synced?: boolean; synced_at?: string;
  source_keys?: string[]; pixels_base?: string | null; pixels_key?: string; pixels_changed?: boolean;
  /** Items the last partial sync held back (contract 2026-11); they stay in the pending changes. */
  held_back?: import('./sync').HeldItem[];
  /** The sync request awaiting a reply: a retry of the same body reuses its id. */
  /** Last lightweight revision check. This never acknowledges local edits. */
  checked_at?: string; server_revision?: number; server_can_edit?: boolean;
  publish_job?: import('./publish-engine').PublishJob | null;
  pending_request?: import('./sync-api').PendingRequest | null;
}
export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & Partial<Pick<Storage, 'length' | 'key'>>;
const target = (storage?: DraftStorage) => storage ?? appStorage;
function arrayAt<T>(storage: DraftStorage, key: string): T[] {
  try { const value: unknown = JSON.parse(storage.getItem(key) || '[]'); return Array.isArray(value) ? value as T[] : []; } catch { return []; }
}
export function readDraft(uuid: string, storage?: DraftStorage): Draft | null {
  try {
    let draft = timed('draft.read-parse', () => JSON.parse(target(storage).getItem(DRAFT_PREFIX + uuid) || 'null') as Draft | null);
    if (draft && draft.element_semantics !== 1 && draft.pending === undefined) {
      const project = storedDraftProject(draft, storage);
      if (project) draft = { ...draft, pending: elementsOf(project) };
    }
    // Older drafts can hold the database's '' for "no artifact"; clean it in memory only.
    return draft ? normalizeDraft(draft.pending ? { ...draft, pending: withoutBlankArtifacts(draft.pending) } : draft) : null;
  } catch { return null; }
}
/** Representation-only legacy noise is safe to clear. Real differences have no
 * reliable edit provenance, so preserve them and require the existing review. */
export function normalizeDraft(draft: Draft): Draft {
  // A held operation already has edit provenance and an existing recovery flow.
  // Do not put it behind the separate review for ambiguous legacy differences.
  const held = new Set((draft.held_back ?? []).map(item => `${heldKind(item.kind)}:${item.id}`));
  if (draft.review_required?.some(item => held.has(`${item.kind}:${item.id}`)))
    draft = { ...draft, review_required: draft.review_required.filter(item => !held.has(`${item.kind}:${item.id}`)) };
  const pending = draft.pending ?? draft.pending_request?.mine;
  if (!pending) return draft;
  const diff = diffElements(draft.base ?? emptyElements(), pending), changes = changeCounts(diff);
  if (draft.base && !hasChanges(changes) && !draft.pending_request && !draft.incomplete && !draft.held_back?.length
    && !pending.spots.some(s => s.grain_link_review?.action === 'review')) {
    return { ...draft, pending: null, pending_at: null, changes, review_required: [], element_semantics: 1 };
  }
  if (draft.element_semantics === 1) return draft.base ? { ...draft, changes } : draft;
  const queued = draft.pending_request?.mine ? diffElements(draft.base ?? emptyElements(), draft.pending_request.mine) : null;
  const review = KINDS.flatMap(kind => [...new Set([diff, ...(queued ? [queued] : [])].flatMap(changes =>
    [...changes[kind].upsert.map(e => e.id), ...changes[kind].delete, ...(kind === 'grains' ? changes.grains.retire : [])]))]
    .filter(id => !held.has(`${kind}:${id}`)).map(id => ({ kind, id })));
  return { ...draft, ...(draft.base ? { changes } : {}), element_semantics: 1, review_required: review };
}
/** Session snapshots can opt into immutable row caching; generic callers may mutate their input. */
export function writeDraft(draft: Draft, storage?: DraftStorage, immutableRows = false): boolean {
  if (!canWrite()) return true;
  try {
    const s = target(storage);
    const saved = immutableRows ? timed('draft.stringify', () => savedDraftJSON(draft)) : null;
    const bytes = saved?.text ?? timed('draft.stringify', () => JSON.stringify(draft));
    const different = s.getItem(DRAFT_PREFIX + draft.uuid) !== bytes;
    if (saved && !storage) appStorage.setItem(DRAFT_PREFIX + draft.uuid, bytes, saved.quoted);
    else s.setItem(DRAFT_PREFIX + draft.uuid, bytes);
    s.setItem(DISCARDED, JSON.stringify(arrayAt<string>(s, DISCARDED).filter(id => id !== draft.uuid)));
    const index = arrayAt<string>(s, DRAFT_INDEX);
    if (!index.includes(draft.uuid)) s.setItem(DRAFT_INDEX, JSON.stringify([...index, draft.uuid]));
    if (different) changed(draft);
    return true;
  } catch { return false; /* the open project's edits remain in memory */ }
}
export function deleteDraft(uuid: string, storage?: DraftStorage): boolean {
  if (!canWrite()) return true;
  try {
    const s = target(storage);
    s.removeItem(DRAFT_PREFIX + uuid);
    s.setItem(DRAFT_INDEX, JSON.stringify(arrayAt<string>(s, DRAFT_INDEX).filter(id => id !== uuid)));
    s.setItem(DISCARDED, JSON.stringify([...new Set([...arrayAt<string>(s, DISCARDED), uuid])]));
    changed();
    return true;
  } catch { return false; }
}
function newDraft(project: Project, server: string | null): Draft {
  return { uuid: project.uuid, name: project.name || project.package.name, server, mount: project.upbdb?.mount_id ?? null, base_revision: null, base: null, element_semantics: 1, updated_at: new Date().toISOString(), changes: null };
}
export function ensureDraft(project: Project, server: string | null, storage?: DraftStorage): Draft {
  const previous = readDraft(project.uuid, storage);
  if (previous) return previous;
  // Creation is in memory only. The caller writes through its tracked save path,
  // where both immediate and IndexedDB failures can be reported to the tab.
  return { ...newDraft(project, server), pending: null, pending_at: null };
}
/** Listing is read-only, including legacy metadata. Adopt only after an explicit Check or a ready open. */
export function listDrafts(server: string | null = null, storage?: DraftStorage): Draft[] {
  try {
    const s = target(storage);
    const keys: string[] = s === appStorage ? appStorage.keys() : [];
    if (s !== appStorage) for (let i = 0; i < (s.length ?? 0); i++) { const key = s.key?.(i); if (key) keys.push(key); }
    const found = new Map<string, Draft>();
    const ids = new Set([...arrayAt<string>(s, DRAFT_INDEX), ...keys.filter(k => k.startsWith(DRAFT_PREFIX)).map(k => k.slice(DRAFT_PREFIX.length))]);
    for (const id of ids) { const draft = readDraft(id, s); if (draft) found.set(id, draft); }
    for (const key of keys.filter(k => k.startsWith('grainatlas.project.') || k.startsWith('grainatlas.copy.'))) {
      try {
        const value = JSON.parse(s.getItem(key) || 'null');
        const project = (key.startsWith('grainatlas.copy.') ? value?.project : value) as Project | null;
        if (!project?.uuid || !project.package?.name || arrayAt<string>(s, DISCARDED).includes(project.uuid)) continue;
        const draft = found.get(project.uuid) ?? { ...newDraft(project, server), element_semantics: undefined };
        const recent = arrayAt<{ id?: string; name?: string; when?: string }>(s, 'grainatlas.recent');
        const when = value.saved_at ?? recent.find(r => r.id === project.uuid || r.name === project.package.name)?.when;
        if (!(draft.source_keys ?? []).includes(key)) found.set(draft.uuid, { ...draft, source_keys: [...(draft.source_keys ?? []), key], ...(when && !draft.source_keys?.length && !draft.base ? { updated_at: when } : {}) });
      } catch { /* one damaged legacy entry must not hide the others */ }
    }
    return [...found.values()].map(draft => {
      if (draft.element_semantics === 1 || draft.pending !== undefined) return draft;
      const project = storedDraftProject(draft, s);
      return project ? normalizeDraft({ ...draft, pending: elementsOf(project) }) : draft;
    });
  } catch { return []; }
}
export function storedDraftProject(draft: Draft, storage?: DraftStorage): Project | null {
  try {
    const s = target(storage);
    // Prefer the newest scoped save; retain every source key for review/discard.
    const projects = (draft.source_keys ?? []).flatMap(key => {
      try {
        const value = JSON.parse(s.getItem(key) || 'null');
        const project = key.startsWith('grainatlas.copy.') ? value?.project : value;
        return project?.uuid === draft.uuid ? [{ project: project as Project, when: value.saved_at ?? '' }] : [];
      } catch { return []; }
    });
    return projects.sort((a, b) => b.when.localeCompare(a.when))[0]?.project ?? null;
  } catch { return null; }
}
/** Track recipes without marking pixels or elements as changed. Preserve raw,
 * newer versions too. Keep an empty envelope after Reset to prevent resurrection. */
export function draftPrintRecipe(project: Project, draft: Draft): Pick<Draft, 'print_recipe'> {
  if (project.uuid !== draft.uuid) return {};
  const recipe = projectPrintRecipe(project, draft.print_recipe);
  return draft.print_recipe === undefined && !Object.keys(recipe).length ? {} : { print_recipe: recipe };
}
/** A published project is not an acknowledgement of this computer's recipe.
 * Never restore the stored copy's elements here: the database supplies those. */
export function keepDraftPrintRecipe(project: Project, draft: Draft | null, storage?: DraftStorage): Project {
  if (!draft || project.uuid !== draft.uuid) return project;
  if (draft.print_recipe !== undefined) return applyPrintRecipe(project, draft.print_recipe, true);
  const stored = storedDraftProject(draft, storage);
  if (stored) applyPrintRecipe(project, projectPrintRecipe(stored));
  return project;
}
/** Keep upsert fields and durable local link review intent; omit display-only metadata. */
export function pendingElements(elements: ReadElements): Elements {
  const changes = diffElements(emptyElements(), elements);
  const reviews = new Map(elements.spots.filter(s => s.grain_link_review).map(s => [s.id, s.grain_link_review]));
  return { spots: changes.spots.upsert.map(s => reviews.has(s.id) ? { ...s, grain_link_review: reviews.get(s.id) } : s), grains: changes.grains.upsert, labels: changes.labels.upsert };
}
/** A cleared pending snapshot must never resurrect an older stored copy. */
export function draftElements(draft: Draft, storage?: DraftStorage): Elements | null {
  if (draft.pending !== undefined) return draft.pending;
  const project = storedDraftProject(draft, storage);
  return project ? elementsOf(project) : null;
}
/** Pending-list eligibility is read-only; unlinked copies remain available for linking. */
export function hasPendingChanges(draft: Draft, storage?: DraftStorage): boolean {
  return draftSyncStatus(draft, storage).pending;
}
/** Only call after the separate, explicit stored-copy deletion confirmation. */
export function deleteDraftCopies(draft: Draft, storage?: DraftStorage): void {
  if (!canWrite()) return;
  try {
    const s = target(storage);
    for (const key of draft.source_keys ?? []) {
      if (!key.startsWith('grainatlas.copy.') && !key.startsWith('grainatlas.project.')) continue;
      const value = JSON.parse(s.getItem(key) || 'null');
      if ((key.startsWith('grainatlas.copy.') ? value?.project : value)?.uuid === draft.uuid) s.removeItem(key);
    }
  } catch { /* storage unavailable */ }
}
