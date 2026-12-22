import type { Core } from './core/core';
import { createPrintDocument } from './print-document';
import { DEFAULT_PAPER_BRIGHTNESS, type PaperBrightness } from './paper-brightness';
import { savePrintPdf } from './files';

/** Browser and Windows printing share the same final encoding as PDF output. */
export async function paperDocument(core: Core, source: string[], paper: [number, number], settings: PaperBrightness) {
  const pages = await core.paperOutput(source, settings);
  const doc = createPrintDocument(pages, paper);
  try { await doc.decodeImages(); return doc; }
  catch (error) { doc.cleanup(); throw error; }
}

export async function savePaperStrip(core: Core) {
  const pages = await core.paperOutput(null, DEFAULT_PAPER_BRIGHTNESS);
  await savePrintPdf(await core.pdf(pages), 'paper-brightness-test-strip.pdf', null);
}
