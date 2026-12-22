import { expect, it } from 'vitest';
import { readPaperBrightness, storePaperBrightness } from './paper-brightness';
import { printFingerprint } from './print-cache';

it('defaults old projects on, validates the slider range and persists independently of manual edits', () => {
  expect(readPaperBrightness(undefined)).toEqual({ enabled: true, gamma: 1.25 });
  expect(readPaperBrightness({ paper_brightness: { gamma: NaN } })).toEqual({ enabled: true, gamma: 1.25 });
  expect(readPaperBrightness({ paper_brightness: { gamma: 5 } }).gamma).toBe(1.8);
  const edits = { version: 2, edits: [{ op: 'add_sheet', at: 1 }] };
  const project = { print_sheets: edits, print_settings: { future: 'keep' }, settings: { naming_pattern: 'Synthetic' } };
  const inputs = { identity: ['synthetic'], controls: { scale: 4 }, areas: [], tone: {}, grains: {}, edits: project.print_sheets };
  const before = printFingerprint(inputs);
  storePaperBrightness(project, { enabled: false, gamma: 1.6 });
  expect(project.print_sheets).toBe(edits);
  expect(project.settings).toEqual({ naming_pattern: 'Synthetic' });
  expect(printFingerprint(inputs)).toBe(before);
  const saved = JSON.parse(JSON.stringify(project));
  expect(saved.print_sheets).toEqual(edits);
  expect(saved.print_settings.future).toBe('keep');
  expect(readPaperBrightness(saved.print_settings)).toEqual({ enabled: false, gamma: 1.6 });
});
