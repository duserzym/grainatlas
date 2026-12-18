import assert from 'node:assert/strict';
import test from 'node:test';
import { bridgeCommitSha, releasePlan } from './release-plan.mjs';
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

for (const token of ['test-token', undefined, '']) {
  test(`public bridge lookup ${token ? 'authenticates with GH_TOKEN' : token === '' ? 'allows an empty GH_TOKEN' : 'works without GH_TOKEN'}`, async t => {
    const previous = process.env.GH_TOKEN;
    t.after(() => {
      if (previous === undefined) delete process.env.GH_TOKEN;
      else process.env.GH_TOKEN = previous;
    });
    if (token === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = token;
    const sha = 'a'.repeat(40);
    const request = t.mock.method(globalThis, 'fetch', async (url, options) => {
      assert.equal(url, 'https://api.github.com/repos/duserzym/upblab/commits/HEAD');
      assert.deepEqual(options.headers, {
        Accept: 'application/vnd.github+json',
        ...(token ? { Authorization: 'Bearer test-token' } : {}),
        'X-GitHub-Api-Version': '2022-11-28',
      });
      assert.ok(options.signal instanceof AbortSignal);
      return Response.json({ sha });
    });
    assert.equal(await bridgeCommitSha(), sha);
    assert.equal(request.mock.callCount(), 1);
  });
}

test('public bridge lookup preserves HTTP errors', async t => {
  for (const status of [403, 429, 500]) {
    t.mock.method(globalThis, 'fetch', async () => new Response('', { status }));
    await assert.rejects(bridgeCommitSha(), { message: `Public bridge lookup: HTTP ${status}` });
  }
});

test('public bridge lookup rejects invalid commit SHAs', async t => {
  for (const sha of [undefined, '', 'a'.repeat(39), 'a'.repeat(41), 'A'.repeat(40), 'g'.repeat(40)]) {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ sha }));
    await assert.rejects(bridgeCommitSha(), { message: 'Invalid bridge commit SHA' });
  }
});
