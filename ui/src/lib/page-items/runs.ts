import type { FieldName, Run, PageItem } from './types';
export const fieldNames: FieldName[] = ['title', 'sheet', 'sheets', 'sample', 'grains', 'area', 'scale', 'magnification', 'median', 'imaged', 'printed', 'details', 'instrument', 'detector', 'beam', 'scan', 'tiles', 'tone', 'package', 'total', 'registration', 'source'];
export const sheetFields = new Set<FieldName>(['sheet', 'sample', 'grains', 'area', 'scale', 'magnification', 'median', 'details']);
export const sheetScopeNote = 'This sheet only: a live value differs between sheets.';
/** Count tokens, so replacing one of two occurrences still counts as typing. */
export function replacedFields(before: Run[], after: Run[]): FieldName[] {
    const count = (runs: Run[], field: FieldName) => runs.filter(r => 'field' in r && r.field === field).length;
    return fieldNames.filter(field => count(after, field) < count(before, field));
}
/** An editing offset counts a live field as one atomic token. */
export const runLength = (r: Run) => 'text' in r ? r.text.length : 1;
export function normalize(runs: Run[]): Run[] { const out: Run[] = []; for (const r of runs) {
    if ('field' in r)
        out.push({ ...r });
    else if (r.text) {
        const last = out.at(-1);
        if (last && 'text' in last)
            last.text += r.text;
        else
            out.push({ ...r });
    }
} return out; }
export function replaceRuns(runs: Run[], start: number, end: number, insert: Run[]): Run[] {
    const length = runs.reduce((n, r) => n + runLength(r), 0);
    start = Math.max(0, Math.min(length, start));
    end = Math.max(start, Math.min(length, end));
    const left: Run[] = [], right: Run[] = [];
    let at = 0;
    for (const r of runs) {
        const next = at + runLength(r);
        if (next <= start)
            left.push({ ...r });
        else if (at < start && 'text' in r)
            left.push({ text: r.text.slice(0, start - at) });
        if (at >= end)
            right.push({ ...r });
        else if (next > end && 'text' in r)
            right.push({ text: r.text.slice(end - at) });
        at = next;
    }
    return normalize([...left, ...insert, ...right]);
}
export function effectiveScope(_item: PageItem, before: Run[], after: Run[], scope: 'all' | 'sheet'): {
    scope: 'all' | 'sheet';
    note: string;
} {
    const replaced = replacedFields(before, after).some(field => sheetFields.has(field));
    return { scope: replaced ? 'sheet' : scope, note: replaced ? sheetScopeNote : '' };
}
export const typedValue = (item: PageItem, base: PageItem | undefined) => replacedFields(base?.runs ?? [], item.runs ?? []).length > 0;
export const typedSheetValue = (item: PageItem, base: PageItem | undefined) => replacedFields(base?.runs ?? [], item.runs ?? []).some(field => sheetFields.has(field));
export function runsFromDOM(root: Node): Run[] {
    const out: Run[] = [];
    const tag = (node: Node) => node.nodeType === 1 ? (node as HTMLElement).tagName : '';
    function children(parent: Node) {
        const nodes = Array.from(parent.childNodes);
        // Browsers use a lone BR as the caret placeholder in an empty line.
        if (nodes.length === 1 && tag(nodes[0]) === 'BR') return;
        nodes.forEach((node, index) => {
            if (['DIV', 'P'].includes(tag(node)) && index > 0 && tag(nodes[index - 1]) !== 'BR') out.push({ text: '\n' });
            walk(node);
        });
    }
    function walk(node: Node) {
        if (node.nodeType === 3) { out.push({ text: node.textContent ?? '' }); return; }
        if (node.nodeType !== 1) return;
        const el = node as HTMLElement, field = el.dataset.field;
        if (field && fieldNames.includes(field as FieldName)) { out.push({ field: field as FieldName }); return; }
        if (el.tagName === 'BR') { out.push({ text: '\n' }); return; }
        children(node);
    }
    children(root);
    return normalize(out);
}

/** Resolve chip captions from the renderer's string without changing the saved runs. */
export function fieldValues(item: PageItem, fallback: Partial<Record<FieldName, string>> = {}): Partial<Record<FieldName, string>> {
    const out = { ...fallback }, runs = item.runs ?? [], text = item.resolved ?? '';
    let at = 0;
    for (let i = 0; i < runs.length; i++) {
        const run = runs[i];
        if ('text' in run) {
            const found = text.indexOf(run.text, at);
            at = found >= 0 ? found + run.text.length : at;
            continue;
        }
        const next = runs.slice(i + 1).find(r => 'text' in r && r.text.length) as {
            text: string;
        } | undefined;
        const end = next ? text.indexOf(next.text, at) : text.length;
        if (end >= at) {
            out[run.field] = text.slice(at, end);
            at = end;
        }
    }
    return out;
}
