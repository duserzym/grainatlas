// Synthetic bundle only. These specs are intentionally written, not run by this task.
import { test, expect } from './mock-session';
import { mockServer, problems, server, projectId, mountId } from './print-fixture';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
test.beforeAll(() => {
  execFileSync('cargo', ['run', '-p', 'grainatlas-core', '--example', 'print_edit_bundle'], { cwd: root, stdio: 'pipe' });
});
for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
  test(`quick layout defaults and sample details fit ${viewport.width} x ${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const unexpected = await mockServer(page);
    await page.goto(`/?server=${encodeURIComponent(server)}&project=${projectId}&mount=${mountId}`);
    await page.getByTestId('edit-copy').click();
    await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: 'Print Layout', exact: true }).click();
    await expect(page.getByRole('radiogroup',{name:'Quick page layouts',exact:true})).toBeVisible();
    await expect(page.getByTestId('quick-layout-strip')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByLabel('Spots', { exact: true })).toHaveValue('placed');
    await expect(page.getByLabel('Margin (mm)', { exact: true })).toHaveValue('8');
    await expect(page.getByLabel('Writing space between rows (mm)', { exact: true })).toHaveValue('9');
    await expect(page.getByLabel('Largest grain on paper (mm)', { exact: true })).toHaveValue('60');
    await expect(page.getByLabel('Grain numbers', { exact: true })).not.toBeChecked();
    await expect(page.getByLabel('Repeated context strip', { exact: true })).not.toBeChecked();
    await page.getByTestId('sample-details').click();
    await page.getByTestId('sample-detail-lab_number').fill('LAB-001');
    await page.getByTestId('sample-detail-mineral').fill('Mineral A');
    await page.getByTestId('sample-detail-note').fill('Synthetic note');
    await expect(page.getByTestId('sample-details-preview')).toContainText('LAB-001');
    expect(await problems(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('sample-details-dialog')).toHaveCount(0);
    await expect(page.getByTestId('sample-details')).toBeFocused();
    await page.getByTestId('sheets').click();
    await expect(page.getByTestId('busy')).toHaveCount(0);
    await expect(page.getByTestId('sheet-stats')).toContainText('every grain whole in a band');
    const download = page.waitForEvent('download');
    await page.getByTestId('export-registration').click();
    const file = await (await download).path();
    const registration = JSON.parse(await readFile(file!, 'utf8'));
    const values = Object.values(registration.sample_metadata) as { lab_number?: string; note?: string }[];
    expect(values.some(v => v.lab_number === 'LAB-001' && v.note === 'Synthetic note')).toBe(true);
    expect(registration.resolution.length).toBeGreaterThan(0);
    for (const band of registration.bands) {
      expect(band.image_rect_mm).toEqual(band.sheet_rect_mm);
      expect(band.frame_rect_mm[0]).toBeLessThanOrEqual(band.image_rect_mm[0]);
      expect(band.frame_rect_mm[2]).toBeGreaterThanOrEqual(band.image_rect_mm[2]);
    }
    expect(unexpected).toEqual([]);
  });
}
