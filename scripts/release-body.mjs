import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { github } from './release-github.mjs';

export function releaseBody(notes, commits, owner) {
  const logins = new Map();
  for (const { author } of commits) {
    const login = author?.login;
    if (!login || author.type !== 'User' || !/^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(login) || /(?:^|-)bot$/i.test(login) || login.toLowerCase() === 'claude' || login.toLowerCase() === owner.toLowerCase()) continue;
    logins.set(login.toLowerCase(), login);
  }
  const names = [...logins.values()].sort((a, b) => a.localeCompare(b, 'en'));
  return `${notes.trimEnd()}\n${names.length ? `\n**Contributors:** ${names.map((name) => `@${name}`).join(', ')}\n` : ''}`;
}

export async function contributorCommits(sha, previous, request = github) {
  const commits = [];
  for (let page = 1; ; page++) {
    const path = previous
      ? `compare/${encodeURIComponent(previous)}...${sha}?per_page=100&page=${page}`
      : `commits?sha=${sha}&per_page=100&page=${page}`;
    const response = await request(path);
    const batch = previous ? response.commits : response;
    commits.push(...batch);
    if (batch.length < 100) return commits;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const sha = process.env.RELEASE_SHA;
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Invalid release SHA');
  let previous;
  try { previous = execFileSync('git', ['describe', '--tags', '--match', 'v*', '--abbrev=0', `${sha}^`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
  catch (error) { if (error.status !== 128) throw error; }
  const commits = await contributorCommits(sha, previous);
  const notes = readFileSync(`release-notes/${process.env.RELEASE_VERSION}.md`, 'utf8');
  writeFileSync('release-body.md', releaseBody(notes, commits, process.env.GITHUB_REPOSITORY.split('/')[0]));
}
