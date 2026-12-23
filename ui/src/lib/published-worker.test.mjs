import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);

test('generated 162 MP mount uses real worker transfers with no UI readback and early coarse areas', async () => {
  const scale = process.env.CI ? 4 : 1;
  const { stdout } = await run(process.execPath, [new URL('./published-loading.bench.mjs', import.meta.url).pathname], {
    env: { ...process.env, PUBLISHED_WORKER: '1' }, timeout: 30_000 * scale,
  });
  const [cache, mount, coarse] = stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(cache.writes, 1); assert.equal(cache.reads, 2544);
  assert.equal(mount.mainReadbacks, 0); assert.equal(mount.loaded, 6);
  // Generous scheduling guard; the exact Windows target needs browser evidence.
  assert.ok(mount.longest_tick_ms < 250 * scale, stdout);
  assert.ok(mount.mount_ms < 10_000 * scale, stdout);
  assert.equal(coarse.coarseAreas, 6); assert.equal(coarse.coarseTiles, 24);
  assert.equal(coarse.coarseBytes, 633_000);
  assert.ok(coarse.first_coarse_ms < 2000 * scale, stdout);
});

test('generated six-area reopen eliminates tile work and preserves every source hash', async () => {
  const scale = process.env.CI ? 4 : 1;
  const { stdout } = await run(process.execPath, [new URL('./published-reuse.bench.mjs', import.meta.url).pathname], {
    timeout: 30_000 * scale,
  });
  const [cold, reopen] = stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual([cold.reads, cold.decodes, cold.readbacks], [2544, 2544, 2544]);
  assert.deepEqual([reopen.reads, reopen.decodes, reopen.readbacks, reopen.ready], [0, 0, 0, 6]);
  assert.equal(reopen.cache_bytes, 162_000_000);
});
