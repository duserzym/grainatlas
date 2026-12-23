import { readDisplayedPageSvg } from './displayed-page';
// Synthetic image bytes only; no port is opened by this spec itself.
import { test, expect } from './mock-session';
import type { Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { generated, root, mockImageServer, projectURL, saveImageProject, type SavedFixture } from './support/image-edit';

test.beforeAll(() => execFileSync('cargo', ['run', '-p', 'grainatlas-core', '--example', 'print_edit_bundle'], { cwd: root, stdio: 'pipe' }));
const screen = (page: Page, name: string) => page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name, exact: true }).click();
async function range(page: Page, id: string, value: number) {
  const slider = page.getByTestId(id);
  // Published controls appear before the asynchronous bundle is editable.
  await expect(slider).toBeEnabled();
  await slider.evaluate((input: HTMLInputElement, v) => {
    input.value = String(v); input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
async function ready(page: Page) {
  await expect(page.getByTestId('busy')).toHaveCount(0);
  await expect(page.getByTestId('export-pdf')).toBeEnabled();
  await expect(page.getByTestId('print-screen-progress')).toHaveCount(0);
  await expect(page.getByTestId('page')).not.toHaveAttribute('data-print-ready','false');
}
async function fixture(): Promise<SavedFixture> {
  return { saved: await readFile(path.join(generated, 'project.json'), 'utf8'), syncOnSave: false };
}
async function open(page: Page, f: SavedFixture) {
  const unexpected = await mockImageServer(page, f);
  await page.goto(projectURL); await page.getByTestId('edit-copy').click();
  return unexpected;
}

test('project tone carries once when reviewed; later edits and reopening preserve every pinned tone', async ({ page }) => {
  const f = await fixture(), p = JSON.parse(f.saved!);
  const atlas = JSON.parse(await readFile(path.join(generated, 'atlas.json'), 'utf8'));
  for (const [id, n] of [['b', 2], ['c', 3], ['d', 4]] as const) {
    p.areas.push({ ...structuredClone(p.areas[0]), id, name: `Image ${id}`, uuid: `30000000-0000-4000-8000-00000000000${n}` });
    atlas.areas.push({ ...structuredClone(atlas.areas[0]), id, name: `Image ${id}`, uuid: p.areas.at(-1).uuid });
  }
  // Legacy neutral entries do not claim ownership, even when every area has one.
  p.grainatlas_ui.tone = Object.fromEntries(p.areas.map((a: any) => [a.id, structuredClone(a.params.tone)]));
  f.saved = JSON.stringify(p); f.bundle = { atlas, files: new Map() };
  const unexpected = await open(page, f); await screen(page, 'Area');
  await expect(page.getByTestId('tone-exposure')).toHaveAttribute('min', '-6');
  await expect(page.getByTestId('tone-contrast')).toHaveAttribute('max', '300');
  await range(page, 'tone-exposure', -3.25); await range(page, 'tone-contrast', 180);
  await expect(page.getByTestId('tone-source')).toHaveText('Tone set for this image.');
  await expect(page.getByTestId('clear-project-tone')).toBeEnabled();
  await page.getByTestId('before-after').click();
  await page.getByTestId('area-b').click();
  await expect(page.getByTestId('before-after')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('tone-source')).toHaveText('Tone carried over from the last image you adjusted.');
  await expect(page.getByTestId('tone-exposure')).toHaveValue('-3.25');
  await expect(page.getByTestId('tone-contrast')).toHaveValue('180');
  await page.getByTestId('area-c').click(); await range(page, 'tone-exposure', -1); await range(page, 'tone-contrast', 75);
  await expect(page.getByTestId('tone-source')).toHaveText('Tone set for this image.');
  await page.getByTestId('area-b').click();
  await expect(page.getByTestId('tone-exposure')).toHaveValue('-3.25');
  await expect(page.getByTestId('tone-contrast')).toHaveValue('180');
  const saved = JSON.parse(await saveImageProject(page));
  expect(saved.grainatlas_ui.tone_defaults.default).toMatchObject({ exposure: -1, contrast: 75 });
  expect(saved.grainatlas_ui.tone_defaults.own.sort()).toEqual(['a', 'b', 'c']);
  expect(saved.grainatlas_ui.tone_defaults.carried).toEqual(['b']);
  // Saving fills in schema defaults; every original value and the grain count must survive.
  expect(saved.grainatlas_ui.grains).toMatchObject(p.grainatlas_ui.grains);
  expect(saved.grainatlas_ui.spots).toEqual(p.grainatlas_ui.spots); expect(saved.upbdb).toEqual(p.upbdb);
  f.saved = JSON.stringify(saved); await page.goto(projectURL); await page.getByTestId('edit-copy').click();
  await screen(page, 'Area');
  for (const [id, exposure, contrast] of [['a','-3.25','180'],['b','-3.25','180'],['c','-1','75']]) {
    await page.getByTestId(`area-${id}`).click();
    await expect(page.getByTestId('tone-exposure')).toHaveValue(exposure); await expect(page.getByTestId('tone-contrast')).toHaveValue(contrast);
  }
  await page.getByTestId('area-b').click();
  await expect(page.getByTestId('tone-source')).toHaveText('Tone carried over from the last image you adjusted.');
  await page.getByTestId('clear-project-tone').click();
  await expect(page.getByTestId('tone-exposure')).toHaveValue('-3.25');
  await page.getByTestId('area-d').click(); await expect(page.getByTestId('tone-source')).toHaveText('No tone set for this image.');
  await expect(page.getByTestId('tone-exposure')).toHaveValue('0');
  await page.getByTestId('area-b').click(); await page.getByTestId('reset-tone').click();
  await expect(page.getByTestId('tone-source')).toHaveText('Tone set for this image.'); await expect(page.getByTestId('tone-exposure')).toHaveValue('0');
  expect(JSON.parse(await saveImageProject(page)).grainatlas_ui.tone_defaults.default).toBeNull();
  expect(unexpected).toEqual([]);
});

test('bulk tone scopes, confirmation, undo, persistence and quiet difference markers', async ({ page }) => {
  const f = await fixture(), p = JSON.parse(f.saved!);
  const atlas = JSON.parse(await readFile(path.join(generated, 'atlas.json'), 'utf8'));
  p.areas[0].sample = 'Sample A';
  for (const [id, n] of [['b',2],['c',3],['d',4],['e',5]] as const) {
    p.areas.push({ ...structuredClone(p.areas[0]), id, name:`Image ${id}`, sample:id === 'b' ? 'Sample A' : 'Sample B', uuid:`30000000-0000-4000-8000-00000000000${n}` });
    atlas.areas.push({ ...structuredClone(atlas.areas[0]), id, name:`Image ${id}`, uuid:p.areas.at(-1).uuid });
  }
  f.saved = JSON.stringify(p); f.bundle = {atlas, files:new Map()};
  const unexpected = await open(page,f); await screen(page,'Area');
  await range(page,'tone-exposure',-1);
  await page.getByTestId('area-b').click(); await range(page,'tone-exposure',-.5);
  await page.getByTestId('area-c').click(); await range(page,'tone-exposure',.5);
  await page.getByTestId('area-a').click();
  await expect(page.getByRole('img',{name:'Tone differs from the other images',exact:true})).toHaveCount(2);
  await expect(page.getByTestId('tone-diff-a')).toHaveAttribute('title','Tone differs from the other images');
  async function apply(scope:string, count:number, accept:boolean) {
    await page.getByRole('button',{name:'Apply tone to all',exact:true}).click();
    const asked = page.waitForEvent('dialog');
    const clicking = page.getByRole('menuitem',{name:scope,exact:true}).click();
    const dialog = await asked;
    expect(dialog.type()).toBe('confirm'); expect(dialog.message()).toContain(`Change tone for ${count} ${count === 1 ? 'image' : 'images'}?`);
    if (accept) await dialog.accept(); else await dialog.dismiss();
    await clicking;
  }
  await apply('All images in this sample',1,false);
  await page.getByTestId('area-b').click(); await expect(page.getByTestId('tone-exposure')).toHaveValue('-0.5');
  await page.getByTestId('area-a').click(); await apply('All images in this sample',1,true);
  await page.getByTestId('area-b').click(); await expect(page.getByTestId('tone-exposure')).toHaveValue('-1');
  await page.getByTestId('area-c').click(); await expect(page.getByTestId('tone-exposure')).toHaveValue('0.5');
  await page.getByTestId('area-a').click(); await apply('All images in this project',3,true);
  await expect(page.getByRole('img',{name:'Tone differs from the other images',exact:true})).toHaveCount(0);
  await screen(page,'Canvas'); await page.keyboard.press('ControlOrMeta+z'); await screen(page,'Area');
  await page.getByTestId('area-c').click(); await expect(page.getByTestId('tone-exposure')).toHaveValue('0.5');
  await page.getByTestId('area-b').click(); await expect(page.getByTestId('tone-exposure')).toHaveValue('-1');
  await screen(page,'Canvas'); await page.keyboard.press('ControlOrMeta+Shift+z'); await screen(page,'Area');
  const saved=JSON.parse(await saveImageProject(page));
  expect(saved.grainatlas_ui.tone_defaults.own.sort()).toEqual(['a','b','c','d','e']);
  expect(saved.grainatlas_ui.tone_defaults.carried ?? []).toEqual([]);
  // Saving fills in schema defaults; every original value and the grain count must survive.
  expect(saved.grainatlas_ui.grains).toMatchObject(p.grainatlas_ui.grains); expect(saved.grainatlas_ui.spots).toEqual(p.grainatlas_ui.spots);
  f.saved=JSON.stringify(saved); await page.goto(projectURL); await page.getByTestId('edit-copy').click(); await screen(page,'Area');
  await expect(page.getByTestId('tone-exposure')).toBeEnabled();
  for (const id of ['a','b','c','d','e']) {
    await page.getByTestId(`area-${id}`).click(); await expect(page.getByTestId('tone-exposure')).toHaveValue('-1');
  }
  await expect(page.getByRole('img',{name:'Tone differs from the other images',exact:true})).toHaveCount(0);
  await screen(page,'Canvas'); await page.getByTestId('edit-copy').click();
  await page.getByRole('dialog',{name:'Leave Edit'}).getByRole('button',{name:'Keep draft'}).click();
  // Outside Edit the Area screen, and with it every tone control, cannot be reached.
  await expect(page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Area',exact:true})).toBeDisabled();
  expect(unexpected).toEqual([]);
});

test('38 grains split into equal bands at one larger per-sample scale', async ({ page }) => {
  const f = await fixture(), p = JSON.parse(f.saved!);
  p.areas[0].pixel_size_nm = 5000; p.areas[0].mosaic.um_per_px = 5;
  const atlas = JSON.parse(await readFile(path.join(generated, 'atlas.json'), 'utf8'));
  atlas.areas[0].um_per_px = 5;
  const seed = p.grainatlas_ui.grains.a[0], grains: any[] = [];
  [3,3,3,3,3,2,2,2,2,3,3,3,3,3].forEach((count, col) => {
    for (let row = 0; row < count; row++) {
      const x = 200 + col * 440, y = 200 + row * 260, n = grains.length + 1;
      grains.push({ ...structuredClone(seed), id: `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`, number: n,
        label: `Grain ${n}`, centroid_um: [x,y], bbox_um: [x-110,y-110,x+110,y+110],
        polygon_um: [[x-110,y-110],[x+110,y-110],[x+110,y+110],[x-110,y+110]], eq_diameter_um: 248, area_um2: 48400 });
    }
  });
  p.grainatlas_ui.grains.a = grains; f.saved = JSON.stringify(p); f.bundle = { atlas, files: new Map() };
  const unexpected = await open(page, f); await screen(page, 'Print Layout');
  await page.getByTestId('sheet-scale').fill(''); await page.getByTestId('sheets').click(); await ready(page);
  const next = page.waitForEvent('download'); await page.getByTestId('export-registration').click();
  const reg = JSON.parse(await readFile((await (await next).path())!, 'utf8'));
  expect(reg.sheet_bodies).toHaveLength(1);
  expect(reg.bands.map((b: any) => b.grains.length)).toEqual([19,19]);
  expect(reg.um_per_mm).toBeLessThan(12.5);
  expect(Object.keys(reg.sample_scales)).toHaveLength(1);
  expect(reg.bands.every((b: any) => b.transform.um_per_mm === reg.um_per_mm)).toBe(true);
  expect(unexpected).toEqual([]);
});

for (const fallback of [false, true]) test(`adjusted editor gray equals sheet image and browser print (${fallback ? 'Canvas2D' : 'WebGL2'})`, async ({ page }) => {
  await page.addInitScript(force => { (window as any).__GRAINATLAS_CANVAS2D__ = force; }, fallback);
  await open(page, await fixture()); await screen(page, 'Area');
  await range(page, 'tone-exposure', -.75); await range(page, 'tone-contrast', 35);
  const editorGray = () => page.locator('.viewer').evaluate(viewer => {
    const src = [...viewer.querySelectorAll('canvas')].find(n => getComputedStyle(n).display !== 'none')!;
    const m = viewer.querySelector<SVGGElement>('.overlay-layer svg > g')?.getScreenCTM(); if (!m) return -1;
    const p = new DOMPoint(1400, 2200).matrixTransform(m), r = src.getBoundingClientRect();
    const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    const ctx = c.getContext('2d')!; ctx.drawImage(src, 0, 0);
    return ctx.getImageData(Math.floor((p.x-r.left)*src.width/r.width), Math.floor((p.y-r.top)*src.height/r.height), 1, 1).data[0];
  });
  await expect.poll(editorGray).toBeGreaterThan(0); await expect.poll(editorGray).toBeLessThan(35);
  let last = -1, stable = 0;
  await expect.poll(async () => { const value = await editorGray(); stable = value === last ? stable + 1 : 0; last = value; return stable; }, { intervals: [100] }).toBeGreaterThanOrEqual(2);
  const gray = last; await screen(page, 'Print Layout');
  await expect(page.getByLabel('denoise (NLM)')).not.toBeChecked(); await expect(page.getByLabel('sharpen', { exact: true })).not.toBeChecked();
  await page.getByTestId('sheet-scale').fill('4'); await page.getByTestId('sheets').click(); await ready(page);
  await expect(page.getByTestId('duplex-note')).toContainText('printer preferences');
  const sample = async (svg: string) => page.evaluate(async text => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const node = doc.querySelector('image:not([data-band-frame]):not([data-foreign-mask])')!;
    const img = new Image(); img.src = node.getAttribute('href') || node.getAttributeNS('http://www.w3.org/1999/xlink','href')!; await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const ctx = c.getContext('2d')!; ctx.drawImage(img,0,0); const gray = ctx.getImageData(2,2,1,1).data[0];
    // The full-width epoxy frame is a 1×1 swatch, so sample inside it.
    const frame = doc.querySelector('image[data-band-frame]')!;
    const fill = new Image(); fill.src = frame.getAttribute('href') || frame.getAttributeNS('http://www.w3.org/1999/xlink','href')!; await fill.decode();
    ctx.clearRect(0,0,c.width,c.height); ctx.drawImage(fill,0,0);
    const background = ctx.getImageData(0,0,1,1).data[0];
    if (background !== gray) throw Error(`Frame ${background} differs from band ${gray}`);
    return gray;
  }, svg);
  const svg = await readDisplayedPageSvg(page);
  expect(await sample(svg)).toBe(gray);
  await page.evaluate(() => { (window as any).__r1Printed = ''; window.print = () => { (window as any).__r1Printed = document.querySelector('#ga-print-root > svg')?.outerHTML; window.dispatchEvent(new Event('afterprint')); }; });
  await page.getByRole('button', { name: 'Print…', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__r1Printed)).toContain('<svg');
  // Paper brightness is on by default and applies to paper only.
  expect(await sample(await page.evaluate(() => (window as any).__r1Printed))).toBe(Math.round(255 * (gray / 255) ** (1 / 1.25)));
  // Off prints exactly the editor gray.
  await page.getByRole('switch', { name: 'Paper brightness', exact: true }).uncheck();
  await page.evaluate(() => { (window as any).__r1Printed = ''; });
  await page.getByRole('button', { name: 'Print…', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__r1Printed)).toContain('<svg');
  expect(await sample(await page.evaluate(() => (window as any).__r1Printed))).toBe(gray);
});
