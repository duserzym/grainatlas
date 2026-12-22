import type { SheetBand, SheetStrip } from '../core/types';
import type { PageItem } from './types';

/** Built-in containers select once; drilling selects the child under the pointer. */
export function containerId(item: PageItem): string | undefined {
    if (item.id === 'map' || item.group === 'map') return 'map';
    return item.id.match(/^(fact\.[^.]+)\.(?:label|value)$/)?.[1];
}
export function containerSelection(items: PageItem[], id: string, inside: string | null): string[] | null {
    const item = items.find(item => item.id === id);
    const container = item && containerId(item);
    if (!container || container === inside) return null;
    return container === 'map' ? ['map'] : items.filter(item => containerId(item) === container).map(item => item.id);
}
/** Match the core map transform while dragging, without saving child offsets twice. */
export function mapDraft(items: PageItem[], draft: Record<string, Partial<PageItem>>): Record<string, Partial<PageItem>> {
    const base = items.find(item => item.id === 'map'), patch = draft.map;
    if (!base || !patch) return draft;
    const map = {...base, ...patch}, sx = map.w / base.w, sy = map.h / base.h;
    const next = {...draft};
    for (const item of items.filter(item => item.group === 'map')) next[item.id] = {
        x: map.x + (item.x - base.x) * sx, y: map.y + (item.y - base.y) * sy,
        w: item.w * sx, h: item.h * sy,
        ...(item.style ? {style:{...item.style,size_mm:item.style.size_mm*Math.min(sx,sy)}} : {}),
    };
    return next;
}

/** Mirrors core band_id, including the fallback for plans predating split identities. */
export function bandItemId(strip: SheetStrip, band: SheetBand): string {
    if (band.item_id !== undefined) return band.item_id;
    const stripAlias = band.key.split === strip.key.split && !strip.bands.some(b => b.key.grains_hash === band.key.grains_hash && b.key.split === 0 && band.key.split !== 0);
    const part = band.key.split === 0 || stripAlias ? '' : `.part.${band.key.split}`;
    return `band.${strip.area}.${band.key.grains_hash}.${strip.key.split}${part}`;
}
export function bandOwnsItem(strip: SheetStrip, band: SheetBand, id: string, strips: SheetStrip[] = [strip]): boolean {
    const base = bandItemId(strip, band);
    if (['.scalebar', '.spotdot', '.orientation', '.orientation.arrow'].some(suffix => id === base + suffix)) return true;
    if (!id.startsWith(`grainlabel.${strip.area}.`)) return false;
    return band.grains.some(grain => {
        const label = `grainlabel.${strip.area}.${grain}`;
        if (id === `${label}.in.${base}`) return true;
        return id === label && !strips.some(s => s.area === strip.area && s.bands.some(b => b.grains.includes(grain) && bandItemId(s, b) < base));
    });
}
