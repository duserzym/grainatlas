import { test, expect } from '@playwright/test';
import { dialogHarness } from './support/dialog-harness';

test.use({ viewport: { width: 1280, height: 800 } });
async function open(page: import('@playwright/test').Page, fail = false) {
  await dialogHarness(page, 'windows');
  await page.evaluate(fail => {
    const w = window as any;
    w.__jobs = []; w.__closed = 0;
    w.__invoke = async () => ({ names: ['Synthetic duplex', 'Synthetic simplex', 'Synthetic unknown'], defaultName: 'Synthetic duplex', capabilities: [
      { name: 'Synthetic duplex', duplex: true, duplexReason: null },
      { name: 'Synthetic simplex', duplex: false, duplexReason: 'This printer does not support two-sided printing.' },
      { name: 'Synthetic unknown', duplex: false, duplexReason: 'Windows could not read this printer’s two-sided capability.' },
    ] });
    w.__mountDialog({ paper: [431.8, 279.4], pages: 3,
      paperBrightness: { enabled: true, gamma: 1.25 }, onchange: () => {}, testStrip: async () => {}, saveStrip: () => {},
      submit: async (job: unknown) => {
        w.__jobs.push(job);
        if (fail) throw new Error('Windows did not retain the requested printing sides. No job was sent.');
        await new Promise(resolve => { w.__finishJob = resolve; });
      }, close: () => { w.__closed++; void w.__unmountDialog(); } });
  }, fail);
}

for (const mode of ['oneSided', 'longEdge', 'shortEdge'] as const) {
  test(`submits exactly one ${mode} job, including repeated Enter while pending`, async ({ page }) => {
    await open(page);
    const dialog = page.getByRole('dialog', { name: 'Print sheets' });
    await expect(dialog.getByRole('switch', { name: 'Two-sided' })).not.toBeChecked();
    if (mode !== 'oneSided') {
      await dialog.getByRole('switch', { name: 'Two-sided' }).check();
      await dialog.getByLabel('Binding edge').selectOption(mode);
    }
    await dialog.getByLabel('Copies').fill('2');
    await dialog.getByLabel('Pages', { exact: true }).fill('1-3');
    await dialog.getByRole('button', { name: 'Print', exact: true }).click();
    await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
    expect(await page.evaluate(() => (window as any).__jobs)).toEqual([{ printer: 'Synthetic duplex', copies: 2, pageRanges: '1-3', duplex: mode }]);
    await page.evaluate(() => (window as any).__finishJob());
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__closed)).toBe(1);
  });
}

test('disables unsupported and unknown duplex, resetting to single-sided on queue change', async ({ page }) => {
  await open(page);
  const dialog = page.getByRole('dialog', { name: 'Print sheets' });
  const sides = dialog.getByRole('switch', { name: 'Two-sided' });
  await sides.check();
  await dialog.getByLabel('Printer').selectOption('Synthetic simplex');
  await expect(sides).toBeDisabled(); await expect(sides).not.toBeChecked();
  await expect(dialog.getByTestId('windows-duplex-note')).toContainText('does not support');
  await expect(dialog.getByLabel('Binding edge')).toHaveCount(0);
  await dialog.getByLabel('Printer').selectOption('Synthetic unknown');
  await expect(sides).toBeDisabled();
  await expect(dialog.getByTestId('windows-duplex-note')).toContainText('could not read');
  await dialog.getByLabel('Printer').selectOption('Synthetic duplex');
  await expect(sides).toBeEnabled(); await expect(sides).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__jobs)).toEqual([]);
});

test('keeps a read-back failure visible without automatic retry', async ({ page }) => {
  await open(page, true);
  const dialog = page.getByRole('dialog', { name: 'Print sheets' });
  await dialog.getByRole('button', { name: 'Print', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('No job was sent');
  expect(await page.evaluate(() => (window as any).__jobs.length)).toBe(1);
  await expect(dialog.getByRole('button', { name: 'Print', exact: true })).toBeEnabled();
});
