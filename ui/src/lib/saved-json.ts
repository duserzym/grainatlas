import { freezeRow } from './freeze-rows.ts';
/** Exact JSON plus its contents escaped for the write-ahead journal. Weak row
 * entries live only as long as their immutable source (including undo history).
 * Mutable project/area/tone records are always serialized afresh. */
export interface SavedJSON { text: string; quoted: string }
type Fragment = { text: string; escaped: string };
const rows = new WeakMap<object, Fragment>();
const escape = (text: string) => JSON.stringify(text).slice(1, -1);
function fragment(text: string): Fragment { return { text, escaped: escape(text) }; }
function plain(value: unknown): Fragment | undefined {
  const text = JSON.stringify(value);
  return text === undefined ? undefined : fragment(text);
}
function row(value: object): Fragment {
  let json = rows.get(value);
  if (json === undefined) { freezeRow(value); json = fragment(JSON.stringify(value)); rows.set(value, json); }
  return json;
}
function join(parts: Fragment[], left: string, right: string): Fragment {
  return { text: left + parts.map(v => v.text).join(',') + right,
    escaped: escape(left) + parts.map(v => v.escaped).join(',') + escape(right) };
}
function list(value: unknown): Fragment | undefined {
  if (!Array.isArray(value)) return plain(value);
  return join(Array.from(value, v => v && typeof v === 'object' ? row(v) : plain(v) ?? fragment('null')), '[', ']');
}
function object(value: object, field: (key: string, value: unknown) => Fragment | undefined): Fragment {
  return join(Object.keys(value).flatMap(key => {
    const json = field(key, (value as Record<string, unknown>)[key]);
    if (json === undefined) return [];
    const prefix = JSON.stringify(key) + ':';
    return [{ text: prefix + json.text, escaped: escape(prefix) + json.escaped }];
  }), '{', '}');
}
function grains(value: unknown): Fragment | undefined {
  return value && typeof value === 'object' ? object(value, (_k,v) => list(v)) : plain(value);
}
function elements(value: unknown): Fragment | undefined {
  return value && typeof value === 'object' ? object(value, (k,v) => ['grains','spots','labels'].includes(k) ? list(v) : plain(v)) : plain(value);
}
function saved(json: Fragment): SavedJSON { return { text: json.text, quoted: '"' + json.escaped + '"' }; }
function printRecipe(value:unknown):Fragment|undefined {
  if(!value || typeof value!=='object' || !Object.isFrozen(value))return plain(value);
  return object(value,(key,value)=>key==='base_plan' && value && typeof value==='object' ? row(value) : plain(value));
}
function printEnvelope(value:unknown):Fragment|undefined {
  return value && typeof value==='object' ? object(value,(key,value)=>key==='print_sheets'?printRecipe(value):plain(value)) : plain(value);
}
export function savedProjectJSON(project: object): SavedJSON {
  return saved(object(project, (k,v) => k === 'grainatlas_ui' && v && typeof v === 'object'
    ? object(v, (key,value) => key === 'grains' ? grains(value) : key === 'spots' || key === 'labels' ? list(value) : plain(value))
    : k==='print_sheets' ? printRecipe(v) : plain(v)));
}
export function savedDraftJSON(draft: object): SavedJSON {
  return saved(object(draft, (k,v) => ['base','base_seen','pending','bundle_base','database_added'].includes(k) ? elements(v) : k==='print_recipe' ? printEnvelope(v) : plain(v)));
}
export function stringifySavedProject(project: object): string { return savedProjectJSON(project).text; }
export function stringifySavedDraft(draft: object): string { return savedDraftJSON(draft).text; }
/** Wrap a project in the existing recovery-copy envelope without re-escaping it. */
export function savedCopyJSON(project: SavedJSON, when: string, path: string): SavedJSON {
  const prefix = `{"saved_at":${JSON.stringify(when)},"path":${JSON.stringify(path)},"project":`;
  return { text: prefix + project.text + '}', quoted: '"' + escape(prefix) + project.quoted.slice(1, -1) + '}"' };
}
