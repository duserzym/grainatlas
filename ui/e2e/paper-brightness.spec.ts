import type { PrintRegistration } from '../src/lib/core/types';
import type { Draft } from '../src/lib/drafts';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './mock-session';
import { mockServer, server, projectId, mountId, problems } from './print-fixture';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

test.beforeAll(() => {
  execFileSync('cargo', ['run', '-p', 'grainatlas-core', '--example', 'print_edit_bundle'],
    { cwd: fileURLToPath(new URL('../..', import.meta.url)), stdio: 'pipe' });
});

// Decode actual PDF image streams, including the PNG row predictors.
function pdfPixels(pdf: Buffer): number[][] {
  const text = pdf.toString('latin1'), images: number[][] = [];
  let offset = 0;
  while ((offset = text.indexOf('/Subtype /Image', offset)) >= 0) {
    const stream = text.indexOf('stream\n', offset), header = text.slice(text.lastIndexOf(' obj\n', offset), stream);
    const value = (name: string) => Number(header.match(new RegExp(`/${name}\\s+(\\d+)`))![1]);
    const w = value('Width'), h = value('Height'), len = value('Length');
    const data = inflateSync(pdf.subarray(stream + 7, stream + 7 + len));
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const filter = data[y * (w + 1)];
      for (let x = 0; x < w; x++) {
        const i = y * w + x, left = x ? out[i - 1] : 0, above = y ? out[i - w] : 0, corner = x && y ? out[i - w - 1] : 0;
        const p = left + above - corner, a = Math.abs(p - left), b = Math.abs(p - above), c = Math.abs(p - corner);
        const predictor = [0, left, above, Math.floor((left + above) / 2), a <= b && a <= c ? left : b <= c ? above : corner][filter];
        out[i] = data[y * (w + 1) + x + 1] + predictor;
      }
    }
    images.push([...out]); offset = stream + 7 + len;
  }
  return images;
}

async function printedPixels(page: Page, native = false): Promise<number[][]> {
  return page.evaluate(async native => {
    const urls: string[] = native ? (window as any).__paperNativeHrefs : [...document.querySelectorAll('#ga-print-root image')].map(image => image.getAttribute('href') ?? image.getAttributeNS('http://www.w3.org/1999/xlink', 'href')!);
    return Promise.all(urls.map(async url => {
      const img = new Image(); img.src = url; await img.decode();
      const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
      const ctx = canvas.getContext('2d')!; ctx.drawImage(img, 0, 0);
      return [...ctx.getImageData(0, 0, img.width, img.height).data].filter((_, i) => i % 4 === 0);
    }));
  }, native);
}

async function ready(page: Page) {
  await expect(page.getByTestId('export-pdf')).not.toHaveAttribute('title', 'Wait for the strip preview');
  await expect(page.getByTestId('busy')).toHaveCount(0);
}

async function registration(page: Page): Promise<PrintRegistration> {
  await ready(page);
  const downloaded = page.waitForEvent('download');
  await page.getByTestId('export-registration').click();
  return JSON.parse(await readFile((await (await downloaded).path())!, 'utf8'));
}

// Compare the source at its intrinsic size, independently of fit/zoom, focus,
// hover and scrolling. Arrange mode's selection handles are not printed pixels.
async function previewContent(page: Page) {
  return page.getByTestId('page').evaluate(async element => {
    let source: string;
    if (element instanceof HTMLImageElement) {
      source = await (await fetch(element.currentSrc || element.src)).text();
    } else {
      const svg = element.cloneNode(true) as SVGSVGElement;
      svg.querySelectorAll('[data-strip], .selection, .handle, .selection-readout, .box, .guide').forEach(node => node.remove());
      source = new XMLSerializer().serializeToString(svg);
    }
    const hash = async (bytes: Uint8Array | Uint8ClampedArray) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes)))].map(b => b.toString(16).padStart(2, '0')).join('');
    const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml' }));
    try {
      const image = new Image(); image.src = url; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const ctx = canvas.getContext('2d')!; ctx.drawImage(image, 0, 0);
      return { width: canvas.width, height: canvas.height, svg: await hash(new TextEncoder().encode(source)),
        pixels: await hash(ctx.getImageData(0, 0, canvas.width, canvas.height).data) };
    } finally { URL.revokeObjectURL(url); }
  });
}

async function setBrightness(slider: Locator, value: number) {
  await slider.evaluate((input: HTMLInputElement, value) => {
    input.value = String(value); input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

async function savedDraft(page: Page): Promise<Draft | null> {
  return page.evaluate(id => new Promise<Draft | null>((resolve, reject) => {
    const opening = indexedDB.open('grainatlas', 1);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const request = db.transaction('items', 'readonly').objectStore('items').get(`grainatlas.draft.${id}`);
      request.onsuccess = () => { db.close(); resolve(request.result ? JSON.parse(request.result) : null); };
      request.onerror = () => { db.close(); reject(request.error); };
    };
  }), projectId);
}

async function savedPrintRecipe(page: Page) {
  return (await savedDraft(page))?.print_recipe as {
    print_sheets?: { edits?: unknown[] }; print_settings?: { paper_brightness?: { enabled: boolean; gamma: number } };
  } | undefined;
}

async function reopenFromServer(page: Page, mode: 'grains' | 'whole') {
  // Discard every in-memory store/core instance. The fixture still serves its
  // original bundle with no local settings; IndexedDB supplies the draft overlay.
  await page.goto('about:blank');
  await page.goto(`/?server=${encodeURIComponent(server)}&project=${projectId}&mount=${mountId}`);
  await page.getByTestId('edit-copy').click();
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Print Layout', exact: true }).click();
  await page.getByTestId('sheet-mode').selectOption(mode);
  await page.getByTestId('sheets').click();
  await ready(page);
}

for (const mode of ['grains', 'whole'] as const) {
  test(`${mode}: paper changes only printer/PDF pixels once and leaves preview and manual edits intact`, async ({ page }) => {
    const unexpected = await mockServer(page);
    await page.addInitScript(() => { window.print = () => {}; });
    await page.goto(`/?server=${encodeURIComponent(server)}&project=${projectId}&mount=${mountId}`);
    await page.getByTestId('edit-copy').click();
    const nav = page.getByRole('navigation', { name: 'Screens' });
    await nav.getByRole('button', { name: 'Print Layout', exact: true }).click();
    await expect(page.getByRole('switch', { name: 'Paper brightness', exact: true })).toBeChecked();
    await expect(page.getByRole('slider', { name: 'Paper brightness amount' })).toHaveValue('1.25');
    await page.getByTestId('sheet-mode').selectOption(mode);
    if (mode === 'grains') {
      await page.getByTestId('sheet-scale').fill('4');
      await page.getByTestId('sheet-packing').selectOption('packed');
      await page.getByLabel('denoise (NLM)').uncheck();
      await page.getByLabel('sharpen', { exact: true }).uncheck();
    }
    await page.getByTestId('sheets').click();
    await expect(page.getByTestId('print-quality')).toHaveAttribute('data-ready', 'true');
    let edited: PrintRegistration | undefined;
    if (mode === 'grains') {
      await page.getByTestId('arrange-mode').click();
      await ready(page);
      await page.getByTestId('strip-block').first().click({ position: { x: 8, y: 4 } });
      const scale = page.getByLabel('Piece scale', { exact: true });
      await expect(scale).toBeVisible();
      // Match print-arrange.spec.ts: leave room for a legal nudge first.
      await scale.fill('8'); await scale.press('Enter');
      const before = await registration(page);
      await page.getByTestId('strip-block').first().click({ position: { x: 8, y: 4 } });
      await expect(scale).toBeVisible();
      await page.keyboard.press('ArrowDown');
      edited = await registration(page);
      expect(edited.layout).toBe('edited');
      expect(edited.bands[0].sheet_rect_mm[1] - before.bands[0].sheet_rect_mm[1]).toBeCloseTo(1, 4);
    }
    const preview = await previewContent(page);
    if (mode === 'grains') await expect.poll(async () => (await savedPrintRecipe(page))?.print_sheets?.edits?.length ?? 0).toBeGreaterThan(0);
    const storedEdits = mode === 'grains' ? (await savedPrintRecipe(page))?.print_sheets : undefined;
    const on = page.getByRole('switch', { name: 'Paper brightness', exact: true });
    await on.uncheck();
    expect(await previewContent(page)).toEqual(preview);
    const print = page.getByRole('button', { name: 'Print…', exact: true });
    await print.click();
    await expect(page.locator('#ga-print-root image').first()).toBeAttached();
    const off = await printedPixels(page);
    await on.check();
    expect(await previewContent(page)).toEqual(preview);
    await expect(page.getByTestId('export-pdf')).toBeEnabled();
    await print.click();
    await expect(page.locator('#ga-print-root > svg').first()).toHaveAttribute('data-paper-brightness', 'applied');
    const lifted = await printedPixels(page);
    expect(lifted).toEqual(off.map(px => px.map(v => Math.round(255 * (v / 255) ** (1 / 1.25)))));
    expect(await previewContent(page)).toEqual(preview);
    const downloaded = page.waitForEvent('download', { predicate: d => d.suggestedFilename().endsWith('.pdf') });
    await page.getByTestId('export-pdf').click();
    const pdf = pdfPixels(await readFile((await (await downloaded).path())!));
    expect(pdf.length).toBeGreaterThan(0);
    for (const pixels of pdf) expect(lifted).toContainEqual(pixels);
    await setBrightness(page.getByRole('slider', { name: 'Paper brightness amount' }), 1.6);
    await expect.poll(async () => (await savedPrintRecipe(page))?.print_settings?.paper_brightness).toEqual({ enabled: true, gamma: 1.6 });
    await expect.poll(async () => (await savedDraft(page))?.pending).toBeNull();
    if (mode === 'grains') expect((await savedPrintRecipe(page))?.print_sheets).toEqual(storedEdits);
    await reopenFromServer(page, mode);
    await expect(on).toBeChecked();
    await expect(page.getByRole('slider', { name: 'Paper brightness amount' })).toHaveValue('1.6');
    if (edited) {
      const restored = await registration(page);
      expect(restored.layout).toBe('edited');
      expect(restored.bands).toEqual(edited.bands);
    }
    await on.uncheck();
    await expect.poll(async () => (await savedPrintRecipe(page))?.print_settings?.paper_brightness).toEqual({ enabled: false, gamma: 1.6 });
    await expect.poll(async () => (await savedDraft(page))?.pending).toBeNull();
    await reopenFromServer(page, mode);
    await expect(on).not.toBeChecked();
    await expect(page.getByRole('slider', { name: 'Paper brightness amount' })).toHaveValue('1.6');
    if (edited) {
      expect((await savedPrintRecipe(page))?.print_sheets).toEqual(storedEdits);
      expect((await registration(page)).bands).toEqual(edited.bands);
    }
    for (const [width, height] of [[1440, 900], [1280, 800]]) {
      await page.setViewportSize({ width, height });
      expect(await problems(page)).toEqual([]);
    }
    expect(unexpected).toEqual([]);
  });
}

test('the same print dialog provides a one-page labelled strip and editable Windows paper brightness', async ({ page }) => {
  await mockServer(page, { standalone: true });
  await page.goto(`/?server=${encodeURIComponent(server)}&project=${projectId}&mount=${mountId}`);
  await page.getByTestId('edit-copy').click();
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Print Layout', exact: true }).click();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32' });
    (window as any).__TAURI_INTERNALS__ = { invoke: async (command: string) => {
      if (command === 'windows_print_printers') return { names: ['Synthetic printer'], defaultName: 'Synthetic printer' };
      if (command === 'windows_print_document') (window as any).__paperSent = true;
    } };
  });
  await page.getByRole('button', { name: 'Print test strip', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Print sheets' });
  await expect(dialog.getByRole('switch', { name: 'Paper brightness', exact: true })).toBeChecked();
  await setBrightness(dialog.getByRole('slider', { name: 'Paper brightness amount' }), 1.6);
  await expect(page.locator('#ga-print-root > svg')).toHaveCount(1);
  await expect(page.locator('#ga-print-root image')).toHaveCount(10);
  for (const gamma of ['1.00', '1.15', '1.25', '1.40', '1.60']) await expect(page.locator('#ga-print-root')).toContainText(`g = ${gamma}`);
  const before = await printedPixels(page);
  await dialog.getByRole('button', { name: 'Print test strip', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__paperSent)).toBe(true);
  // The calibration's five encoded levels are independent of the current setting.
  expect(before.length).toBe(10);
});


test('Windows submission applies the changed setting once from original whole-area pixels', async ({ page }) => {
  await mockServer(page, { standalone: true });
  await page.goto(`/?server=${encodeURIComponent(server)}&project=${projectId}&mount=${mountId}`);
  await page.getByTestId('edit-copy').click();
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Print Layout', exact: true }).click();
  await page.getByTestId('sheet-mode').selectOption('whole');
  await page.getByTestId('sheets').click();
  await expect(page.getByTestId('print-quality')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('switch', { name: 'Paper brightness', exact: true }).uncheck();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32' });
    (window as any).__TAURI_INTERNALS__ = { invoke: async (command: string) => {
      if (command === 'windows_print_printers') return { names: ['Synthetic printer'], defaultName: 'Synthetic printer' };
      if (command === 'windows_print_document') (window as any).__paperNativeHrefs = [...document.querySelectorAll('#ga-print-root image')].map(image => image.getAttribute('href') ?? image.getAttributeNS('http://www.w3.org/1999/xlink', 'href'));
    } };
  });
  await page.getByRole('button', { name: 'Print…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Print sheets' });
  await expect(dialog.getByRole('button', { name: 'Print', exact: true })).toBeEnabled();
  const off = await printedPixels(page);
  await dialog.getByRole('switch', { name: 'Paper brightness', exact: true }).check();
  await setBrightness(dialog.getByRole('slider', { name: 'Paper brightness amount' }), 1.6);
  await dialog.getByRole('button', { name: 'Print', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await printedPixels(page, true)).toEqual(off.map(px => px.map(v => Math.round(255 * (v / 255) ** (1 / 1.6)))));
});
