import { expect, it, vi } from 'vitest';
import type { Core } from './core/core';
const mocks = vi.hoisted(() => ({ create: vi.fn(), save: vi.fn() }));
vi.mock('./print-document', () => ({ createPrintDocument: mocks.create }));
vi.mock('./files', () => ({ savePrintPdf: mocks.save }));
import { paperDocument, savePaperStrip } from './print-paper';
import { DEFAULT_PAPER_BRIGHTNESS } from './paper-brightness';

it('encodes original pages once for browser and Windows documents and waits for images', async () => {
  const source = ['screen'], encoded = ['paper'];
  const decodeImages = vi.fn(async () => {}), cleanup = vi.fn();
  mocks.create.mockReturnValue({ decodeImages, cleanup });
  const core = { paperOutput: vi.fn(async () => encoded) } as unknown as Core;
  for (const enabled of [false, true]) {
    const settings = { enabled, gamma: 1.25 };
    const doc = await paperDocument(core, source, [210, 297], settings);
    expect(core.paperOutput).toHaveBeenLastCalledWith(source, settings);
    expect(mocks.create).toHaveBeenLastCalledWith(encoded, [210, 297]);
    expect(doc.decodeImages).toHaveBeenCalled();
  }
  expect(source).toEqual(['screen']);
  expect(core.paperOutput).toHaveBeenCalledTimes(2);
  decodeImages.mockRejectedValueOnce(new Error('decode failed'));
  await expect(paperDocument(core, source, [210, 297], DEFAULT_PAPER_BRIGHTNESS)).rejects.toThrow('decode failed');
  expect(cleanup).toHaveBeenCalledOnce();
});

it('writes the one-page synthetic strip through the regular PDF encoder without registration', async () => {
  const pages = ['calibration'], bytes = new Uint8Array([37,80,68,70]);
  const core = { paperOutput: vi.fn(async () => pages), pdf: vi.fn(async () => bytes) } as unknown as Core;
  await savePaperStrip(core);
  expect(core.paperOutput).toHaveBeenCalledExactlyOnceWith(null, DEFAULT_PAPER_BRIGHTNESS);
  expect(core.pdf).toHaveBeenCalledExactlyOnceWith(pages);
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith(bytes, 'paper-brightness-test-strip.pdf', null);
});
