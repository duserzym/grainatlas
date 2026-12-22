import { describe, expect, it } from 'vitest';
import { detailsFields, headerField, normaliseSampleName, parseTsv, previewDetailsPaste, suggestColumns, type PasteField } from './sample-details-paste';
import type { SampleDetails } from './sample-details';

const samples = ['Synthetic 01', 'Synthetic 02'];
const details: Record<string, SampleDetails> = { 'Synthetic 01': { mineral: 'zircon', note: 'Keep this', age: '100 Ma' }, 'Synthetic 02': {} };
const columns: PasteField[] = ['sample', 'mineral', 'note'];
describe('Excel TSV parsing and mapping', () => {
  it('reads CRLF, quoted tabs, embedded newlines, escaped quotes and trailing empty cells', () => {
    expect(parseTsv('\uFEFFSample ID\tNote\tAge\r\n"Synthetic 01"\t"one\ttwo\r\n""three"""\t\r\n'))
      .toEqual([['Sample ID', 'Note', 'Age'], ['Synthetic 01', 'one\ttwo\n"three"', '']]);
    expect(parseTsv('Synthetic 01\t\t')).toEqual([['Synthetic 01', '', '']]);
    expect(parseTsv('Synthetic 01\t""')).toEqual([['Synthetic 01', '']]);
    expect(parseTsv(' \r\n')).toEqual([]);
  });
  it('rejects malformed quotes without creating a partial plan', () => {
    expect(() => parseTsv('Synthetic 01\t"unfinished')).toThrow('incomplete');
    expect(() => parseTsv('Synthetic 01\t"note"oops')).toThrow('Unexpected text');
  });
  it('recognises common header spellings and all supported fields', () => {
    expect(['Sample ID', 'sample_name', 'LAB NO.', 'Rock Type', 'Organization', 'Date collected', 'IGSN', 'Notes'].map(headerField))
      .toEqual(['sample', 'sample', 'lab_number', 'rock_type', 'organisation', 'date', 'igsn', 'note']);
    expect(detailsFields.map(headerField)).toEqual(detailsFields);
    expect(['Sample number', 'sample no.', 'Lab #', 'Batch no.'].map(headerField)).toEqual(['sample', 'sample', 'lab_number', 'batch']);
    expect(headerField('unrecognised')).toBe('');
    expect(headerField('constructor')).toBe('');
    expect(suggestColumns([['Notes', 'Sample ID', 'Mineral'], ['text', 'Synthetic 01', 'zircon']]))
      .toEqual({ hasHeader: true, columns: ['note', 'sample', 'mineral'] });
    expect(suggestColumns([['Synthetic 01', 'zircon', 'text']])).toEqual({ hasHeader: false, columns: ['sample', '', ''] });
  });
});
describe('metadata-only preview and application', () => {
  it('matches case and repeated spaces, preserves empty cells and protects existing values by default', () => {
    const before = structuredClone(details);
    const preview = previewDetailsPaste(parseTsv(' SYNTHETIC   01 \tapatite\t\r\nSynthetic 02\tzircon\tnew'), columns, false, samples, details);
    expect(preview.changes).toEqual([
      { row: 1, sample: 'Synthetic 01', field: 'mineral', oldValue: 'zircon', newValue: 'apatite', apply: false },
      { row: 2, sample: 'Synthetic 02', field: 'mineral', oldValue: '', newValue: 'zircon', apply: true },
      { row: 2, sample: 'Synthetic 02', field: 'note', oldValue: '', newValue: 'new', apply: true },
    ]);
    expect(preview.next['Synthetic 01']).toBe(details['Synthetic 01']);
    expect(preview.next['Synthetic 02']).toEqual({ mineral: 'zircon', note: 'new' });
    expect(preview.changedSamples).toBe(1);
    expect(details).toEqual(before);
  });
  it('replaces only nonempty supplied fields when opted in and never changes unrelated metadata', () => {
    const preview = previewDetailsPaste([['Synthetic 01', 'apatite', '']], columns, false, samples, details, true);
    expect(preview.next['Synthetic 01']).toEqual({ mineral: 'apatite', note: 'Keep this', age: '100 Ma' });
    expect(preview.next['Synthetic 02']).toBe(details['Synthetic 02']);
    expect(preview.changedSamples).toBe(1);
  });
  it('lists every duplicate and unmatched row, with no fuzzy guessing or last-row-wins edits', () => {
    const rows = parseTsv('Synthetic 01\tapatite\n SYNTHETIC  01\tzircon\nSynthetic 03\tzircon\n\tzircon\n\t\nSynthetic 02\tzircon');
    const result = previewDetailsPaste(rows, ['sample', 'mineral'], false, samples, details, true);
    expect(result.issues).toEqual([
      { row: 1, sample: 'Synthetic 01', reason: 'Duplicate row' },
      { row: 2, sample: 'SYNTHETIC  01', reason: 'Duplicate row' },
      { row: 3, sample: 'Synthetic 03', reason: 'Unmatched sample' },
      { row: 4, sample: '', reason: 'Missing sample ID' },
    ]);
    expect(result.next['Synthetic 01']).toBe(details['Synthetic 01']);
    expect(result.changedSamples).toBe(1);
  });
  it('refuses ambiguous existing names and duplicate mappings', () => {
    const preview = previewDetailsPaste([['Synthetic 01', 'zircon']], ['sample', 'mineral'], false, ['Synthetic 01', 'SYNTHETIC  01'], {});
    expect(preview.issues[0].reason).toBe('Ambiguous sample name');
    expect(preview.changedSamples).toBe(0);
    for (const map of [['', 'mineral'], ['sample', 'sample'], ['sample', 'note', 'note'], ['sample']] as PasteField[][]) {
      const invalid = previewDetailsPaste([['Synthetic 01', 'value', 'value']], map, false, samples, details);
      expect(invalid.errors.length).toBeGreaterThan(0);
      expect(invalid.next).toEqual(details);
    }
  });
  it('supports custom column order, ignored columns, headers, ragged rows and every metadata field', () => {
    const all: PasteField[] = ['sample', ...detailsFields, ''];
    const row = ['Synthetic 01', ...detailsFields.map(f => `new ${f}`), 'ignored'];
    const result = previewDetailsPaste([['Sample ID', ...detailsFields, 'ignored'], row, ['Synthetic 02']], all, true, samples, details, true);
    expect(result.issues).toEqual([]);
    expect(result.next['Synthetic 01']).toEqual(Object.fromEntries(detailsFields.map(f => [f, `new ${f}`])));
    expect(result.changes.every(change => change.row === 2)).toBe(true);
    expect(previewDetailsPaste([['note', 'Synthetic 02']], ['note', 'sample'], false, samples, details).next['Synthetic 02'].note).toBe('note');
  });
  it('handles unusual literal sample IDs safely', () => {
    const result = previewDetailsPaste([['__proto__', 'zircon'], ['constructor', 'apatite']], ['sample', 'mineral'], false, ['__proto__', 'constructor'], {});
    expect(Object.getPrototypeOf(result.next)).toBe(Object.prototype);
    expect(Object.hasOwn(result.next, '__proto__')).toBe(true);
    expect(result.next['__proto__']).toEqual({ mineral: 'zircon' });
    expect(result.next.constructor).toEqual({ mineral: 'apatite' });
    expect(normaliseSampleName('  Synthetic\u00a0 01 ')).toBe('synthetic 01');
  });
  it('plans thousands of rows without modifying the inputs', () => {
    const names = Array.from({ length: 10_000 }, (_, i) => `Synthetic ${i}`);
    const rows = names.map(name => [name, 'zircon']);
    const result = previewDetailsPaste(rows, ['sample', 'mineral'], false, names, {});
    expect(result.changedSamples).toBe(10_000);
    expect(result.changes).toHaveLength(10_000);
    expect(result.issues).toEqual([]);
    expect(rows[0]).toEqual(['Synthetic 0', 'zircon']);
  });
});
