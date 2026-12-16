import assert from 'node:assert/strict';
import test from 'node:test';
import { releasePlan } from './release-plan.mjs';
const input = { event: 'push', ref: 'refs/heads/main', dryRun: 'false', tagExists: false, release: null };
test('a new release publishes, existing tags or published releases skip all builds', () => {
  assert.deepEqual(releasePlan(input), { build: true, publish: true });
  for (const existing of [{ tagExists: true }, { release: { draft: false } }]) {
    assert.deepEqual(releasePlan({ ...input, ...existing }), { build: false, publish: false });
  }
});
test('a leftover draft permits recovery', () => {
  assert.deepEqual(releasePlan({ ...input, release: { draft: true } }), { build: true, publish: true });
});
test('dry runs build existing versions on any branch and never publish', () => {
  assert.deepEqual(releasePlan({ ...input, event: 'workflow_dispatch', ref: 'refs/heads/topic', dryRun: 'true', tagExists: true, release: { draft: false } }), { build: true, publish: false });
});
test('publishing dispatches must use main, including when the release exists', () => {
  assert.throws(() => releasePlan({ ...input, event: 'workflow_dispatch', ref: 'refs/heads/topic', tagExists: true }), /must run from main/);
  assert.deepEqual(releasePlan({ ...input, event: 'workflow_dispatch' }), { build: true, publish: true });
});
