import { test, expect } from '@playwright/test';
import { dialogHarness } from './support/dialog-harness';

test.use({ viewport: { width: 1280, height: 800 } });
async function open(page: import('@playwright/test').Page) {
  await dialogHarness(page, 'paste');
  await page.evaluate(() => {
    const w = window as any;
    w.__applied = []; w.__closed = 0;
    w.__mountDialog({ open: true, samples: ['Synthetic 01', 'Synthetic 02'],
      details: { 'Synthetic 01': { mineral: 'zircon', note: 'Keep this' } },
      onapply: (next: unknown) => w.__applied.push(next), onclose: () => { w.__closed++; void w.__unmountDialog(); } });
  });
}

test('previews protected values and excluded rows, then applies once as one parent undo action', async ({ page }) => {
  await open(page);
  const dialog = page.getByRole('dialog', { name: 'Paste sample details' });
  await expect(dialog.getByLabel('Spreadsheet rows')).toBeFocused();
  await dialog.getByLabel('Spreadsheet rows').fill('Sample ID\tMineral\tNote\r\nSynthetic 01\tapatite\t\r\nSynthetic 02\tzircon\t"new\ttext"\r\nSynthetic 03\tzircon\t\r\nSynthetic 04\tzircon\t\r\nsynthetic 04\tapatite\t');
  await expect(dialog.getByLabel('First row is a header')).toBeChecked();
  await expect(dialog.getByRole('status')).toContainText('1 sample to update');
  await expect(dialog.getByRole('region', { name: 'Details preview' })).toContainText('Keep existing');
  await expect(dialog.getByRole('region', { name: 'Excluded rows', exact: true })).toContainText('Unmatched sample');
  await expect(dialog.getByRole('region', { name: 'Excluded rows', exact: true })).toContainText('Duplicate row');
  await dialog.getByLabel('Replace existing values').check();
  await expect(dialog.getByRole('status')).toContainText('2 samples to update');
  const box = await dialog.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(1280); expect(box!.y + box!.height).toBeLessThanOrEqual(800);
  await dialog.getByRole('button', { name: 'Apply details' }).click();
  expect(await page.evaluate(() => (window as any).__applied)).toEqual([{
    'Synthetic 01': { mineral: 'apatite', note: 'Keep this' }, 'Synthetic 02': { mineral: 'zircon', note: 'new\ttext' },
  }]);
  expect(await page.evaluate(() => (window as any).__closed)).toBe(1);
});

test('maps headerless columns, contains Tab, cancels with Escape and restores focus', async ({ page }) => {
  await open(page);
  const dialog = page.getByRole('dialog', { name: 'Paste sample details' });
  await dialog.getByLabel('Spreadsheet rows').fill('Synthetic 02\tzircon');
  await expect(dialog.getByRole('button', { name: 'Apply details' })).toBeDisabled();
  await dialog.getByLabel('Column 2 field').selectOption('mineral');
  await expect(dialog.getByRole('button', { name: 'Apply details' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Apply details' }).focus();
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement?.closest('dialog') !== null)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#opener')).toBeFocused();
  expect(await page.evaluate(() => (window as any).__applied)).toEqual([]);
});
