/** Invented page fixture for unit tests only. */
import type { SheetPlan } from '../core/types';
import type { ItemPage, PageItem, PrintItems, FieldName } from './types';
import { fakeLayouts } from './fake-layouts';
import { resolveItems } from './model';
import { sheetKey } from './adapter';
export function fakePage(plan: SheetPlan, data: PrintItems | null, sheet: number): ItemPage {
    const key = sheetKey(plan, sheet), [pw, ph] = plan.paper_mm, m = plan.params.margin_mm ?? 8, template = data?.template ?? plan.params.template ?? 'strip';
    const strips = plan.strips.filter(s => s.sheet === sheet - 1 && !s.hidden), samples = [...new Set(strips.map(s => s.sample))];
    const values: Record<FieldName, string> = { title: plan.params.title || String(plan.meta.package ?? 'Mount'), sheet: String(sheet), sheets: String(plan.sheet_bodies.length), sample: samples.join(', '), grains: String(strips.reduce((n, s) => n + s.bands.reduce((n, b) => n + b.grains.length, 0), 0)), area: [...new Set(strips.map(s => s.area))].join(', '), scale: String(plan.um_per_mm), magnification: String(1000 / plan.um_per_mm), median: '', imaged: '', printed: plan.params.printed ?? '', details: '', instrument: '', detector: '', beam: '', scan: '', tiles: '', tone: '', package: String(plan.meta.package ?? ''), total: '', registration: plan.params.registration_file ?? '', source: plan.params.project ?? '' };
    const area = strips[0]?.area ?? 'a';
    const base: PageItem[] = JSON.parse(JSON.stringify(fakeLayouts[template]));
    for (const i of base) {
        i.sheet = sheet;
        i.id = i.id.replace(/\.a$/u, `.${area}`);
        i.x = m + (i.x - 8) * (pw - 2 * m) / (431.8 - 16);
        i.y = m + (i.y - 8) * (ph - 2 * m) / (279.4 - 16);
        i.w *= (pw - 2 * m) / (431.8 - 16);
        i.h *= (ph - 2 * m) / (279.4 - 16);
    }
    const items = data ? resolveItems(base, data, key, sheet) : base;
    for (const i of items) {
        if (i.runs)
            i.resolved = i.runs.map(r => 'text' in r ? r.text : values[r.field]).join('');
        if (i.style)
            i.lines = (i.resolved ?? '').split('\n').map((text, j) => ({ text, x: i.x, baseline: i.y + i.style!.size_mm * (1 + j * i.style!.line_height) }));
    }
    return { sheet, key, items, svg: '', warnings: ['Page-item core overlay is not merged; editor contract preview only.'] };
}
