import assert from 'node:assert/strict';
import test from 'node:test';
import { placementHarness } from '../../../scripts/perf/placement-profile.mjs';

test('real 1050-grain / 350-spot releases do no polygon, recipe or tone scan work', async t => {
  // Enable outline-dependent processing and retain a large edited base plan.
  // The actual window tone listener must not drain the queued project/draft.
  const h = await placementHarness({ normalise: true, recipe: true });
  t.after(h.dispose);
  for (const key of ['polygonKeys', 'recipeCopies', 'toneScans']) {
    assert.ok(h.initialCounts[key] > 0, `${key} instrumentation observes initial work`);
  }
  const grains = h.app.grains, before = h.app.spots;
  for (let i = 0; i < 12; i++) await h.place(i);
  assert.equal(h.app.grains, grains);
  assert.deepEqual(h.app.spots.slice(0, 350), before);
  assert.equal(h.app.spots.length, 362);
  assert.equal(h.counts.historySnapshots, 12, 'each placement still has its own Undo');
  for (const key of ['polygonKeys', 'recipeCopies', 'toneScans']) {
    assert.equal(h.counts[key] ?? 0, 0, `${key} only runs when its inputs change`);
  }
  // Durable background work still runs at an explicit storage boundary.
  h.drain();
  assert.ok(h.counts.recipeCopies > 0);
  const old = h.app.undoStack[0].print_sheets;
  const copied = h.counts.recipeCopies;
  h.app.project.print_sheets = Object.freeze({...h.app.project.print_sheets, params:{...h.app.project.print_sheets.params,planner_version:2}});
  h.app.checkpoint();
  assert.equal(h.counts.recipeCopies,copied,'an immutable replacement needs no deep checkpoint copy');
  assert.equal(h.app.undoStack.at(-1).print_sheets,h.app.project.print_sheets,'history shares the new immutable recipe');
  assert.equal(old.params.planner_version, 3, 'earlier Undo entries retain their isolated recipe');
  assert.equal(h.app.undoStack.at(-1).print_sheets.params.planner_version, 2);
});
