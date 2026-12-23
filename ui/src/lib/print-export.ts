import type { LayoutResult, Progress } from './core/types';
import type { PrintQuality } from './print-quality';

export function assertPrintPages(pages: string[]) {
  if (pages.some(page => /grainatlas-(?:band|frame):/.test(page)))
    throw new Error('Sheet pictures are not ready. Resume preview and try again.');
  return pages;
}
/** Capture one job before any await. Every export and sidecar uses this source. */
export async function printExport(result: LayoutResult, quality: PrintQuality | null,
  progress: (p: Progress) => void, cancelled: () => boolean) {
  if (result.job_id) {
    if (!quality || quality.job !== result.job_id) throw new Error('Print sheets are not ready. Make print sheets again.');
    await quality.wait(progress,cancelled);
    const pages=assertPrintPages(await quality.core.printPages(quality.job));
    if (pages.length !== result.pages.length) throw new Error(`Print page count changed: expected ${result.pages.length}, received ${pages.length}. Make print sheets again.`);
    if (cancelled()) throw new Error('cancelled');
    if (!quality.summary) throw new Error('Print registration is not ready. Try again.');
    return {pages,summary:quality.summary,quality};
  }
  // Legacy complete SVGs and pick lists have no deferred job.
  return {pages:assertPrintPages(result.pages),summary:null,quality:null};
}
