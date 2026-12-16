import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { github } from './release-github.mjs';

const version = process.env.RELEASE_VERSION, sha = process.env.RELEASE_SHA;
assert.match(version, /^\d+\.\d+\.\d+(?:\+[0-9A-Za-z.-]+)?$/);
assert.match(sha, /^[0-9a-f]{40}$/);
const tag = `v${version}`;
const gh = (...args) => execFileSync('gh', args, { stdio: 'inherit' });
assert.equal(await github(`releases/tags/${tag}`, { missing: true }), null, 'A published release already exists; refusing to overwrite it');
// The tag lookup never returns drafts, so find leftovers in the release list. Any tag stays and is checked below.
for (const draft of (await github('releases?per_page=100')).filter((r) => r.draft && r.tag_name === tag)) {
  gh('api', '-X', 'DELETE', `repos/${process.env.GITHUB_REPOSITORY}/releases/${draft.id}`);
}
try {
  const tagged = execFileSync('git', ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  assert.equal(tagged, sha, 'Existing tag points to a different commit');
} catch (error) { if (error.status !== 128) throw error; }
const assets = readdirSync('dist').sort().map((name) => `dist/${name}`);
assert.equal(assets.length, 10);
gh('release', 'create', tag, '--draft', '--target', sha, '--title', `GrainAtlas ${version}`, '--notes-file', 'release-body.md', ...assets);
gh('release', 'edit', tag, '--draft=false', '--latest');
const wanted = readFileSync('dist/latest.json');
for (let attempt = 1; attempt <= 12; attempt++) {
  try {
    const response = await fetch('https://github.com/duserzym/grainatlas/releases/latest/download/latest.json', {
      headers: { 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(60_000),
    });
    if (response.ok && Buffer.from(await response.arrayBuffer()).equals(wanted)) {
      console.log(`Published ${tag}; live latest.json is identical.`);
      process.exit(0);
    }
  } catch { /* GitHub's latest redirect can lag publication. */ }
  if (attempt < 12) await new Promise((done) => setTimeout(done, 10_000));
}
throw new Error('Release was published, but the live latest.json did not match within 12 attempts. Inspect GitHub; do not recreate the release.');
