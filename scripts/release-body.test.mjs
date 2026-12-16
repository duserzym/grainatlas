import assert from 'node:assert/strict';
import test from 'node:test';
import { contributorCommits, releaseBody } from './release-body.mjs';
const commit = (login, type = 'User') => ({ author: { login, type } });
test('release body credits unique known authors and excludes owner, bots and unknown users', () => {
  const commits = [commit('duserzym'), commit('DUSERZYM'), commit('contributor'), commit('contributor'), commit('other'), commit('build-bot'), commit('claude'), commit('automation', 'Bot'), commit('bad[bot]'), { author: null }, { author: { login: 'unknown' } }];
  assert.equal(releaseBody('- A change.\n', commits, 'duserzym'), '- A change.\n\n**Contributors:** @contributor, @other\n');
});
test('release body omits the contributors line when no known contributor remains', () => {
  assert.equal(releaseBody('- A change.\n', [commit('duserzym'), { author: null }], 'duserzym'), '- A change.\n');
});
test('contributors include every compare page since the previous tag', async () => {
  const paths = [];
  const commits = await contributorCommits('a'.repeat(40), 'v1.2.3', async (path) => {
    paths.push(path);
    return { commits: paths.length === 1 ? Array.from({ length: 100 }, () => commit('first')) : [commit('last')] };
  });
  assert.equal(commits.length, 101);
  assert.match(paths[0], /compare\/v1.2.3\.\.\.[a]{40}\?per_page=100&page=1/);
  assert.match(paths[1], /page=2$/);
  assert.match(releaseBody('Notes', commits, 'owner'), /@first, @last/);
});
test('the first release walks the commit history without a previous tag', async () => {
  const result = await contributorCommits('a'.repeat(40), undefined, async (path) => {
    assert.match(path, /^commits\?sha=/);
    return [commit('first')];
  });
  assert.equal(result.length, 1);
});
