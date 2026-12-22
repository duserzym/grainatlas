import type { AddedItem, Geometry, ItemOverride, PageItem, PrintItems, TemplateId } from './types';
export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
export const emptyItems = (template: TemplateId = 'strip'): PrintItems => ({ version: 1, template, all: {}, sheets: {}, added: [] });
export const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export function readItems(value: unknown): PrintItems | null {
    if (!isRecord(value) || value.version !== 1 || !['strip', 'header', 'side', 'corner', 'bottom'].includes(String(value.template)) || !isRecord(value.all) || !isRecord(value.sheets) || !Array.isArray(value.added))
        return null;
    const geometry = (v: unknown): boolean => isRecord(v) && ['x', 'y', 'w', 'h', 'rotation'].every(k => v[k] === undefined || typeof v[k] === 'number' && Number.isFinite(v[k]) && (!['w', 'h'].includes(k) || v[k] >= 0));
    const style = (v: unknown): boolean => v === undefined || isRecord(v) &&
        (v.font === undefined || ['plex-sans', 'plex-condensed', 'plex-serif', 'plex-mono', 'dejavu'].includes(String(v.font))) &&
        ['size_mm', 'line_height'].every(k => v[k] === undefined || typeof v[k] === 'number' && Number.isFinite(v[k]) && v[k] > 0) &&
        ['bold', 'italic', 'underline'].every(k => v[k] === undefined || typeof v[k] === 'boolean') &&
        (v.align === undefined || ['left', 'center', 'right'].includes(String(v.align))) && (v.color === undefined || typeof v.color === 'string');
    const valid = (v: unknown): boolean => isRecord(v) && geometry(v) && style(v.style) &&
        ['z', 'bar_um'].every(k => v[k] === undefined || typeof v[k] === 'number' && Number.isFinite(v[k])) &&
        (v.runs === undefined || Array.isArray(v.runs) && v.runs.every(r => isRecord(r) && (typeof r.text === 'string' || typeof r.field === 'string'))) &&
        (v.positions === undefined || isRecord(v.positions) && Object.values(v.positions).every(geometry));
    if (!Object.values(value.all).every(valid) || !Object.values(value.sheets).every(v => isRecord(v) && Object.values(v).every(valid)) || !value.added.every(v => isRecord(v) && valid(v) && typeof v.id === 'string' && ['text', 'line', 'rect', 'group'].includes(String(v.kind)) && typeof v.scope === 'string'))
        return null;
    if (value.zone !== undefined && (!isRecord(value.zone) || !isRecord(value.zone.positions) || !Object.values(value.zone.positions).every(v => isRecord(v) && Array.isArray(v.rect_mm) && v.rect_mm.length === 4 && v.rect_mm.every(n => typeof n === 'number' && Number.isFinite(n)) && v.rect_mm[2] > v.rect_mm[0] && v.rect_mm[3] > v.rect_mm[1])))
        return null;
    return clone(value) as unknown as PrintItems;
}
const geometryKeys = ['x', 'y', 'w', 'h', 'rotation'] as const;
export function splitPatch(patch: ItemOverride): {
    geometry: Geometry;
    rest: ItemOverride;
} { const rest = clone(patch), geometry: Geometry = {}; for (const k of geometryKeys)
    if (rest[k] !== undefined) {
        geometry[k] = rest[k];
        delete rest[k];
    } return { geometry, rest }; }
export function patchItems(data: PrintItems, ids: string[], patch: ItemOverride, key: string, scope: 'all' | 'sheet'): PrintItems {
    const next = clone(data), target = scope === 'all' ? next.all : (next.sheets[key] ??= {});
    const { geometry, rest } = splitPatch(patch);
    for (const id of ids) {
        const prev = target[id] ?? {};
        target[id] = { ...prev, ...rest, ...(rest.style ? { style: { ...prev.style, ...rest.style } } : {}), ...(Object.keys(geometry).length ? { positions: { ...prev.positions, [data.template]: { ...prev.positions?.[data.template], ...geometry } } } : {}) };
    }
    return next;
}
export function applyOverride(base: PageItem, override: ItemOverride | undefined, template: TemplateId, sourceTemplate: TemplateId): PageItem {
    if (!override)
        return base;
    const { geometry, rest } = splitPatch(override);
    const { positions, ...props } = rest;
    const item = { ...base, ...props, ...(sourceTemplate === template ? geometry : {}), ...positions?.[template], style: base.style || override.style ? { ...base.style, ...override.style } as PageItem['style'] : undefined, edited: true };
    if (base.kind === 'marks') {
        item.x = base.x;
        item.y = base.y;
        item.w = base.w;
        item.h = base.h;
        item.rotation = base.rotation;
    }
    if (base.true_scale) {
        item.w = base.w;
        item.h = base.h;
        item.runs = base.runs;
        item.resolved = base.resolved;
    }
    return item;
}
export function resolveItems(base: PageItem[], data: PrintItems, key: string, sheet: number): PageItem[] {
    const additions = data.added.filter(i => i.scope === 'all' || i.scope === key).map(i => applyOverride({ sheet, x: 8, y: 8, w: 50, h: 10, z: 100, edited: true, sheet_dependent: false, true_scale: false, id: i.id, kind: i.kind } as PageItem, i, data.template, data.template));
    return [...base, ...additions].map(i => applyOverride(applyOverride(i, data.all[i.id], data.template, data.template), data.sheets[key]?.[i.id], data.template, data.template)).sort((a, b) => a.z - b.z);
}
export function addItem(data: PrintItems, kind: AddedItem['kind'], key: string, scope: 'all' | 'sheet', id: string, placement?: {box: {x:number;y:number;w:number;h:number};dark:boolean}): PrintItems {
    const next = clone(data);
    const ink = placement?.dark ? '#ffffff' : '#111111';
    next.added.push({ id, kind, scope: scope === 'all' ? 'all' : key, positions: { [data.template]: { ...(placement?.box ?? {x:16,y:32,w:kind==='line'?45:60,h:kind==='line'?.5:12}) } }, z: Math.max(100, ...Object.values(data.all).map(i => i.z ?? 0)) + 1, ...(kind === 'text' ? { runs: [{ text: 'Text' }], style: { font: 'plex-sans', size_mm: 4, bold: false, italic: false, underline: false, color: ink, align: 'left', line_height: 1.2 } } : { stroke: ink, fill: 'none' }) });
    return next;
}
export function deleteItems(data: PrintItems, ids: string[], key: string, scope: 'all' | 'sheet'): PrintItems {
    // Hide at the requested scope. Keeping added records lets undo and other sheets retain them.
    return patchItems(data, ids, { hidden: true }, key, scope);
}
export function duplicateItems(data: PrintItems, items: PageItem[], key: string, scope: 'all' | 'sheet', id: () => string, delta: [
    number,
    number
] = [3, 3]): {
    data: PrintItems;
    ids: string[];
} {
    let next = clone(data);
    const ids: string[] = [], groups = new Map<string, string>();
    for (const item of items) {
        if (!['text', 'line', 'rect', 'group'].includes(item.kind))
            continue;
        const newId = id();
        ids.push(newId);
        if (item.group && !groups.has(item.group))
            groups.set(item.group, id());
        next.added.push({ id: newId, kind: item.kind as AddedItem['kind'], scope: scope === 'all' ? 'all' : key, runs: clone(item.runs ?? []), style: clone(item.style ?? {}), stroke: item.stroke, fill: item.fill, z: item.z + 1, group: item.group ? groups.get(item.group) : undefined, positions: { [data.template]: { x: item.x + delta[0], y: item.y + delta[1], w: item.w, h: item.h, rotation: item.rotation } } });
    }
    return { data: next, ids };
}
export function resetItems(data: PrintItems, ids: string[], key: string, scope: 'all' | 'sheet'): PrintItems { const next = clone(data), target = scope === 'all' ? next.all : next.sheets[key]; for (const id of ids)
    if (target)
        delete target[id]; return next; }
export type DefaultDesign = {
    version: 1;
    template: TemplateId;
    styles: Record<string, NonNullable<ItemOverride['style']>>;
    shapes?: Record<string, Pick<ItemOverride, 'stroke' | 'fill'>>;
};
export const DEFAULT_KEY = 'grainatlas.page-items.default';
export function designDefault(data: PrintItems, key?: string): DefaultDesign {
    const styles: DefaultDesign['styles'] = {}, shapes: NonNullable<DefaultDesign['shapes']> = {};
    for (const record of [data.all, key ? data.sheets[key] ?? {} : {}]) {
        for (const [id, item] of Object.entries(record)) {
            if (item.style) styles[id] = { ...styles[id], ...clone(item.style) };
            if (item.stroke !== undefined || item.fill !== undefined) shapes[id] = { ...shapes[id], ...(item.stroke !== undefined ? {stroke:item.stroke} : {}), ...(item.fill !== undefined ? {fill:item.fill} : {}) };
        }
    }
    return { version: 1, template: data.template, styles, ...(Object.keys(shapes).length ? {shapes} : {}) };
}
export function readDefault(storage: Pick<Storage, 'getItem'>): PrintItems | null { try {
    const v = JSON.parse(storage.getItem(DEFAULT_KEY) ?? 'null');
    if (!v || v.version !== 1 || !['strip', 'header', 'side', 'corner', 'bottom'].includes(v.template) || !isRecord(v.styles))
        return null;
    const data = emptyItems(v.template);
    data.all = Object.fromEntries(Object.entries(v.styles).map(([id, style]) => [id, { style: style as ItemOverride['style'] }]));
    if (v.shapes !== undefined) {
        if (!isRecord(v.shapes)) return null;
        for (const [id, shape] of Object.entries(v.shapes)) {
            if (!isRecord(shape) || ['stroke','fill'].some(k=>shape[k] !== undefined && typeof shape[k] !== 'string')) return null;
            data.all[id] = {...data.all[id], ...(shape.stroke !== undefined ? {stroke:shape.stroke as string} : {}), ...(shape.fill !== undefined ? {fill:shape.fill as string} : {})};
        }
    }
    return readItems(data);
}
catch {
    return null;
} }
/** Move selected layers one neighbour while keeping their relative order. */
export function reorder(items: PageItem[], ids: string[], forward: boolean): Record<string, number> {
    const order = [...items].sort((a, b) => a.z - b.z), selected = new Set(ids);
    const indices = Array.from({ length: Math.max(0, order.length - 1) }, (_, i) => forward ? order.length - 2 - i : i + 1);
    for (const i of indices) {
        const neighbour = i + (forward ? 1 : -1);
        if (selected.has(order[i].id) && !selected.has(order[neighbour].id))
            [order[i], order[neighbour]] = [order[neighbour], order[i]];
    }
    return Object.fromEntries(order.map((item, z) => [item.id, z]));
}

/** This sheet returns to the shared design; All sheets returns to the template. */
export function resetDesign(data: PrintItems, key: string, scope: 'all' | 'sheet'): PrintItems {
    if (scope === 'all') return emptyItems(data.template);
    const next=clone(data);
    delete next.sheets[key];
    next.added=next.added.filter(item=>item.scope!==key);
    return next;
}
