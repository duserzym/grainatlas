export type SampleDetails = {
  lab_number?: string;
  mineral?: string;
  rock_type?: string;
  age?: string;
  location?: string;
  collector?: string;
  organisation?: string;
  batch?: string;
  date?: string;
  igsn?: string;
  note?: string;
};

export type SampleDetailField = keyof SampleDetails;

export interface SampleDetailFieldSpec {
  key: SampleDetailField;
  label: string;
  placeholder: string;
  fullWidth?: boolean;
}

export const SAMPLE_DETAIL_FIELDS: readonly SampleDetailFieldSpec[] = [
  { key: 'lab_number', label: 'Lab number', placeholder: 'e.g. LAB-042' },
  { key: 'mineral', label: 'Mineral', placeholder: 'e.g. Zircon' },
  { key: 'rock_type', label: 'Rock type', placeholder: 'e.g. Granodiorite' },
  { key: 'age', label: 'Age', placeholder: 'e.g. 105 Ma' },
  { key: 'location', label: 'Location', placeholder: 'e.g. North Ridge, Unit B' },
  { key: 'collector', label: 'Collector', placeholder: 'e.g. Analyst A' },
  { key: 'organisation', label: 'Organisation', placeholder: 'e.g. Earth Sciences Lab' },
  { key: 'batch', label: 'Batch', placeholder: 'e.g. Batch 04' },
  { key: 'date', label: 'Date', placeholder: 'YYYY-MM-DD' },
  { key: 'igsn', label: 'IGSN', placeholder: 'e.g. IGSN-0001' },
  { key: 'note', label: 'Note', placeholder: 'Optional sample note (stored with project)', fullWidth: true },
];

export interface HeaderPreviewParts {
  name: string;
  labNumber: string;
  items: string[];
  fullText: string;
}

function clean(value: string | undefined): string {
  return value ? value.trim() : '';
}

export function hasSampleDetails(details: SampleDetails | undefined): boolean {
  if (!details) return false;
  for (const field of SAMPLE_DETAIL_FIELDS) {
    if (clean(details[field.key])) return true;
  }
  return false;
}

export function countFilledDetails(details: SampleDetails | undefined): number {
  if (!details) return 0;
  let count = 0;
  for (const field of SAMPLE_DETAIL_FIELDS) {
    if (clean(details[field.key])) count++;
  }
  return count;
}

/**
 * Formats the single-line print header in the canonical order:
 * name (lab number) · mineral · rock type · age · location · collector (organisation) · batch · date
 */
export function formatHeaderPreview(sample: string, details: SampleDetails | undefined): HeaderPreviewParts {
  const name = sample.trim() || 'Untitled sample';
  const labNumber = clean(details?.lab_number);
  const mineral = clean(details?.mineral);
  const rockType = clean(details?.rock_type);
  const age = clean(details?.age);
  const location = clean(details?.location);
  const collector = clean(details?.collector);
  const organisation = clean(details?.organisation);
  const batch = clean(details?.batch);
  const date = clean(details?.date);

  const items: string[] = [];
  if (mineral) items.push(mineral);
  if (rockType) items.push(rockType);
  if (age) items.push(age);
  if (location) items.push(location);
  if (collector && organisation) items.push(`${collector} (${organisation})`);
  else if (collector) items.push(collector);
  else if (organisation) items.push(organisation);
  if (batch) items.push(batch);
  if (date) items.push(date);

  const lead = labNumber ? `${name} (${labNumber})` : name;
  const fullText = items.length ? `${lead} · ${items.join(' · ')}` : lead;
  return { name, labNumber, items, fullText };
}
