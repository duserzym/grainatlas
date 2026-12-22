import type { SampleDetails } from './sample-details';
export type DetailsField = keyof SampleDetails;
export type PasteField = DetailsField | 'sample' | '';
export const detailsFields: readonly DetailsField[] = [
  'lab_number', 'mineral', 'rock_type', 'age', 'location', 'collector', 'organisation', 'batch', 'date', 'igsn', 'note',
];
export const fieldLabels: Record<Exclude<PasteField, ''>, string> = {
  sample: 'Sample ID', lab_number: 'Lab number', mineral: 'Mineral', rock_type: 'Rock type', age: 'Age',
  location: 'Location', collector: 'Collector', organisation: 'Organisation', batch: 'Batch', date: 'Date', igsn: 'IGSN', note: 'Note',
};
const aliases: Record<string, PasteField> = {
  sample: 'sample', sampleid: 'sample', samplename: 'sample', sampleidentifier: 'sample', sampleno: 'sample', samplenumber: 'sample', id: 'sample', name: 'sample',
  lab: 'lab_number', labnumber: 'lab_number', labnum: 'lab_number', labno: 'lab_number', labid: 'lab_number', laboratorynumber: 'lab_number', laboratoryno: 'lab_number', laboratoryid: 'lab_number',
  mineral: 'mineral', minerals: 'mineral', rocktype: 'rock_type', rock: 'rock_type', lithology: 'rock_type',
  age: 'age', sampleage: 'age', location: 'location', locality: 'location', site: 'location',
  collector: 'collector', collectedby: 'collector', organisation: 'organisation', organization: 'organisation', institution: 'organisation',
  batch: 'batch', batchid: 'batch', batchnumber: 'batch', batchno: 'batch', date: 'date', collectiondate: 'date', datecollected: 'date',
  igsn: 'igsn', note: 'note', notes: 'note', comment: 'note', comments: 'note',
};
export function normaliseSampleName(name: string): string { return name.trim().replace(/\s+/gu, ' ').toLowerCase(); }
export function headerField(value: string): PasteField {
  const key = value.toLowerCase().replace(/[^a-z0-9]/g, '');
  return Object.hasOwn(aliases, key) ? aliases[key] : '';
}

/** Excel TSV, including escaped quotes, embedded tabs/newlines and CRLF. No CSV guessing. */
export function parseTsv(text: string): string[][] {
  if (!text.trim()) return [];
  text = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false, closed = false;
  const cellEnd = () => { row.push(cell); cell = ''; closed = false; };
  const rowEnd = () => { cellEnd(); rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else { quoted = false; closed = true; }
      } else if (c === '\r') { cell += '\n'; if (text[i + 1] === '\n') i++; }
      else cell += c;
    } else if (c === '\t') cellEnd();
    else if (c === '\r' || c === '\n') { rowEnd(); if (c === '\r' && text[i + 1] === '\n') i++; }
    else if (c === '"' && cell === '' && !closed) quoted = true;
    else {
      if (closed) throw new Error('Unexpected text after a quoted cell. Copy the rows from the spreadsheet again.');
      cell += c;
    }
  }
  if (quoted) throw new Error('A quoted cell is incomplete. Copy the rows from the spreadsheet again.');
  if (cell || row.length || closed) rowEnd();
  return rows;
}
export function suggestColumns(rows: string[][]): { hasHeader: boolean; columns: PasteField[] } {
  const width = rows.reduce((n, row) => Math.max(n, row.length), 0);
  const first = rows[0] ?? [];
  const hasHeader = first.some(value => headerField(value) === 'sample');
  // Without headers only the sample column is assumed. Metadata mappings are explicit.
  return { hasHeader, columns: Array.from({ length: width }, (_, i) => hasHeader ? headerField(first[i] ?? '') : i === 0 ? 'sample' : '') };
}
export interface PasteIssue { row: number; sample: string; reason: 'Unmatched sample' | 'Duplicate row' | 'Ambiguous sample name' | 'Missing sample ID' }
export interface DetailsChange {
  row: number; sample: string; field: DetailsField; oldValue: string; newValue: string; apply: boolean;
}
export interface DetailsPreview {
  next: Record<string, SampleDetails>; changes: DetailsChange[]; issues: PasteIssue[]; errors: string[]; changedSamples: number;
}

/** Pure plan. Only exact normalised matches and unique rows can change metadata. */
export function previewDetailsPaste(
  rows: string[][], columns: PasteField[], hasHeader: boolean, samples: string[],
  details: Record<string, SampleDetails>, replaceExisting = false,
): DetailsPreview {
  const result: DetailsPreview = { next: { ...details }, changes: [], issues: [], errors: [], changedSamples: 0 };
  const mapped = columns.filter(Boolean);
  if (columns.filter(field => field === 'sample').length !== 1) result.errors.push('Map exactly one column to Sample ID.');
  if (new Set(mapped).size !== mapped.length) result.errors.push('Each field can be mapped only once.');
  if (!columns.some(field => detailsFields.includes(field as DetailsField))) result.errors.push('Map at least one details column.');
  if (rows.some(row => row.length > columns.length)) result.errors.push('Map every pasted column or choose Ignore.');
  if (result.errors.length) return result;
  const sampleColumn = columns.indexOf('sample');
  const names = new Map<string, Set<string>>();
  for (const name of samples) {
    const key = normaliseSampleName(name);
    if (!names.has(key)) names.set(key, new Set());
    names.get(key)!.add(name);
  }
  const data = rows.map((cells, index) => ({ cells, row: index + 1 }))
    .slice(hasHeader ? 1 : 0).filter(({ cells }) => cells.some(cell => cell.trim()));
  const counts = new Map<string, number>();
  for (const { cells } of data) {
    const key = normaliseSampleName(cells[sampleColumn] ?? '');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const changed = new Set<string>();
  for (const { cells, row } of data) {
    const raw = (cells[sampleColumn] ?? '').trim(), key = normaliseSampleName(raw);
    const matches = names.get(key);
    const reason = !key ? 'Missing sample ID' : counts.get(key)! > 1 ? 'Duplicate row'
      : !matches ? 'Unmatched sample' : matches.size !== 1 ? 'Ambiguous sample name' : null;
    if (reason) { result.issues.push({ row, sample: raw, reason }); continue; }
    const sample = [...matches!][0];
    const old = Object.hasOwn(details, sample) ? details[sample] : {};
    const next: SampleDetails = { ...old };
    columns.forEach((field, i) => {
      if (!field || field === 'sample') return;
      const newValue = (cells[i] ?? '').trim(), oldValue = old[field] ?? '';
      if (!newValue || newValue === oldValue) return;
      const apply = replaceExisting || !oldValue.trim();
      result.changes.push({ row, sample, field, oldValue, newValue, apply });
      if (apply) { next[field] = newValue; changed.add(sample); }
    });
    // defineProperty handles even a sample literally named __proto__ as data.
    if (changed.has(sample)) Object.defineProperty(result.next, sample, { value: next, enumerable: true, writable: true, configurable: true });
  }
  result.changedSamples = changed.size;
  return result;
}
