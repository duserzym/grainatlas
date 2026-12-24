import type {StripEdit} from './types.ts';
// Wire snapshots are deeply frozen. Mutable caller objects retain their history
// identity; compare their values before reusing a snapshot, without re-encoding.
const printEditText = new WeakMap<object,string>();
const sourceSnapshots = new WeakMap<object,StripEdit>();
export const isPrintEditSnapshot=(edit:object)=>printEditText.has(edit);
function freezeJSON<T>(value:T):T {
  if(value && typeof value==='object') { for(const child of Object.values(value))freezeJSON(child);Object.freeze(value); }
  return value;
}
function sameJSON(value:unknown,copy:unknown):boolean {
  if(typeof value==='number' && !Number.isFinite(value))value=null;
  if(value===copy)return true;
  if(!value || !copy || typeof value!=='object' || typeof copy!=='object' || 'toJSON' in value)return false;
  if(Array.isArray(value))return Array.isArray(copy) && value.length===copy.length && Array.from(value).every((v,i)=>sameJSON(v===undefined || typeof v==='function' || typeof v==='symbol'?null:v,copy[i]));
  if(Array.isArray(copy))return false;
  const raw=value as Record<string,unknown>,saved=copy as Record<string,unknown>;
  const keys=Object.keys(raw).filter(k=>raw[k]!==undefined && typeof raw[k]!=='function' && typeof raw[k]!=='symbol'),other=Object.keys(saved);
  return keys.length===other.length && keys.every((k,i)=>k===other[i] && sameJSON(raw[k],saved[k]));
}
export function snapshotPrintEdit(edit:StripEdit):StripEdit {
  if(printEditText.has(edit))return edit;
  const previous=sourceSnapshots.get(edit);if(previous && sameJSON(edit,previous))return previous;
  const text=JSON.stringify(edit),copy=freezeJSON(JSON.parse(text)) as StripEdit;
  printEditText.set(copy,text);sourceSnapshots.set(edit,copy);return copy;
}
export const editText=(edit:StripEdit)=>printEditText.get(snapshotPrintEdit(edit))!;

