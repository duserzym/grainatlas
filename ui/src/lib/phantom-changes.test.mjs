import assert from 'node:assert/strict';
import test from 'node:test';
import { changeCounts, diffElements, emptyElements, firstSyncMerge, mergeElements, storedElement, syncChanges } from './sync.ts';
import { normalizeDraft, readDraft } from './drafts.ts';
import { draftSyncStatus } from './sync-status.ts';
import { syncWireBody } from './sync-wire.ts';

const grain = { id: 'grain', area_id: 'area', number: 1, polygon_um: [[12345.6789123, 0], [20, 0], [0, 20]], centroid_um: [5, 5], area_um2: 1234.56789123 };
const spot = { id: 'spot', area_id: 'area', name: 'Synthetic 1', grain_id: 'grain', x_um: 12345.6789123, y_um: 5, diameter_um: 2 };
const local = () => ({ ...emptyElements(), grains: [structuredClone(grain)], spots: [structuredClone(spot)] });
const rounded = value => JSON.parse(JSON.stringify(value, (_key, v) => typeof v === 'number' ? Number(v.toPrecision(9)) : v));
const draft = (base, pending) => ({ uuid: 'synthetic', name: 'Synthetic', mount: 'mount', server: 'https://synthetic.test', base, base_revision: 63, pending, pending_at: 'old', changes: { grains: 477, spots: 257, labels: 0 }, synced: false, updated_at: 'old' });

test('one semantic comparison handles server metadata, empty lineage, defaults and published precision in diffs, merge and wire selection', () => {
  const base = local();
  base.grains[0] = { ...base.grains[0], server_id: 'server-grain', project_uuid: 'synthetic', retired: false, children: ['child'], split_from: [], merged_from: [], artifact: '' };
  base.spots[0] = { ...base.spots[0], server_id: 'server-spot', project_uuid: 'synthetic', acquisition_ids: ['measurement'], x2_um: null, y2_um: null, kind: 'spot', comment: '' };
  const pending = rounded(local());
  pending.grains[0].split_from = null;
  const zero = { spots: 0, grains: 0, labels: 0 };
  assert.deepEqual(changeCounts(diffElements(base, pending)), zero);
  assert.deepEqual(mergeElements(base, pending, base).differences, []);
  assert.deepEqual(firstSyncMerge(base, pending, base, 'synthetic').conflicts, []);
  const wire = syncWireBody({ project_uuid: 'synthetic', base_revision: 63, mode: 'delta', ...syncChanges('delta', base, pending, base, 'synthetic') });
  assert.deepEqual(wire.spots.upsert, []); assert.deepEqual(wire.grains.upsert, []);
  assert.equal('server_id' in storedElement('grains', base.grains[0]), false);
  assert.equal('children' in storedElement('grains', base.grains[0]), false);
});

test('precision does not hide actual outline, spot name, link or submicrometre coordinate edits', () => {
  for (const edit of [
    value => { value.grains[0].polygon_um.push([4, 7]); },
    value => { value.grains[0].area_um2 += .1; },
    value => { value.spots[0].x_um += .001; },
    value => { value.spots[0].name = 'Edited'; },
    value => { value.spots[0].grain_id = 'other'; },
  ]) {
    const base = local(), pending = local(); edit(pending);
    const counts = changeCounts(diffElements(base, pending));
    assert.equal(counts.spots + counts.grains, 1);
  }
  const base = local(), pending = local();
  base.spots[0].x_um = 1000000; pending.spots[0].x_um = 1000000.1;
  assert.equal(changeCounts(diffElements(base, pending)).spots, 1);
});

test('old representation-only outboxes clear silently while genuinely different registered rows require durable review', () => {
  const clean = normalizeDraft(draft(local(), rounded(local())));
  assert.equal(clean.pending, null); assert.deepEqual(clean.changes, { spots: 0, grains: 0, labels: 0 });
  assert.equal(draftSyncStatus(clean).elements, false);
  for (const kind of ['grains', 'spots']) {
    const pending = local();
    if (kind === 'grains') pending.grains[0].polygon_um.push([8, 9]); else pending.spots[0].name = 'Potential edit';
    const original = draft(local(), pending), migrated = normalizeDraft(original);
    assert.equal(migrated.pending, pending);
    assert.deepEqual(migrated.review_required, [{ kind, id: kind === 'grains' ? 'grain' : 'spot' }]);
    const storage = { getItem: () => JSON.stringify(migrated) };
    assert.deepEqual(readDraft('synthetic', storage).review_required, migrated.review_required);
  }
  const synced = { ...draft(local(), null), changes: { spots: 0, grains: 0, labels: 0 }, synced: true };
  assert.equal(normalizeDraft(synced), synced);
});

test('legacy copies discovered through source keys and old queued requests cannot bypass registered-row review', async () => {
  const { listDrafts } = await import('./drafts.ts');
  const base = local(), pending = local(); pending.spots[0].name = 'Possible old edit';
  const project = { uuid: 'synthetic', name: 'Synthetic', package: { name: 'Synthetic' }, upbdb: {}, areas: [], grainatlas_ui: { grains: { area: pending.grains }, spots: pending.spots, labels: [] } };
  const entries = new Map([['grainatlas.project.Synthetic', JSON.stringify(project)]]);
  const storage = { getItem: key => entries.get(key) ?? null, length: entries.size, key: i => [...entries.keys()][i] };
  const discovered = listDrafts(null, storage)[0];
  assert.equal(discovered.pending.spots[0].name, 'Possible old edit');
  assert.ok(discovered.review_required.some(row => row.kind === 'spots' && row.id === 'spot'));
  const old = { ...draft(base, base), pending_request: { mine: pending } };
  assert.deepEqual(normalizeDraft(old).review_required, [{ kind: 'spots', id: 'spot' }]);
});

test('held operations retain their recovery flow while unrelated ambiguous registered edits still need review', () => {
  const base = local(), pending = local();
  pending.grains[0].polygon_um.push([8, 9]); pending.spots[0].name = 'Possible legacy rename';
  const held_back = [{ kind: 'grain', id: 'grain', op: 'upsert', code: 'spot_outside_grain', related: [{ kind: 'spot', id: 'spot' }] }];
  for (const extra of [{}, { element_semantics: 1, review_required: [{ kind: 'grains', id: 'grain' }, { kind: 'spots', id: 'spot' }] }]) {
    const migrated = normalizeDraft({ ...draft(base, pending), held_back, ...extra });
    assert.equal(migrated.pending, pending); assert.equal(migrated.held_back, held_back);
    assert.deepEqual(migrated.review_required, [{ kind: 'spots', id: 'spot' }], 'related spots do not inherit the held grain\'s edit provenance');
  }
});
