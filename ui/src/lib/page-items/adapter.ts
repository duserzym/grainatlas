/** Real wasm/native page-item transport. Missing capabilities are explicit errors. */
import type { SheetPlan, SheetResult } from '../core/types';
import type { ItemPage, TextStyle, FontData } from './types';
import { readItems } from './model';
import { transportSnapshot } from '../core/transport.ts';
export type * from './types';
export const defaultStyle: TextStyle = { font: 'plex-sans', size_mm: 3, bold: false, italic: false, underline: false, color: '#181818', align: 'left', line_height: 1.2 };
export const fontFamilies: Record<TextStyle['font'], string> = { 'plex-sans': '"GrainAtlas Sans", "DejaVu Sans", sans-serif', 'plex-condensed': '"GrainAtlas Condensed", "DejaVu Sans", sans-serif', 'plex-serif': '"GrainAtlas Serif", "DejaVu Sans", serif', 'plex-mono': '"GrainAtlas Mono", "DejaVu Sans", monospace', dejavu: '"DejaVu Sans", sans-serif' };
export type ItemsCore = {
    printPageItems?: (plan: SheetPlan | null, data: unknown, sheet: number, idle?:boolean) => Promise<ItemPage | null>;
    printFonts?: () => Promise<FontData[]>;
};
export function itemPages(result: SheetResult): ItemPage[] { return (result as SheetResult & {
    items?: ItemPage[];
}).items ?? []; }
export function withItems(plan: SheetPlan, raw: unknown): SheetPlan { if (raw === undefined)
    return plan; const data = readItems(raw); return { ...plan, params: { ...plan.params, print_items: raw, ...(data ? { template: data.template } : {}) } } as SheetPlan; }
export async function measurePage(core: ItemsCore, plan: SheetPlan, data: unknown, sheet: number, idle=false): Promise<ItemPage> {
    if (!core.printPageItems) throw new Error('The print engine does not support page items.');
    const page = await core.printPageItems(transportSnapshot(withItems(plan, data)), transportSnapshot(data), sheet,idle);
    if (!page) throw new Error('The print engine returned no measured page.');
    return page;
}
/** Stable core key fallback uses the area UUID and part index, never a sheet ordinal alone. */
export function sheetKey(plan: SheetPlan, sheet: number): string {
    const keys = (plan as SheetPlan & {
        sheet_keys?: string[];
    }).sheet_keys;
    if (keys?.[sheet - 1])
        return keys[sheet - 1];
    const body = plan.sheet_bodies[sheet - 1] as unknown as {
        id?: string;
        key?: string;
    };
    if (body?.key || body?.id)
        return body.key ?? body.id!;
    const strips = plan.strips.filter(s => s.sheet === sheet - 1), first = strips[0];
    if (!first)
        return `empty:${sheet}`;
    const prior = plan.sheet_bodies.slice(0, sheet - 1).filter((_, i) => plan.strips.some(s => s.sheet === i && s.area === first.area)).length;
    const areas = (plan as SheetPlan & {
        item_context?: {
            areas: {
                id: string;
                uuid?: string;
            }[];
        };
    }).item_context?.areas;
    return `${areas?.find(a => a.id === first.area)?.uuid ?? first.area}:${prior + 1}`;
}
const loadedFonts = new Set<string>();
const fontLoads = new WeakMap<ItemsCore, Promise<void>>();
export function loadFonts(core: ItemsCore): Promise<void> { let pending = fontLoads.get(core); if (!pending) {
    pending = installFonts(core);
    fontLoads.set(core, pending);
    pending.catch(() => fontLoads.delete(core));
} return pending; }
async function installFonts(core: ItemsCore): Promise<void> {
    if (typeof FontFace === 'undefined') return;
    if (!core.printFonts) throw new Error('The print engine does not support print fonts.');
    for (const f of await core.printFonts()) {
        const key = [f.id, f.bold, f.italic].join(':');
        if (loadedFonts.has(key))
            continue;
        const bytes = Uint8Array.from(atob(f.bytes_base64), c => c.charCodeAt(0));
        const face = new FontFace(f.family, bytes, { weight: f.bold ? '700' : '400', style: f.italic ? 'italic' : 'normal' });
        await face.load();
        document.fonts.add(face);
        loadedFonts.add(key);
    }
}
/** Wire transport calls without spreading raw core names outside this adapter. */
export function workerItems(session: unknown, plan: SheetPlan | null, data: unknown, sheet: number): ItemPage | null {
    const fn = (session as {print_page_items?: (plan: string, data: string, sheet: number) => string}).print_page_items;
    if (!fn) throw new Error('The print engine does not support page items.');
    return JSON.parse(fn.call(session, plan ? JSON.stringify(plan) : '', JSON.stringify(data ?? null), sheet));
}
export function workerFonts(session: unknown): FontData[] {
    const fn = (session as {print_fonts?: () => string}).print_fonts;
    if (!fn) throw new Error('The print engine does not support print fonts.');
    return JSON.parse(fn.call(session));
}
function parseNative<T>(raw: string | ArrayBuffer | Uint8Array | number[]): T {
    const json = typeof raw === 'string' ? raw : new TextDecoder().decode(raw instanceof Uint8Array ? raw : raw instanceof ArrayBuffer ? new Uint8Array(raw) : Uint8Array.from(raw));
    return JSON.parse(json);
}
export async function nativeItems(call: (op: string, args: Record<string, unknown>) => Promise<string | ArrayBuffer | Uint8Array | number[]>, plan: SheetPlan | null, data: unknown, sheet: number): Promise<ItemPage> {
    return parseNative(await call('print_page_items', {plan: plan ? JSON.stringify(plan) : '', printItems: JSON.stringify(data ?? null), sheet}));
}
export async function nativeFonts(call: (op: string, args: Record<string, unknown>) => Promise<string | ArrayBuffer | Uint8Array | number[]>): Promise<FontData[]> {
    return parseNative(await call('print_fonts', {}));
}
/** Split the core's measured overlay from a preview without decoding any image.
 * Core overlays are an exact SVG fragment, so band data URLs remain byte-identical. */
export function separatePage(svg: string | undefined, page: ItemPage): {
    background: string;
    overlay: string;
    separated: boolean;
} {
    svg ??= '';
    const overlay = page.svg;
    if (!overlay)
        return { background: svg, overlay: '', separated: false };
    // The measured layer is aria-hidden. Keep its full text in the image's SVG
    // description even when its painted glyphs move to that separate layer.
    const text = page.items.filter(item => !item.hidden).map(item => item.resolved).filter(Boolean).join('\n');
    const description = text ? `<desc>${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</desc>` : '';
    const describe = (background: string) => description ? background.replace(/<\/svg>\s*$/, () => `${description}</svg>`) : background;
    if (svg.includes(overlay))
        return { background: describe(svg.replace(overlay, '')), overlay, separated: true };
    const inside = overlay.replace(/^\s*<svg\b[^>]*>/, '').replace(/<\/svg>\s*$/, '');
    if (inside && svg.includes(inside))
        return { background: describe(svg.replace(inside, '')), overlay, separated: true };
    if (typeof DOMParser !== 'undefined') {
        const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
        let removed = 0;
        const ids = new Set(page.items.map(i => i.id));
        for (const el of doc.querySelectorAll('[data-page-item], [data-item-id], [id]'))
            if (ids.has(el.getAttribute('data-page-item') ?? el.getAttribute('data-item-id') ?? el.id)) {
                el.remove();
                removed++;
            }
        if (removed)
            return { background: describe(new XMLSerializer().serializeToString(doc)), overlay, separated: true };
    }
    // Never erase unknown page content or double-print an unrecognised fragment.
    return { background: svg, overlay: '', separated: false };
}
