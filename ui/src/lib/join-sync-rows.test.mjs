import assert from 'node:assert/strict';
import test from 'node:test';
import '../../../scripts/perf/store-loader.mjs';
import { freezeRow } from './freeze-rows.ts';
import { emptyElements } from './sync.ts';
const { current } = await import('./store.svelte.ts');

test('sync merge restores local-only history without mutating shared frozen server rows', () => {
  const grain = { id: 'invented-grain', area_id: 'invented-area', number: 1, polygon_um: [[0, 0], [1, 0], [0, 1]], centroid_um: [0.3, 0.3], area_um2: 0.5, sample: 'invented' };
  const server = { ...emptyElements(), grains: [freezeRow(grain)] };
  const local = { ...emptyElements(), grains: [{ ...grain, split_from: 'local-parent', merged_from: ['local-merge'] }] };
  const before = JSON.stringify(server);
  const merge = current().sync.mergeLocal(server, local, server);
  assert.equal(JSON.stringify(server), before);
  assert.deepEqual(merge.combined.grains, local.grains);
  assert.notEqual(merge.combined.grains[0], grain);
});
