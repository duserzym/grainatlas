/** JSON byte preservation with immutable element fragments. The store's grain,
 * spot and label rows are replaced on edit and shared with undo snapshots.
 * Mutable project/area/tone records are ALWAYS serialized afresh. Only rows
 * supplied by these two persistence entry points enter this weak cache. */
const rows = new WeakMap<object, string>();
function row(value: object): string {
  let json = rows.get(value);
  if (json === undefined) { json = JSON.stringify(value); rows.set(value, json); }
  return json;
}
function list(value: unknown): string | undefined {
  if (!Array.isArray(value)) return JSON.stringify(value);
  return `[${Array.from(value, v => v && typeof v === 'object' ? row(v) : JSON.stringify(v) ?? 'null').join(',')}]`;
}
function object(value: object, field: (key: string, value: unknown) => string | undefined): string {
  return `{${Object.keys(value).flatMap(key => {
    const json = field(key, (value as Record<string, unknown>)[key]);
    return json === undefined ? [] : [`${JSON.stringify(key)}:${json}`];
  }).join(',')}}`;
}
function grains(value: unknown): string | undefined {
  return value && typeof value === 'object' ? object(value, (_k,v) => list(v)) : JSON.stringify(value);
}
function elements(value: unknown): string | undefined {
  return value && typeof value === 'object' ? object(value, (k,v) => ['grains','spots','labels'].includes(k) ? list(v) : JSON.stringify(v)) : JSON.stringify(value);
}
export function stringifySavedProject(project: object): string {
  return object(project, (k,v) => k === 'grainatlas_ui' && v && typeof v === 'object'
    ? object(v, (key,value) => key === 'grains' ? grains(value) : key === 'spots' || key === 'labels' ? list(value) : JSON.stringify(value))
    : JSON.stringify(v));
}
export function stringifySavedDraft(draft: object): string {
  return object(draft, (k,v) => ['base','base_seen','pending','bundle_base','database_added'].includes(k) ? elements(v) : JSON.stringify(v));
}
