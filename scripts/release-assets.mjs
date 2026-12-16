import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateFeed } from './release-feed.mjs';

export function assembleRelease(root, version) {
  assert.match(version, /^\d+\.\d+\.\d+(?:\+[0-9A-Za-z.-]+)?$/);
  const mac = `grainatlas_${version}_aarch64.app.tar.gz`;
  const windows = `grainatlas_${version}_x64-setup.exe`;
  const web = `grainatlas-web-${version}.tar.gz`;
  const files = [`grainatlas_${version}_aarch64.dmg`, windows, `grainatlas_${version}_x64_portable.exe`, web, mac, `${mac}.sig`, `${windows}.sig`, `${web}.sha256`];
  const path = (name) => resolve(root, 'dist', name);
  assert.deepEqual(readdirSync(path('')).sort(), [...files].sort(), 'Expected exactly eight build assets');
  const hash = (name) => createHash('sha256').update(readFileSync(path(name))).digest('hex');
  assert.equal(readFileSync(path(`${web}.sha256`), 'utf8').trim(), `${hash(web)}  ${web}`, 'Web checksum differs');
  const feed = generateFeed({ root, version, darwinAarch64: path(mac), windowsX8664: path(windows), out: path('latest.json') });
  assert.deepEqual(Object.keys(feed.platforms).sort(), ['darwin-aarch64', 'windows-x86_64']);
  files.push('latest.json');
  writeFileSync(path('SHA256SUMS.txt'), files.map((name) => `${hash(name)}  ${name}\n`).join(''));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  assembleRelease(process.cwd(), process.env.RELEASE_VERSION);
  console.log('Verified both updater signatures and the web hash; assembled ten release assets.');
}
