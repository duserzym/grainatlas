import type { Page } from '@playwright/test';
import { mockSessionRead, mockRevisionRead } from './mock-session';
import { withoutPrintLabelUI } from '../src/lib/print-labels';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const defaultGenerated = path.join(root, 'target/print-edit-bundle');
export const server = 'https://upbdb.test';
export const projectId = '10000000-0000-4000-8000-000000000001';
export const mountId = '20000000-0000-4000-8000-000000000001';
// Serve only the invented bundle and database reads needed to enter Edit and print.
interface SavedFixture { directory?: string; saved?: string; syncOnSave?: boolean; spots?: unknown[]; standalone?: boolean; areaSources?: Record<string, string> }
export async function mockServer(page: Page, fixture: SavedFixture = {}) {
  const generated=fixture.directory ?? defaultGenerated;
  const project = JSON.parse(fixture.saved ?? await readFile(path.join(generated, 'project.json'), 'utf8'));
  const atlas = JSON.parse(await readFile(path.join(generated, 'atlas.json'), 'utf8'));
  const projectId=project.uuid, mountId=project.upbdb.mount_id ?? '20000000-0000-4000-8000-000000000001';
  // The seven-area fixture has distinct ownership but shares procedural pixels.
  const areas = fixture.areaSources ? project.areas.map((area: any) => {
    const source = atlas.areas.find((item: any) => item.id === fixture.areaSources![area.id]);
    if (!source) throw new Error(`Missing invented mosaic for ${area.id}`);
    return { ...source, id: area.id, uuid: area.uuid, name: area.name, sample: area.sample, path: `pyramid/${area.id}`,
      grains: project.grainatlas_ui.grains[area.id].length, spots: 0 };
  }) : atlas.areas;
  const files = fixture.areaSources ? atlas.files.flatMap((file: any) => {
    const source = file.path.match(/^pyramid\/([^/]+)\//)?.[1];
    if (!source) return [file];
    return Object.entries(fixture.areaSources!).filter(([, from]) => from === source)
      .map(([area]) => ({ ...file, path: file.path.replace(`pyramid/${source}/`, `pyramid/${area}/`) }));
  }) : atlas.files;
  if (fixture.spots) project.grainatlas_ui.spots = fixture.spots;
  // Match backgroundBundle: local print preferences never enter a publication.
  const bundleRecord = () => JSON.stringify(withoutPrintLabelUI(fixture.saved ? JSON.parse(fixture.saved) : project));
  const ui = project.grainatlas_ui;
  const hashes = { grains: 'grains-1', spots: 'spots-1', labels: 'labels-1' };
  const unexpected: string[] = [];
  const elements = {
    grains: project.areas.flatMap((area: any) => (ui.grains[area.id] ?? []).map((g: any) => ({ ...g, area_id: area.id, sample: g.sample ?? area.sample ?? area.name, project_uuid: projectId, retired: false, merged_from: [] }))),
    spots: ui.spots.map((s: any) => ({ ...s, project_uuid: projectId, kind: s.kind ?? 'spot', acquisition_ids: [] })),
    labels: ui.labels.map((l: any) => ({ ...l, project_uuid: projectId })),
  };
  await page.addInitScript(({ server, syncOnSave, standalone }) => {
    const w = window as any;
    if (standalone) sessionStorage.setItem('grainatlas.upbdb.token', 'synthetic-token');
    else {
      w.__LAB_SHELL__ = { module: 'grainatlas' };
      w.__TAURI_INTERNALS__ = { invoke: async (cmd: string) => {
        if (cmd === 'bridge_token') return 'synthetic-token';
        return null;
      } };
    }
    localStorage.setItem('grainatlas.upbdb', JSON.stringify({ server, syncOnSave, quality: 100, nasRoot: '' }));
  }, { server, syncOnSave: fixture.syncOnSave ?? true, standalone: fixture.standalone ?? false });
  await page.route(`${server}/**`, async route => {
    const request = route.request(), pathname = new URL(request.url()).pathname;
    const headers = { 'access-control-allow-origin': '*' };
    const json = (value: unknown) => route.fulfill({ json: value, headers });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...headers, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (await mockRevisionRead(route)) return;
    const session = mockSessionRead(request.method(), pathname);
    if (session !== undefined) return json(session);
    if (request.method() === 'GET') {
      if (pathname === '/v1/mounts') return json([{ id: mountId, label: 'mount A', mount_type: 'epoxy_1in', grain_count: elements.grains.length, spot_count: elements.spots.length, can_edit: true }]);
      if (pathname === '/v1/atlas/projects' || pathname === '/v1/sessions') return json([]);
      if (pathname.startsWith(`/atlas/projects/${projectId}/`)) {
        const relative = pathname.slice(`/atlas/projects/${projectId}/`.length);
        if (!['atlas.json', ...files.map((f: any) => f.path)].includes(relative)) throw new Error(`Unexpected bundle path ${relative}`);
        // Serve the published record with the same invented image bundle.
        if (relative === 'project.json' && bundleRecord()) return route.fulfill({ headers, body: bundleRecord(), contentType: 'application/json' });
        if (relative === 'atlas.json' && bundleRecord()) return json({ ...atlas, areas, files: files.map((f: any) => f.path === 'project.json' ? { ...f, size: Buffer.byteLength(bundleRecord()!), sha256: createHash('sha256').update(bundleRecord()!).digest('hex') } : f) });
        const source = relative.replace(/^pyramid\/([^/]+)\//, (prefix, area: string) => fixture.areaSources?.[area] ? `pyramid/${fixture.areaSources[area]}/` : prefix);
        return route.fulfill({ headers, body: await readFile(path.join(generated, source)), contentType: relative.endsWith('.webp') ? 'image/webp' : 'application/json' });
      }
      if (pathname === `/v1/atlas/projects/${projectId}`) return json({ project_uuid: projectId, mount_id: mountId, mount_label: 'mount A', name: project.name,
        package_name: project.package.name, atlas_version: 1, atlas_bundle_id: 'bundle-1', revision: 1,
        counts: { spots: elements.spots.length, grains: elements.grains.length, labels: elements.labels.length, grains_retired: 0, grains_without_atlas_id: 0 }, hashes, can_edit: true, current_project_uuid: projectId,
        project_uuids: [{ project_uuid: projectId, name: project.name, package_name: project.package.name, is_current: true }] });
      if (pathname === `/v1/atlas/projects/${projectId}/elements`) return json({ ...elements, mount_id: mountId, revision: 1, hashes, project_uuids: [projectId], current_project_uuid: projectId });
      if (pathname === `/v1/mounts/${mountId}/results`) return json({ mount_id: mountId, spots: [] });
      if (pathname === `/v1/mounts/${mountId}/changes`) return json({ mount_id: mountId, revision: 1, since: 1, changes: [] });
    }
    unexpected.push(`${request.method()} ${pathname}`);
    return route.fulfill({ status: 404, headers, json: { detail: 'Unexpected synthetic endpoint' } });
  });
  return unexpected;
}

export function problems(page: Page) {
  return page.evaluate(() => {
    const W = innerWidth, H = innerHeight, out: string[] = [];
    const name = (e: Element) => `${e.tagName.toLowerCase()}.${[...e.classList].filter((c) => !c.startsWith('svelte-')).join('.')}${e.getAttribute('data-testid') ? '#' + e.getAttribute('data-testid') : ''} "${(e.textContent || '').trim().slice(0, 24)}"`;
    const inScroller = (e: Element) => {
      for (let a = e.parentElement; a; a = a.parentElement) {
        const o = getComputedStyle(a).overflowY;
        if ((o === 'auto' || o === 'scroll') && a.scrollHeight > a.clientHeight + 1) return true;
      }
      return false;
    };
    const hidden = (e: Element) => !!e.closest('details:not([open])') && !e.closest('summary') || !(e as HTMLElement).checkVisibility?.();
    const de = document.documentElement;
    if (de.scrollWidth > W + 1 || de.scrollHeight > H + 1) out.push(`page scrolls (${de.scrollWidth}x${de.scrollHeight})`);
    for (const e of document.querySelectorAll('.glass, aside, section, header, nav, main')) {
      const r = e.getBoundingClientRect();
      if (!r.width || hidden(e) || inScroller(e)) continue;
      if (r.right > W + 1 || r.bottom > H + 1 || r.left < -1 || r.top < -1) out.push(`outside the window: ${name(e)}`);
      const cs = getComputedStyle(e);
      if (cs.overflowY === 'hidden' && e.scrollHeight > e.clientHeight + 2) out.push(`cut off at the bottom: ${name(e)}`);
    }
    for (const e of document.querySelectorAll('button, input, select, textarea')) {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || hidden(e) || inScroller(e)) continue;
      if (r.right > W + 1 || r.bottom > H + 1) out.push(`control out of reach: ${name(e)}`);
    }
    return out;
  });
}

