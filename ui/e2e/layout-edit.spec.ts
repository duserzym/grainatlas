import type { Locator, Page } from '@playwright/test';
import { test, expect } from './mock-session';
import { mockServer, problems, server, projectId, mountId } from './print-fixture';
import { execFileSync } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const projectFile = path.join(root, 'target/print-edit-bundle/project.json');
const route = `/?server=${encodeURIComponent(server)}&project=${projectId}&mount=${mountId}`;
interface Fixture { saved?: string; syncOnSave?: boolean; spots?: unknown[] }

test.beforeAll(async () => {
  // The supervisor prepares the invented bundle; this spec never starts a build.
  await access(projectFile);
});

async function ready(page: Page) {
  await expect(page.getByTestId('busy')).toHaveCount(0);
  await expect(page.getByRole('toolbar', { name: 'Sheet layout editing' })).not.toHaveAttribute('aria-busy', 'true');
}
async function enterPrint(page: Page) {
  await page.goto(route);
  await expect(page.getByTestId('edit-copy')).toHaveText('Edit');
  await page.getByTestId('edit-copy').click();
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Print Layout', exact: true }).click();
}
async function openEditor(page: Page, twoSamples = false, grainCount = 30) {
  const original = JSON.parse(await readFile(projectFile, 'utf8'));
  if (grainCount === 38) {
    const template = original.grainatlas_ui.grains.a[0];
    original.grainatlas_ui.grains.a = Array.from({ length: 38 }, (_, i) => {
      const x = 100 + i % 19 * 35, y = 160 + Math.floor(i / 19) * 800;
      return { ...template, id: `40000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, number: i + 1, label: `A-${i + 1}`, sample: 'A1', bbox_um: [x, y, x + 20, y + 40], polygon_um: [[x, y], [x + 20, y], [x + 20, y + 40], [x, y + 40]], centroid_um: [x + 10, y + 20], area_um2: 800, eq_diameter_um: 32, major_um: 40, minor_um: 20 };
    });
  }
  const g = original.grainatlas_ui.grains.a[0];
  const spot = { id: '50000000-0000-4000-8000-000000000001', area_id: 'a', name: 'A-1-1', sample: 'A1', grain_id: g.id, grain_number: g.number,
    n: 1, x_um: g.centroid_um[0], y_um: g.centroid_um[1], x2_um: null, y2_um: null, diameter_um: 15, kind: 'spot', acquisition_id: '60000000-0000-4000-8000-000000000001', comment: '', created: '', created_by: '' };
  original.grainatlas_ui.spots = [spot];
  if (twoSamples) for (const grain of original.grainatlas_ui.grains.a) grain.sample = grain.number <= 20 ? 'A1' : 'B1';
  const fixture: Fixture = { saved: JSON.stringify(original), syncOnSave: false, spots: [spot] };
  const unexpected = await mockServer(page, fixture);
  await page.route(`${server}/v1/atlas/projects/${projectId}/elements`, handler => {
    const record = fixture.saved ? JSON.parse(fixture.saved) : original;
    return handler.fulfill({ json: {
      grains: record.grainatlas_ui.grains.a.map((grain: any) => ({ ...grain, sample: grain.sample ?? 'A1', area_id: 'a', project_uuid: projectId, retired: false, merged_from: [] })),
      spots: record.grainatlas_ui.spots.map((spot: any) => ({ ...spot, project_uuid: projectId, acquisition_ids: [] })), labels: [], mount_id: mountId, revision: 1,
      hashes: { grains: `grains-${record.grainatlas_ui.grains.a.length}`, spots: 'spots-1', labels: 'labels-1' }, project_uuids: [projectId], current_project_uuid: projectId,
    } });
  });
  await enterPrint(page);
  // Full-width frames at scale 3 put the 30-grain fixture on two pages.
  await page.getByTestId('sheet-scale').fill(grainCount === 38 ? '2' : '3');
  await page.getByTestId('sheet-packing').selectOption('lines');
  // The 38-grain fixture has 32 µm grains, below the default 35 µm filter.
  if (grainCount === 38) await page.getByLabel('Smallest grain (µm)', { exact: true }).fill('0');
  await page.getByLabel('denoise (NLM)').uncheck();
  await page.getByLabel('sharpen', { exact: true }).uncheck();
  await page.getByTestId('sheets').click();
  // Arrange and compact editing hide the automatic-layout statistics.
  await expect(page.getByTestId('page')).toBeVisible();
  // The editing toolbar appears only after Edit layout is chosen.
  await expect(page.getByTestId('busy')).toHaveCount(0);
  await page.getByTestId('layout-edit-mode').click();
  await ready(page);
  return { fixture, unexpected, original };
}
async function printEdits(page: Page): Promise<any> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('grainatlas', 1);
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    try {
      const values = await new Promise<string[]>((resolve, reject) => {
        const request = db.transaction('items').objectStore('items').getAll();
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
      const projects = values.map(value => JSON.parse(value)).map(value => value?.project ?? value).filter(value => value?.uuid);
      return projects.find(value => value.print_sheets)?.print_sheets ?? null;
    } finally { db.close(); }
  });
}
// A ready render can precede the debounced IndexedDB write. Compare the exact
// saved list with the live list before taking a history snapshot.
async function savedEdits(page: Page) {
  await ready(page);
  await expect.poll(async () => {
    const live = JSON.parse(await page.getByTestId('layout-edit-status').getAttribute('data-layout-edits') ?? '[]');
    return JSON.stringify((await printEdits(page))?.edits ?? []) === JSON.stringify(live);
  }).toBe(true);
  return printEdits(page);
}
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Sheet layout editing' });
async function reversible(page: Page, action: () => Promise<unknown>, expected: object, added = 1) {
  await ready(page);
  const before = await savedEdits(page);
  await action();
  await expect.poll(async () => (await printEdits(page))?.edits.length ?? 0).toBe((before?.edits.length ?? 0) + added);
  await expect.poll(async () => (await printEdits(page))?.edits.at(-1)).toMatchObject(expected);
  await ready(page);
  const after = await savedEdits(page);
  expect(after.edits).toHaveLength((before?.edits.length ?? 0) + added);
  await toolbar(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => printEdits(page)).toEqual(before);
  await ready(page);
  await toolbar(page).getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => printEdits(page)).toEqual(after);
  await ready(page);
  return after;
}
async function drag(page: Page, source: Locator, target: Locator) {
  await source.hover();
  const from = await source.boundingBox(), to = await target.boundingBox();
  if (!from || !to) throw new Error('Missing drag surface');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
}
async function pickBand(page: Page, index = 0) {
  const band = page.getByTestId('strip-block').nth(index);
  await band.focus(); await band.press('Space');
  return band;
}
async function saveProject(page: Page) {
  await ready(page);
  const downloaded = page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  const checks = page.getByTestId('checks-continue');
  const needsConfirmation = await Promise.race([downloaded.then(() => false), checks.waitFor({ state: 'visible' }).then(() => true).catch(() => false)]);
  if (needsConfirmation) await checks.click();
  const file = await (await downloaded).path();
  if (!file) throw new Error('Missing saved project');
  return readFile(file, 'utf8');
}

test('grain pointer moves between rows and sheet thumbnails are atomic and undoable', async ({ page }) => {
  await openEditor(page);
  await page.getByTestId('select-grains').click();
  await expect(page.getByTestId('layout-grain').first()).toBeVisible();
  await reversible(page, () => drag(page, page.getByTestId('layout-grain').first(), page.getByTestId('strip-block').nth(1)), { op: 'move_grains', area: 'a', to: { strip: expect.any(Object) } });
  const saved = await reversible(page, () => drag(page, page.getByTestId('layout-grain').first(), page.getByTestId('page-thumb').nth(1)), { op: 'move_grains', to: { sheet: 1 } });
  expect(saved.version).toBe(3); expect(saved.anchors.length).toBeGreaterThan(0);
});

test('several grains can be picked up, moved across rows and sheets, or cancelled by keyboard', async ({ page }) => {
  await openEditor(page);
  await page.getByTestId('select-grains').click();
  const first = page.getByTestId('layout-grain').first(), second = page.getByTestId('layout-grain').nth(1);
  await first.focus(); await first.press('Shift+Space');
  await second.focus(); await second.press('Shift+Space');
  const multi = await reversible(page, async () => {
    await second.press('Space'); await second.press('ArrowDown'); await second.press('Enter');
  }, { op: 'move_grains', grains: expect.any(Array) });
  expect(multi.edits.at(-1).grains).toHaveLength(2);
  // PageDown targets a new band, preserving the sample's scale.
  await reversible(page, async () => {
    const grain = page.getByTestId('layout-grain').first();
    await grain.focus(); await grain.press('Space'); await grain.press('PageDown'); await grain.press('Enter');
  }, { op: 'move_grains', to: { sheet: 1 } });
  const before = await printEdits(page);
  const grain = page.getByTestId('layout-grain').first();
  await grain.focus(); await grain.press('Space'); await grain.press('ArrowDown'); await grain.press('Escape');
  await expect(page.getByTestId('layout-edit-status')).toContainText('cancelled');
  expect(await printEdits(page)).toEqual(before);
});

test('bands support pointer placement, keyboard row and slot order, and thumbnail drops', async ({ page }) => {
  await openEditor(page);
  await reversible(page, () => drag(page, page.getByTestId('strip-block').first(), page.getByTestId('strip-block').nth(1)), { op: 'place', sheet: 0 });
  await reversible(page, async () => {
    const band = await pickBand(page); await band.press('ArrowRight'); await band.press('Enter');
  }, { op: 'place', index: 1 });
  await reversible(page, async () => {
    const band = await pickBand(page); await band.press('ArrowDown'); await band.press('Enter');
  }, { op: 'place', sheet: 0 });
  await reversible(page, () => drag(page, page.getByTestId('strip-block').first(), page.getByTestId('page-thumb').nth(1)), { op: 'move', sheet: 1 });
  await reversible(page, async () => {
    const band = await pickBand(page); await band.press('PageUp'); await band.press('Enter');
  }, { op: 'place', sheet: 0 });
});

test('crop and per-sample scale have keyboard controls and one undo step', async ({ page }) => {
  await openEditor(page);
  const band = page.getByTestId('strip-block').first();
  await band.focus(); await band.press('Space'); await band.press('Escape');
  await reversible(page, async () => {
    const edge = page.getByTestId('crop-edge-2').first();
    await edge.focus(); await edge.press('ArrowRight'); await edge.press('Enter');
  }, { op: 'crop' });
  await reversible(page, async () => {
    await page.getByTestId('sample-scale').fill('5'); await page.getByTestId('sample-scale').press('Tab');
  }, { op: 'scale_sample', um_per_mm: 5 });
  await reversible(page, () => page.getByRole('button', { name: 'Automatic sample scale', exact: true }).click(), { op: 'scale_sample', um_per_mm: null });
});

test('locked source rows and target sheets refuse edits without adding history', async ({ page }) => {
  await openEditor(page);
  await reversible(page, () => page.getByRole('button', { name: 'Lock row 1', exact: true }).click(), { op: 'lock', locked: true, target: { strips: expect.any(Array) } });
  const before = await printEdits(page);
  const band = page.getByTestId('strip-block').first(); await band.focus(); await band.press('Space');
  await expect(page.getByTestId('layout-edit-status')).toContainText('Row is locked');
  expect(await printEdits(page)).toEqual(before);
  await page.getByRole('button', { name: 'Unlock row 1', exact: true }).click(); await ready(page);
  await page.getByTestId('page-thumb').nth(1).click();
  await reversible(page, () => page.getByRole('button', { name: 'Lock sheet 2', exact: true }).click(), { op: 'lock', target: { sheet: 1 }, locked: true });
  await page.getByTestId('page-thumb').first().click();
  const locked = await printEdits(page);
  await drag(page, page.getByTestId('strip-block').first(), page.getByTestId('page-thumb').nth(1));
  await expect(page.getByTestId('layout-edit-status')).toContainText('Sheet is locked');
  expect(await printEdits(page)).toEqual(locked);
});

test('re-run keeps locked row geometry; reset confirms and is undoable', async ({ page }) => {
  await openEditor(page);
  const band = page.getByTestId('strip-block').first();
  const before = await band.evaluate(el => ['x', 'y', 'width', 'height'].map(a => el.getAttribute(a)));
  await page.getByRole('button', { name: 'Lock row 1', exact: true }).click(); await ready(page);
  await reversible(page, () => toolbar(page).getByRole('button', { name: 'Re-run unlocked', exact: true }).click(), { op: 'rerun' });
  expect(await band.evaluate(el => ['x', 'y', 'width', 'height'].map(a => el.getAttribute(a)))).toEqual(before);
  const edited = await printEdits(page);
  await toolbar(page).getByRole('button', { name: 'Reset layout', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Back to automatic', exact: true });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel' }).click(); expect(await printEdits(page)).toEqual(edited);
  await toolbar(page).getByRole('button', { name: 'Reset layout', exact: true }).click();
  await dialog.getByRole('button', { name: 'Drop edits', exact: true }).click();
  await expect.poll(() => printEdits(page)).toBeNull(); await ready(page);
  await toolbar(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => printEdits(page)).toEqual(edited); await ready(page);
  await toolbar(page).getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => printEdits(page)).toBeNull();
});

test('sample order is keyboard editable and saved projects reopen without changing spots, names or links', async ({ page }) => {
  const { fixture, unexpected } = await openEditor(page, true);
  const baseline = JSON.parse(await saveProject(page));
  const samples = page.getByRole('button', { name: /./ }).and(page.locator('[aria-roledescription="movable sample"]'));
  await expect(samples).toHaveCount(2);
  await reversible(page, async () => {
    const target = samples.nth(1), box = await target.boundingBox();
    if (!box) throw new Error('Missing sample reorder target');
    // Reordering uses insertion slots. Drop clearly after B1; a centre drop
    // can fall in its before-slot and correctly leave A1 first.
    await samples.first().dragTo(target, { targetPosition: { x: box.width / 2, y: box.height - 2 } });
  }, { op: 'order_samples', samples: ['B1', 'A1'] });
  const reordered = await reversible(page, () => samples.first().press('Alt+ArrowDown'), { op: 'order_samples', samples: ['A1', 'B1'] });
  fixture.saved = await saveProject(page);
  const saved = JSON.parse(fixture.saved);
  expect(saved.print_sheets).toEqual(reordered);
  for (const field of ['grains', 'spots', 'labels']) expect(saved.grainatlas_ui[field]).toEqual(baseline.grainatlas_ui[field]);
  expect(saved.upbdb).toEqual(baseline.upbdb);
  expect(saved.areas).toEqual(baseline.areas);
  await enterPrint(page);
  await page.getByTestId('sheets').click();
  await ready(page);
  expect(JSON.parse(await saveProject(page)).print_sheets).toEqual(saved.print_sheets);
  await expect(page.getByTestId('dropped-edits')).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

for (const [width, height] of [[1280, 800], [1440, 900]]) {
  test(`layout editing stays inside ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height }); await openEditor(page);
    expect(await problems(page)).toEqual([]);
    const band = await pickBand(page); await band.press('Escape');
    expect(await problems(page)).toEqual([]);
    await page.getByTestId('select-grains').click();
    expect(await problems(page)).toEqual([]);
    for (const name of ['Switch to automatic layout', 'Edit layout', 'Arrange']) {
      await page.getByRole('button', { name, exact: true }).click();
      await expect.poll(() => page.locator('aside.side').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
      expect(await problems(page)).toEqual([]);
    }
  });
}

async function registration(page: Page) {
  await ready(page);
  await expect(page.getByTestId('strip-problems')).toHaveCount(0);
  await expect(page.getByTestId('export-registration')).toBeEnabled();
  const download = page.waitForEvent('download'); await page.getByTestId('export-registration').click();
  const file = await (await download).path(); if (!file) throw new Error('No registration download');
  return JSON.parse(await readFile(file, 'utf8'));
}
async function pageSvg(page: Page) {
  return page.getByTestId('page').evaluate(async el => (await fetch((el as HTMLImageElement).src)).text());
}
async function paintedGeometry(page: Page) {
  return page.getByTestId('page').evaluate(async el => {
    const svg = new DOMParser().parseFromString(await (await fetch((el as HTMLImageElement).src)).text(), 'image/svg+xml');
    return [...svg.querySelectorAll('image:not([data-foreign-mask])')].map(image => ({
      rect: ['x', 'y', 'width', 'height'].map(k => image.getAttribute(k)),
      matrices: Array.from((function* () { for (let p = image.parentElement; p; p = p.parentElement) yield p; })()).map(p => p.getAttribute('transform')).filter(Boolean),
    }));
  });
}
function grainIds(reg: any): string[] { return reg.bands.flatMap((b: any) => b.grains.map((g: any) => g.id)).sort(); }
async function pdfCount(page: Page) {
  const download = page.waitForEvent('download'); await page.getByTestId('export-pdf').click();
  const file = await (await download).path(); if (!file) throw new Error('No PDF download');
  const info = execFileSync('pdfinfo', [file], { encoding: 'utf8' });
  return Number(info.match(/^Pages:\s+(\d+)/m)?.[1]);
}
async function boxSelect(page: Page, targets: Locator) {
  const rects = await targets.evaluateAll(els => els.map(el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom }; }));
  const x = Math.min(...rects.map(r => r.x)) - 4, y = Math.min(...rects.map(r => r.y)) - 4;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(Math.max(...rects.map(r => r.right)) + 4, Math.max(...rects.map(r => r.bottom)) + 4, { steps: 10 });
  await expect(page.getByTestId('selection-box')).toBeVisible(); await page.mouse.up();
}

// Contract 2: page CRUD/reorder/locks, migration, independent scales and export parity.
test('pages can be inserted before or after, reordered, locked, saved and reopened blank', async ({ page }) => {
  const { fixture } = await openEditor(page);
  const before = await page.getByTestId('page-thumb').count();
  await reversible(page, () => page.getByRole('button', { name: 'Add page before Page 1', exact: true }).click(), { op: 'add_sheet', at: 0 });
  await toolbar(page).getByRole('button', { name: 'Undo', exact: true }).click(); await ready(page);
  await reversible(page, () => page.getByRole('button', { name: 'Add page after Page 1', exact: true }).click(), { op: 'add_sheet', at: 1 });
  await expect(page.getByTestId('page-thumb')).toHaveCount(before + 1);
  await expect(page.getByTestId('empty-page-offer')).toBeVisible();
  await reversible(page, () => page.getByTestId('page-thumb').nth(1).press('Alt+ArrowUp'), { op: 'move_sheet', from: 1, to: 0 });
  await reversible(page, () => page.getByRole('button', { name: 'Lock Page 1', exact: true }).click(), { op: 'lock', target: { sheet: 0 }, locked: true });
  await reversible(page, () => toolbar(page).getByRole('button', { name: 'Re-run unlocked', exact: true }).click(), { op: 'rerun' });
  fixture.saved = await saveProject(page);
  await enterPrint(page); await page.getByTestId('sheets').click(); await ready(page);
  await expect(page.getByTestId('page-thumb').first()).toContainText('Empty');
  await expect(page.getByRole('button', { name: 'Unlock Page 1', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await pdfCount(page)).toBe(await page.getByTestId('page-thumb').count());
});

test('removing a populated page confirms, keeps all grains and registered links, and is undoable', async ({ page }) => {
  await openEditor(page);
  const original = JSON.parse(await saveProject(page)), before = await registration(page), count = await page.getByTestId('page-thumb').count();
  await page.getByRole('button', { name: 'Remove Page 1', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove page', exact: true });
  await expect(dialog).toContainText('Move its grains to another page and remove it?');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('page-thumb')).toHaveCount(count);
  await reversible(page, async () => {
    await page.getByRole('button', { name: 'Remove Page 1', exact: true }).click();
    await dialog.getByRole('button', { name: 'Move grains and remove page', exact: true }).click();
  }, { op: 'remove_sheet', sheet: 0, move_content: true });
  const after = await registration(page);
  expect(grainIds(after)).toEqual(grainIds(before)); expect(new Set(grainIds(after)).size).toBe(grainIds(after).length);
  const saved = JSON.parse(await saveProject(page));
  expect(saved.grainatlas_ui.grains).toEqual(original.grainatlas_ui.grains); expect(saved.grainatlas_ui.spots).toEqual(original.grainatlas_ui.spots); expect(saved.upbdb).toEqual(original.upbdb);
  expect(await pdfCount(page)).toBe(await page.getByTestId('page-thumb').count());
});

test('section corners and Use shared scale preserve source data; SVG bars use their actual scale', async ({ page }) => {
  await openEditor(page);
  const before = JSON.parse(await saveProject(page));
  const band = await pickBand(page); await band.press('Escape');
  await reversible(page, async () => {
    const corner = page.getByTestId('section-corner-3').first(); await corner.focus(); await corner.press('ArrowRight');
  }, { op: 'scale_section', um_per_mm: expect.any(Number) });
  await reversible(page, async () => {
    const corner = await page.getByTestId('section-corner-3').first().boundingBox();
    if (!corner) throw new Error('No section corner');
    await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2); await page.mouse.down();
    await page.mouse.move(corner.x + corner.width / 2 + 10, corner.y + corner.height / 2 + 10, { steps: 5 }); await page.mouse.up();
  }, { op: 'scale_section', um_per_mm: expect.any(Number) });
  await reversible(page, async () => {
    await page.getByTestId('section-scale').fill('5'); await page.getByTestId('section-scale').press('Tab');
  }, { op: 'scale_section', um_per_mm: 5 });
  expect(await pageSvg(page)).toContain('Scales differ; see each scale bar');
  // Drawn bar paths are in paper mm (viewBox coordinates), with labels in source µm.
  const bars = await page.evaluate(async () => {
    // Edit layout paints measured decorations in a separate SVG over the image.
    const source = document.querySelector('.measured-layer svg')?.outerHTML ?? await (await fetch((document.querySelector('[data-testid="page"]') as HTMLImageElement).src)).text();
    const svg = new DOMParser().parseFromString(source, 'image/svg+xml');
    return [...svg.querySelectorAll('text')].flatMap(text => {
      const label = text.textContent?.trim().match(/^([\d.]+)\s*µm$/);
      const path = text.closest('[data-page-item]')?.querySelector('[data-bar-um]') ?? text.previousElementSibling;
      const d = path?.getAttribute('d')?.match(/M\s*([-\d.]+)[ ,]+[-\d.]+\s*([hH])\s*([-\d.]+)/);
      let scale = 1;
      for (let group = path?.parentElement; group; group = group.parentElement) {
        const matrix = group.getAttribute('transform')?.match(/matrix\(([^)]+)\)/)?.[1].trim().split(/[ ,]+/).map(Number);
        if (matrix) scale *= Math.hypot(matrix[0], matrix[1]);
      }
      const length = d ? Math.abs(Number(d[3]) - (d[2] === 'H' ? Number(d[1]) : 0)) * scale : 0;
      return label && d ? [{ label: Number(label[1]), length }] : [];
    });
  });
  expect(bars.length).toBeGreaterThanOrEqual((await registration(page)).bands.filter((b: any) => b.sheet === 1).length);
  for (const bar of bars) expect([3, 5].some(k => Math.abs(bar.length - bar.label / k) < 0.05)).toBe(true);
  expect(bars.some(b => Math.abs(b.length - b.label / 5) < 0.05)).toBe(true);
  expect(await pdfCount(page)).toBe(await page.getByTestId('page-thumb').count());
  await reversible(page, () => page.getByRole('button', { name: 'Use shared scale', exact: true }).click(), { op: 'scale_section', um_per_mm: null });
  const saved = JSON.parse(await saveProject(page)); expect(saved.grainatlas_ui.grains).toEqual(before.grainatlas_ui.grains); expect(saved.grainatlas_ui.spots).toEqual(before.grainatlas_ui.spots);
});

test('Move to new page creates a page; an emptied page offers non-blocking removal', async ({ page }) => {
  await openEditor(page);
  const before = await page.getByTestId('page-thumb').count();
  const first = await pickBand(page); await first.press('Escape');
  await reversible(page, () => page.getByRole('button', { name: 'Move to new page', exact: true }).click(), { op: 'place', sheet: before, row: 0 });
  await expect(page.getByTestId('page-thumb')).toHaveCount(before + 1);
  // Moving this sole band away empties the new page, without opening a modal.
  const band = await pickBand(page); await band.press('PageUp'); await band.press('Enter'); await ready(page);
  await page.getByTestId('page-thumb').last().click(); await expect(page.getByTestId('empty-page-offer')).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await reversible(page, () => page.getByRole('button', { name: 'Remove empty page', exact: true }).click(), { op: 'remove_sheet', sheet: before });
});

test('overflow offers Move to new page and never silently removes the section', async ({ page }) => {
  await openEditor(page);
  const band = await pickBand(page); await band.press('Escape');
  await page.getByTestId('section-scale').fill('0.5'); await page.getByTestId('section-scale').press('Tab'); await ready(page);
  await expect(page.getByTestId('strip-problems')).toContainText(/outside|fit|overflow/i);
  await expect(page.getByTestId('strip-problems').getByRole('button', { name: 'Move to new page', exact: true }).first()).toBeVisible();
  const saved = JSON.parse(await saveProject(page)); expect(saved.grainatlas_ui.grains.a).toHaveLength(30);
});

// Contract 3 A/B: hand-edited pages never adopt later grains; unplace never deletes data.
test('new grains and changed outlines leave a locked hand-edited page unchanged and are reported', async ({ page }) => {
  const { fixture } = await openEditor(page);
  const band = await pickBand(page); await band.press('Escape');
  await page.getByTestId('section-scale').fill('5'); await page.getByTestId('section-scale').press('Tab'); await ready(page);
  await page.getByRole('button', { name: 'Lock Page 1', exact: true }).click(); await ready(page);
  // Lock through the editor so the durable local recipe and served copy agree.
  const current = await page.getByTestId('page-thumb').count();
  for (let i = 1; i < current; i++) {
    await page.getByRole('button', { name: `Lock Page ${i + 1}`, exact: true }).click(); await ready(page);
  }
  const frozen = (await registration(page)).bands.filter((b: any) => b.sheet === 1);
  const frozenPaint = await paintedGeometry(page);
  fixture.saved = await saveProject(page); const record = JSON.parse(fixture.saved), template = record.grainatlas_ui.grains.a[0];
  for (let i = 0; i < 3; i++) record.grainatlas_ui.grains.a.push({ ...template, id: `40000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}`, number: 100 + i, label: `new-${i}`, bbox_um: [1200, 2100 + i * 90, 1280, 2180 + i * 90], polygon_um: [[1200, 2100 + i * 90], [1280, 2100 + i * 90], [1280, 2180 + i * 90], [1200, 2180 + i * 90]], centroid_um: [1240, 2140 + i * 90] });
  fixture.saved = JSON.stringify(record);
  await enterPrint(page); await page.getByTestId('sheets').click(); await ready(page);
  expect((await registration(page)).bands.filter((b: any) => b.sheet === 1)).toEqual(frozen);
  await expect(page.getByTestId('unplaced-grains')).toContainText('3 new grains not placed yet');
  await expect(page.getByTestId('export-pdf')).toBeEnabled();
  await reversible(page, () => page.getByRole('button', { name: 'Place them', exact: true }).click(), { op: 'move_grains', to: { sheet: current } });
  const saved = JSON.parse(await saveProject(page)); expect(saved.grainatlas_ui.grains.a).toHaveLength(33);
  fixture.saved = JSON.stringify(saved);
  // Make a registered outline outgrow its old crop; the locked section stays put and reports the problem.
  const changed = JSON.parse(fixture.saved); changed.grainatlas_ui.grains.a[0].bbox_um = [0, 0, 1600, 2400];
  changed.grainatlas_ui.grains.a[0].polygon_um = [[0, 0], [1600, 0], [1600, 2400], [0, 2400]];
  fixture.saved = JSON.stringify(changed); await enterPrint(page); await page.getByTestId('sheets').click(); await ready(page);
  await expect(page.getByTestId('strip-problems')).toContainText(/crop|grain|outline/i);
  // A grain-cut problem blocks registration export. Compare every painted
  // frame/image rectangle and its transform instead of awaiting a blocked file.
  // The Node/wasm and native tests assert full registration mapping equivalence.
  await expect(page.getByTestId('export-registration')).toBeDisabled();
  expect(await paintedGeometry(page)).toEqual(frozenPaint);
  expect(JSON.parse(await saveProject(page)).print_sheets).toEqual(changed.print_sheets);
});

test('Delete unplaces selected grains, keeps names and spot links, and can be undone or placed again', async ({ page }) => {
  await openEditor(page); const before = JSON.parse(await saveProject(page));
  await page.getByTestId('select-grains').click(); const grain = page.getByTestId('layout-grain').first();
  await grain.click();
  await reversible(page, () => grain.press('Delete'), { op: 'unplace_grains', area: 'a', grains: expect.any(Array) });
  await expect(page.getByTestId('unplaced-export-warning')).toContainText('1 unplaced grain'); await expect(page.getByTestId('export-pdf')).toBeEnabled();
  const saved = JSON.parse(await saveProject(page));
  expect(saved.grainatlas_ui.grains).toEqual(before.grainatlas_ui.grains); expect(saved.grainatlas_ui.spots).toEqual(before.grainatlas_ui.spots); expect(saved.upbdb).toEqual(before.upbdb);
  await reversible(page, () => page.getByRole('button', { name: 'Place them', exact: true }).click(), { op: 'move_grains' });
});

// Contract 3 C: selection, one undo per gesture, snapping, alignment and keyboard movement.
test('multi-band and multi-grain thumbnail drags each have one operation per area and one undo step', async ({ page }) => {
  await openEditor(page);
  // The original last page already holds a band: this rigid two-band group
  // cannot fit there. Provide an empty destination to test an accepted drop.
  await page.getByRole('button', { name: 'Add page at end', exact: true }).click(); await ready(page);
  await page.getByTestId('page-thumb').first().click();
  const bands = page.getByTestId('strip-block');
  await bands.first().click({ position: { x: 8, y: 3 } });
  await bands.nth(1).click({ modifiers: ['Shift'], position: { x: 8, y: 3 } });
  const moved = await reversible(page, () => drag(page, bands.first(), page.getByTestId('page-thumb').last()), { op: 'transform' });
  expect(moved.edits.at(-1).pieces).toHaveLength(2);
  await page.getByTestId('select-grains').click();
  const grains = page.getByTestId('layout-grain');
  await grains.first().click(); await grains.nth(1).click({ modifiers: ['Meta'] });
  const selected = await grains.evaluateAll(els => els.filter(el => el.classList.contains('chosen')).map(el => el.getAttribute('data-grain')));
  const placed = await reversible(page, () => drag(page, grains.first(), page.getByTestId('page-thumb').first()), { op: 'move_grains', area: 'a' });
  expect(placed.edits.at(-1).grains.sort()).toEqual(selected.sort());
  const ids = grainIds(await registration(page)); expect(new Set(ids).size).toBe(ids.length);
});

test('Shift/Cmd-click and box selection move several bands in one undo step; Alt disables guides', async ({ page }) => {
  await openEditor(page);
  const bands = page.getByTestId('strip-block');
  await bands.first().click({ position: { x: 8, y: 3 } });
  await bands.nth(1).click({ modifiers: ['Shift'], position: { x: 8, y: 3 } });
  expect(await bands.evaluateAll(els => els.filter(el => el.getAttribute('aria-pressed') === 'true').length)).toBe(2);
  await reversible(page, () => bands.first().press('ArrowRight'), { op: 'transform', pieces: expect.any(Array) });
  await reversible(page, () => bands.first().press('Shift+ArrowDown'), { op: 'transform' });
  await boxSelect(page, bands); expect(await bands.evaluateAll(els => els.every(el => el.getAttribute('aria-pressed') === 'true'))).toBe(true);
  await page.getByTestId('select-grains').click(); await boxSelect(page, page.getByTestId('layout-grain'));
  expect(await page.getByTestId('layout-grain').evaluateAll(els => els.filter(el => el.classList.contains('chosen')).length)).toBeGreaterThan(1);
  await page.getByTestId('select-bands').click();
  const rect = await bands.first().boundingBox(); if (!rect) throw new Error('No band');
  await page.mouse.move(rect.x + 8, rect.y + 3); await page.mouse.down(); await page.mouse.move(rect.x + 9, rect.y + 20, { steps: 5 });
  await expect(page.getByTestId('alignment-guide').first()).toBeVisible();
  await page.keyboard.down('Alt'); await page.mouse.move(rect.x + 10, rect.y + 21); await expect(page.getByTestId('alignment-guide')).toHaveCount(0);
  await page.keyboard.up('Alt'); await page.keyboard.press('Escape'); await page.mouse.up();
  await bands.first().click({ modifiers: ['Meta'], position: { x: 8, y: 3 } });
  expect(await bands.evaluateAll(els => els.filter(el => el.getAttribute('aria-pressed') === 'true').length)).toBeLessThan(await bands.count());
});

test('38 grains reach two equal full-width bands of 19 with a 9 mm white gap in a few edits', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { fixture } = await openEditor(page, false, 38); const before = JSON.parse(await saveProject(page));
  const bands = page.getByTestId('strip-block'); await expect(bands).toHaveCount(2);
  await boxSelect(page, bands);
  await page.getByTestId('band-gap').fill('9');
  // One click scales both sections to the page body and positions them with a measured gap.
  await reversible(page, () => page.getByTestId('full-width-bands').click(), { op: 'move' }, 4);
  const geometry = await bands.evaluateAll(els => els.map(el => ({ x: Number(el.getAttribute('x')), y: Number(el.getAttribute('y')), width: Number(el.getAttribute('width')), height: Number(el.getAttribute('height')), grains: Number(el.getAttribute('data-grain-count')) })).sort((a, b) => a.y - b.y));
  const bodyWidth = Number(await page.locator('svg[aria-label="Strip boxes"] .body').getAttribute('width'));
  expect(geometry.map(g => g.grains)).toEqual([19, 19]);
  for (const g of geometry) expect(g.width).toBeCloseTo(bodyWidth, 3);
  expect(geometry[1].height).toBeCloseTo(geometry[0].height, 3); expect(geometry[1].y - geometry[0].y - geometry[0].height).toBeCloseTo(9, 3);
  expect(new Set(grainIds(await registration(page))).size).toBe(38);
  expect(await pdfCount(page)).toBe(await page.getByTestId('page-thumb').count());
  fixture.saved = await saveProject(page); const saved = JSON.parse(fixture.saved);
  expect(saved.grainatlas_ui.grains).toEqual(before.grainatlas_ui.grains); expect(saved.grainatlas_ui.spots).toEqual(before.grainatlas_ui.spots); expect(saved.upbdb).toEqual(before.upbdb);
  await enterPrint(page); await page.getByTestId('sheets').click(); await ready(page);
  await expect(page.getByTestId('strip-block')).toHaveCount(2); expect(await problems(page)).toEqual([]);
});
