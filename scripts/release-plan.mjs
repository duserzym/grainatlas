import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { github, githubHeaders } from './release-github.mjs';
import { releaseNotes } from './release-feed.mjs';

export function releasePlan({ event, ref, dryRun, tagExists, release }) {
  const dry = event === 'workflow_dispatch' && dryRun === 'true';
  if (event === 'workflow_dispatch' && !dry && ref !== 'refs/heads/main') throw new Error('Publishing dispatches must run from main');
  const exists = tagExists || (release && !release.draft);
  return { build: dry || !exists, publish: !dry && !exists };
}

export async function bridgeCommitSha() {
  const bridge = await fetch('https://api.github.com/repos/duserzym/upblab/commits/HEAD', {
    headers: githubHeaders(),
    signal: AbortSignal.timeout(60_000),
  });
  if (!bridge.ok) throw new Error(`Public bridge lookup: HTTP ${bridge.status}`);
  const sha = (await bridge.json()).sha;
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Invalid bridge commit SHA');
  return sha;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const version = execFileSync(process.execPath, ['scripts/check-version.mjs'], { encoding: 'utf8' }).trim();
  releaseNotes(process.cwd(), version);
  const tag = `v${version}`;
  const [ref, release] = await Promise.all([
    github(`git/ref/tags/${encodeURIComponent(tag)}`, { missing: true }),
    github(`releases/tags/${encodeURIComponent(tag)}`, { missing: true }),
  ]);
  const plan = releasePlan({ event: process.env.GITHUB_EVENT_NAME, ref: process.env.GITHUB_REF, dryRun: process.env.DRY_RUN, tagExists: !!ref, release });
  // Freeze the public sibling dependency as well as this repository's release SHA.
  let bridgeSha = '';
  if (plan.build) {
    bridgeSha = await bridgeCommitSha();
  }
  if (!/^[0-9a-f]{40}$/.test(process.env.GITHUB_SHA)) throw new Error('Invalid release commit SHA');
  appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nsha=${process.env.GITHUB_SHA}\nbridge_sha=${bridgeSha}\nbuild=${plan.build}\npublish=${plan.publish}\n`);
  console.log(`Version ${version}, commit ${process.env.GITHUB_SHA}: build=${plan.build}, publish=${plan.publish}`);
}
