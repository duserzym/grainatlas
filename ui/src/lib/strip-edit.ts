import {snapshotPrintEdit,editText} from './core/print-edit-snapshot.ts';
export {snapshotPrintEdit} from './core/print-edit-snapshot.ts';
import { transportSnapshot } from './core/transport.ts';
import type { Grain, PrintEdits, Project, SheetBand, SheetPlan, SheetRect, SheetStrip, StripEdit, StripKey } from './core/types.ts';
import { keepProjectPrint } from './project-print.ts';
import { bounds as affineBounds, pieceMatrix, pieceRect } from './arrange.ts';
export type LayoutAction = StripEdit | StripEdit[];
export interface GrainSelection { area: string; grain: string }
type StripAnchor = NonNullable<PrintEdits['anchors']>[number];

export const sampleScale = (plan: SheetPlan, strip: SheetStrip) => plan.sample_scales?.[strip.sample]?.um_per_mm ?? plan.um_per_mm;
export const LABEL_MM = 4.6;
export const GAP_MM = 2.5;
const EPS = 1e-7;
export const keyId = (key: StripKey) => JSON.stringify([key.area, key.grains_hash, key.split]);
export const bandImageKey = (band: SheetBand) => keyId(band.key) + '/' + band.mosaic_rect_um.join(',');
export const sameKey = (a: StripKey, b: StripKey) => keyId(a) === keyId(b);
/** Let local keyboard controls handle their own arrows; export buttons don't own them. */
export const ownsLayoutKeys = (target: Pick<Element, 'closest'>) => !!target.closest('[data-layout-keyboard], [aria-roledescription], [role=radio], [role=tab], [role=toolbar]');
export const contains = (a: SheetRect, b: SheetRect) => a[0] <= b[0] + EPS && a[1] <= b[1] + EPS && a[2] >= b[2] - EPS && a[3] >= b[3] - EPS;
export const intersects = (a: SheetRect, b: SheetRect) => Math.max(a[0], b[0]) < Math.min(a[2], b[2]) - EPS && Math.max(a[1], b[1]) < Math.min(a[3], b[3]) - EPS;

/** Exact port of edit.rs strip_block, including the shared-label divider. */
export function stripBlock(s: SheetStrip, origin = s.origin_mm): SheetRect {
  if (s.transform) return pieceRect({ ...s, origin_mm: origin });
  return [origin[0] - (s.labelled ? 0 : GAP_MM), origin[1], origin[0] + s.size_mm[0], origin[1] + s.size_mm[1]];
}
export function bandRect(s: SheetStrip, b: SheetBand, k: number): SheetRect {
  const [x, y] = s.origin_mm;
  const top = s.image_top_mm ?? LABEL_MM;
  if (s.transform) {
    const shared = k * s.transform.scale;
    return affineBounds(pieceMatrix(s), [b.offset_mm, top, b.offset_mm + (b.mosaic_rect_um[2] - b.mosaic_rect_um[0]) / shared, top + (b.mosaic_rect_um[3] - b.mosaic_rect_um[1]) / shared]);
  }
  return [x + b.offset_mm, y + top, x + b.offset_mm + (b.mosaic_rect_um[2] - b.mosaic_rect_um[0]) / k, y + top + (b.mosaic_rect_um[3] - b.mosaic_rect_um[1]) / k];
}

/** Same ordered candidates and tie rule as edit.rs snap_origin. */
export function snapOrigin(plan: SheetPlan, strip: SheetStrip, sheet: number, origin: [number, number], tolerance = 2): [number, number] {
  const r = stripBlock(strip, origin), b = plan.sheet_bodies[sheet].body_rect_mm;
  const result: [number, number] = [...origin];
  for (const d of [0, 1]) {
    const shifts = [b[d] - r[d], b[d + 2] - r[d + 2]];
    for (const other of plan.strips.filter(s => !s.hidden && s.sheet === sheet && !sameKey(s.key, strip.key))) {
      const rect = stripBlock(other);
      shifts.push(rect[d] - GAP_MM - r[d + 2], rect[d + 2] + GAP_MM - r[d]);
    }
    const shift = shifts.filter(s => Math.abs(s) <= tolerance).sort((a, b) => Math.abs(a) - Math.abs(b))[0];
    if (shift !== undefined) result[d] += shift;
  }
  return result;
}

/** Keep pointer drops in the sheet body; the header is never a drop target. */
export function bodyOrigin(plan: SheetPlan, strip: SheetStrip, origin: [number, number]): [number, number] {
  const b = plan.sheet_bodies[strip.sheet].body_rect_mm;
  const left = b[0] + (strip.labelled ? 0 : GAP_MM);
  return [Math.max(left, Math.min(b[2] - strip.size_mm[0], origin[0])), Math.max(b[1], Math.min(b[3] - strip.size_mm[1], origin[1]))];
}
export function nudgeOrigin(origin: [number, number], direction: [number, number], large = false): [number, number] {
  const step = large ? 5 : 0.5;
  return [origin[0] + direction[0] * step, origin[1] + direction[1] * step];
}

/** MaxRects first place, top then left, with the same gap as packed.rs. */
export function firstFreePlace(body: SheetRect, size: [number, number], taken: SheetRect[]): [number, number] | null {
  let free: SheetRect[] = [[body[0], body[1], body[2] + GAP_MM, body[3] + GAP_MM]];
  for (const block of taken) {
    const r: SheetRect = [block[0], block[1], block[2] + GAP_MM, block[3] + GAP_MM];
    const split: SheetRect[] = [];
    for (const f of free) {
      if (!intersects(f, r)) { split.push(f); continue; }
      if (r[0] > f[0] + EPS) split.push([f[0], f[1], r[0], f[3]]);
      if (r[1] > f[1] + EPS) split.push([f[0], f[1], f[2], r[1]]);
      if (r[2] < f[2] - EPS) split.push([r[2], f[1], f[2], f[3]]);
      if (r[3] < f[3] - EPS) split.push([f[0], r[3], f[2], f[3]]);
    }
    free = split.filter((a, i) => !split.some((b, j) => i !== j && contains(b, a) && (!contains(a, b) || j < i)));
  }
  const place = free.filter(r => r[2] - r[0] + EPS >= size[0] + GAP_MM && r[3] - r[1] + EPS >= size[1] + GAP_MM).sort((a, b) => a[1] - b[1] || a[0] - b[0])[0];
  return place ? [place[0], place[1]] : null;
}

export function targetGrains(plan: SheetPlan, area: string, grains: Record<string, Grain[]>): Grain[] {
  const ids = new Set(plan.targets[area] ?? []);
  return (grains[area] ?? []).filter(g => ids.has(g.id));
}
/** Nearest legal edge; union intervals implicitly by checking all candidates. */
export function snapGap(value: number, axis: 0 | 1, span: [number, number], grains: Grain[], min: number, max: number): number | null {
  const boxes = grains.map(g => g.bbox_um).filter(b => b[1 - axis] < span[1] - EPS && b[3 - axis] > span[0] + EPS);
  const candidates = [Math.max(min, Math.min(max, value)), min, max, ...boxes.flatMap(b => [b[axis], b[axis + 2]])];
  return candidates.filter(v => v >= min && v <= max && !boxes.some(b => v > b[axis] + EPS && v < b[axis + 2] - EPS)).sort((a, b) => Math.abs(a - value) - Math.abs(b - value) || a - b)[0] ?? null;
}
export function cropRect(rect: SheetRect, edge: number, value: number, bounds: SheetRect, grains: Grain[]): SheetRect {
  const axis = edge % 2 as 0 | 1;
  const span: [number, number] = axis === 0 ? [rect[1], rect[3]] : [rect[0], rect[2]];
  const min = edge < 2 ? bounds[axis] : rect[axis] + EPS;
  const max = edge < 2 ? rect[axis + 2] - EPS : bounds[axis + 2];
  const at = snapGap(value, axis, span, grains, min, max);
  const next: SheetRect = [...rect];
  if (at !== null) next[edge] = at;
  return next;
}
export function grainChanges(before: SheetRect, after: SheetRect, grains: Grain[]) {
  return { leaving: grains.filter(g => contains(before, g.bbox_um) && !contains(after, g.bbox_um)), entering: grains.filter(g => !contains(before, g.bbox_um) && contains(after, g.bbox_um)) };
}

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const index = (v: unknown) => number(v) && Number.isSafeInteger(v) && (v as number) >= 0;
const tuple = (v: unknown, n: number) => Array.isArray(v) && v.length === n && v.every(number);
const stripKey = (v: unknown) => object(v) && typeof v.area === 'string' && typeof v.grains_hash === 'string' && index(v.split) && (v.split as number) <= 0xffffffff;
function readableEdit(v: unknown): boolean {
  if (!object(v)) return false;
  switch (v.op) {
    case 'move': return stripKey(v.strip) && index(v.sheet) && (v.origin_mm == null || tuple(v.origin_mm, 2));
    case 'add_sheet': return index(v.at);
    case 'remove_sheet': return index(v.sheet) && (v.move_content === undefined || typeof v.move_content === 'boolean');
    case 'move_sheet': return index(v.from) && index(v.to);
    case 'crop': return stripKey(v.band) && tuple(v.mosaic_rect_um, 4);
    case 'split': return stripKey(v.band) && (v.axis === 'x' || v.axis === 'y') && number(v.at_um);
    case 'join': return stripKey(v.band_a) && stripKey(v.band_b);
    case 'separate': case 'hide': case 'show': return stripKey(v.strip);
    case 'label': return stripKey(v.strip) && typeof v.text === 'string';
    case 'repack': case 'arrange': case 'rerun': return true;
    case 'place': return stripKey(v.strip) && index(v.sheet) && index(v.row) && index(v.index);
    case 'unplace_grains': return typeof v.area === 'string' && Array.isArray(v.grains) && v.grains.length > 0 && v.grains.every(g => typeof g === 'string');
    case 'scale_section': return Array.isArray(v.strips) && v.strips.length > 0 && v.strips.every(stripKey) && (v.um_per_mm === null || number(v.um_per_mm) && (v.um_per_mm as number) > 0);
    case 'move_grains': return typeof v.area === 'string' && Array.isArray(v.grains) && v.grains.length > 0 && v.grains.every(g => typeof g === 'string') && object(v.to) && (stripKey(v.to.strip) || index(v.to.sheet) && (v.to.origin_mm == null || tuple(v.to.origin_mm, 2)));
    case 'order_samples': return Array.isArray(v.samples) && v.samples.every(s => typeof s === 'string');
    case 'scale_sample': return typeof v.sample === 'string' && (v.um_per_mm === null || number(v.um_per_mm) && (v.um_per_mm as number) > 0);
    case 'lock': return typeof v.locked === 'boolean' && object(v.target) && (index(v.target.sheet) || Array.isArray(v.target.strips) && v.target.strips.length > 0 && v.target.strips.every(stripKey));
    case 'auto_arrange': case 'auto_arrange_page': return Array.isArray(v.strips) && v.strips.every(stripKey);
    case 'transform': case 'transform_page': return Array.isArray(v.pieces) && v.pieces.length > 0 && v.pieces.every(p => object(p) && stripKey(p.strip) && index(p.sheet) && tuple(p.origin_mm,2) && number(p.scale) && (p.scale as number)>0 && number(p.rotation_deg));
    default: return false;
  }
}

/** Guard raw project JSON before using it for controls or replay. Never change the stored value. */
export function readPrintEdits(v: unknown): PrintEdits | null {
  if (!object(v) || !object(v.params) || !Array.isArray(v.edits) || !v.edits.every(readableEdit)) return null;
  if (v.version !== undefined && v.version !== 1 && v.version !== 2 && v.version !== 3) return null;
  if (v.anchors !== undefined && (!Array.isArray(v.anchors) || !v.anchors.every(a => object(a) && stripKey(a.key) && Array.isArray(a.grains) && a.grains.every(g => typeof g === 'string')))) return null;
  if (v.um_per_mm !== undefined && !number(v.um_per_mm)) return null;
  const p = v.params;
  const fields = (o: Record<string, unknown>, names: string[], valid: (v: unknown) => boolean) => names.every(k => o[k] === undefined || valid(o[k]));
  if (!fields(p, ['paper', 'title', 'lab', 'project', 'registration_file', 'printed'], v => typeof v === 'string')
    || !fields(p, ['landscape'], v => typeof v === 'boolean')
    || !fields(p, ['margin_mm', 'target_grain_mm', 'pad_um', 'gap_break_um', 'context_um', 'overlap_um', 'max_repeated_fraction', 'min_grain_um', 'max_grain_um'], number)
    || !fields(p, ['min_group', 'min_cluster_grains', 'min_cut_grains'], index)
    || !fields(p, ['packing'], v => v === 'lines' || v === 'packed')
    || !fields(p, ['um_per_mm'], v => number(v) || typeof v === 'string' && (/^(auto)?$/i.test(v.trim()) || /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(v.trim()) && number(Number(v))))
    || !fields(p, ['spot_sizes_um'], v => Array.isArray(v) && v.every(number))) return null;
  if (p.enhance !== undefined && (!object(p.enhance)
    || !fields(p.enhance, ['denoise', 'sharpen', 'strip'], v => typeof v === 'boolean')
    || !fields(p.enhance, ['denoise_h', 'sharpen_radius', 'sharpen_amount', 'strip_margin_um'], number)
    || !fields(p.enhance, ['strip_grey'], v => index(v) && (v as number) <= 255))) return null;
  return { ...v, um_per_mm: v.um_per_mm ?? 0 } as unknown as PrintEdits;
}

/** v3 replays the saved paper geometry instead of silently rebuilding hand edits
 * at a new scale. Explain which automatic settings the replay has retained. */
export function retainedSheetParameters(rendered: SheetPlan, automatic: SheetPlan): string[] {
  const fields = ['paper', 'landscape', 'margin_mm', 'um_per_mm', 'target_grain_mm', 'pad_um', 'gap_break_um', 'context_um', 'min_group', 'min_cluster_grains', 'overlap_um', 'min_cut_grains', 'max_repeated_fraction', 'min_grain_um', 'max_grain_um', 'packing'] as const;
  const labels: Record<typeof fields[number], string> = { paper:'paper', landscape:'orientation', margin_mm:'margin', um_per_mm:'scale', target_grain_mm:'target grain size', pad_um:'padding', gap_break_um:'band gap', context_um:'context', min_group:'minimum group', min_cluster_grains:'minimum cluster', overlap_um:'overlap', min_cut_grains:'minimum cut', max_repeated_fraction:'repeat limit', min_grain_um:'minimum grain size', max_grain_um:'maximum grain size', packing:'packing' };
  return fields.filter(key => JSON.stringify(rendered.params[key]) !== JSON.stringify(automatic.params[key])).map(key => labels[key]);
}

/** Store only on the open project; the usual Save writes the record on both hosts. */
export function storePrintEdits(app: { project: Project | null; readOnly: boolean; dirty: boolean }, plan: SheetPlan, edits: StripEdit[], current: SheetPlan = plan, modern?: boolean) {
  if (!app.project || app.readOnly) return;
  const saved = readPrintEdits(app.project.print_sheets);
  // An explicit editor mode must not reinterpret a saved prefix. Callers that
  // omit it keep the historical operation-based version inference (also on undo).
  if (edits.length) app.project.print_sheets = Object.freeze(makePrintEdits(plan, edits, current, saved?.anchors, modern ?? false, modern !== undefined ? saved : undefined));
  else {
    const previous = readPrintEdits(app.project.print_sheets);
    const template = !!plan.params.template;
    const defaults = {spots:template?'placed':'none', spot_names:'full', grain_labels:!template};
    const display = Object.fromEntries(Object.entries(defaults).flatMap(([key, value]) => {
      const saved = previous?.params[key as keyof typeof defaults];
      return saved !== undefined && saved !== value ? [[key, saved]] : [];
    }));
    if (Object.keys(display).length) app.project.print_sheets = {version:3, params:{...transportSnapshot(plan.params), ...display}, um_per_mm:plan.um_per_mm, edits:[]};
    else delete app.project.print_sheets;
  }
  app.dirty = true;
}

/** Core recomputes refresh the record; print edits are held by the UI until Save. */
export function keepPrintEdits(record: Project, current: Project | null): Project {
  if (current?.uuid === record.uuid) {
    if (current.image_edits !== undefined) record.image_edits = current.image_edits;
    else delete record.image_edits;
    keepProjectPrint(record, current);
  }
  return record;
}

/** One active edit list for preview, undo/redo and project saves. */
export class StripHistory {
  edits: StripEdit[] = [];
  future: StripEdit[][] = [];
  past: StripEdit[][] = [];
  get count() { return this.edits.length; }
  load(edits: StripEdit[]) {
    if (this.edits.length===edits.length && this.edits.every((e,i)=>e===edits[i] || editText(e)===editText(edits[i]))) return;
    this.edits = edits.map(snapshotPrintEdit); this.past = []; this.future = [];
  }
  push(edit: StripEdit) { this.past.push(this.edits); this.edits = [...this.edits, edit]; this.future = []; }
  undo() { const next = this.past.pop(); if (next) { this.future.push(this.edits); this.edits = next; } }
  redo() { const next = this.future.pop(); if (next) { this.past.push(this.edits); this.edits = next; } }
  /** Remove refused operations by identity, even if more input arrived during rendering. */
  reject(rendered: StripEdit[], dropped: number[]) {
    const refused = new Set(dropped.map(i => rendered[i]).filter(e => e !== undefined));
    if (!refused.size) return;
    const clean = (edits: StripEdit[]) => edits.filter(e => !refused.has(e));
    const same = (a: StripEdit[], b: StripEdit[]) => a.length === b.length && a.every((e, i) => e === b[i]);
    this.edits = clean(this.edits);
    // Each stack ends at the state nearest the current list. Drop no-op undo/redo steps.
    const prune = (stack: StripEdit[][]) => {
      const states = stack.map(clean);
      return states.filter((state, i) => !same(state, states[i + 1] ?? this.edits));
    };
    this.past = prune(this.past);
    this.future = prune(this.future);
  }
  rebase(dropped: number[]) { this.edits = this.edits.filter((_, i) => !dropped.includes(i)); this.past = []; this.future = []; }
  automatic() { this.past.push(this.edits); this.edits = []; this.future = []; }
}

/** Recover direct sibling keys using the core's monotonically increasing counters. */
export function splitPairs(base: SheetPlan, edits: StripEdit[], dropped: number[] = []): [StripKey, StripKey][] {
  const counters = new Map<string, number>();
  const family = (k: StripKey) => JSON.stringify([k.area, k.grains_hash]);
  for (const s of base.strips) for (const b of s.bands) counters.set(family(b.key), Math.max(counters.get(family(b.key)) ?? 0, b.key.split));
  let pairs: [StripKey, StripKey][] = [];
  edits.forEach((e, i) => {
    if (dropped.includes(i)) return;
    if (e.op === 'split') {
      const n = counters.get(family(e.band)) ?? 0;
      pairs.push([{ ...e.band, split: n + 1 }, { ...e.band, split: n + 2 }]);
      counters.set(family(e.band), n + 2);
    } else if (e.op === 'join') pairs = pairs.filter(p => !p.some(k => sameKey(k, e.band_a)));
  });
  return pairs;
}

export const V3_OPS = new Set(['move_grains', 'place', 'order_samples', 'scale_sample', 'scale_section', 'unplace_grains', 'lock', 'rerun']);

/** Every preview and save uses the same interpretation of a historical prefix. */
export function printRecipeVersion(edits: StripEdit[], modern = false, saved?: PrintEdits | null): 2 | 3 | undefined {
  const useModern = saved?.edits.length ? saved.version === 3 : modern;
  return useModern || edits.some(e => V3_OPS.has(e.op) || e.op === 'remove_sheet' && e.move_content !== undefined) ? 3 : edits.some(e => ['arrange', 'transform', 'auto_arrange', 'transform_page', 'auto_arrange_page'].includes(e.op)) ? 2 : undefined;
}

export function savedArrangeMode(edits: StripEdit[]): boolean {
  return edits.some(e => e.op === 'arrange' || e.op === 'auto_arrange' || e.op === 'auto_arrange_page' || (e.op === 'transform' || e.op === 'transform_page') && e.pieces.some(p => p.scale !== 1 || p.rotation_deg !== 0));
}

export function makePrintEdits(plan: SheetPlan, edits: StripEdit[], current: SheetPlan = plan, previous: StripAnchor[] = [], modern = false, saved?: PrintEdits | null): PrintEdits {
  const version = printRecipeVersion(edits, modern, saved);
  const newlyUnplaced = new Set((current.unplaced ?? []).filter(g => g.reason === 'new').map(g => g.area + '/' + g.grain));
  const anchors = collectAnchors([plan, current], previous).map(a => ({ ...a, grains: a.grains.filter(g => !newlyUnplaced.has(a.key.area + '/' + g)) }));
  // Print recipes are JSON. Their inputs may be reactive project values, which
  // structuredClone cannot copy (notably the anchors from the previous save).
  // Geometry is an immutable engine result. Share it through history and recipes;
  // JSON normalization of the small editable envelope keeps the saved bytes exact.
  const recipe = JSON.parse(JSON.stringify({ ...(version ? { version } : {}), params: plan.params, um_per_mm: plan.um_per_mm, edits: [], anchors }));
  recipe.edits = edits.map(snapshotPrintEdit);
  if (version === 3 && edits.length) recipe.base_plan = current.edit_base ?? plan.edit_base ?? plan;
  return recipe;
}

/** Include original and newly created band identities; never write mount geometry. */
export function collectAnchors(plans: SheetPlan[], previous: StripAnchor[] = []): StripAnchor[] {
  const anchors = new Map(previous.map(a => [keyId(a.key), { key: { ...a.key }, grains: [...a.grains] }]));
  for (const plan of plans) for (const strip of plan.strips) {
    if (!strip.bands) continue; // Older minimal previews may carry keys without band geometry.
    const add = (key: StripKey, grains: string[]) => {
      const old = anchors.get(keyId(key));
      anchors.set(keyId(key), { key: { ...key }, grains: [...new Set([...(old?.grains ?? []), ...grains])] });
    };
    add(strip.key, strip.bands.flatMap(b => b.grains));
    for (const band of strip.bands) add(band.key, band.grains);
  }
  return [...anchors.values()];
}

/** Engine row ids need not be contiguous; placement uses the visible row index. */
export function sheetRows(plan: SheetPlan, sheet: number): SheetStrip[][] {
  const strips = plan.strips.filter(s => !s.hidden && s.sheet === sheet)
    .sort((a, b) => a.origin_mm[1] - b.origin_mm[1] || a.origin_mm[0] - b.origin_mm[0]);
  const rows: SheetStrip[][] = [];
  for (const s of strips) {
    const row = rows.find(row => plan.params.planner_version && plan.params.planner_version >= 2
      ? Math.abs(row[0].origin_mm[1] - s.origin_mm[1]) < EPS : row[0].row === s.row);
    if (row) row.push(s); else rows.push([s]);
  }
  return rows;
}
export const sheetLocked = (plan: SheetPlan, sheet: number) => plan.locked_sheets?.includes(sheet) ?? false;
export function stripRefusal(plan: SheetPlan, strip: SheetStrip): string | null {
  if (sheetLocked(plan, strip.sheet)) return 'Sheet is locked';
  if (sheetRows(plan, strip.sheet).find(row => row.some(s => sameKey(s.key, strip.key)))?.some(s => s.locked)) return 'Row is locked';
  return null;
}
export function targetRefusal(plan: SheetPlan, sheet: number, row?: number): string | null {
  if (!Number.isInteger(sheet) || sheet < 0 || sheet > plan.sheet_bodies.length) return 'Choose an existing sheet';
  if (sheet === plan.sheet_bodies.length) return row === undefined || row === 0 ? null : 'A new page starts at row 1';
  if (sheetLocked(plan, sheet)) return 'Sheet is locked';
  const rows = sheetRows(plan, sheet);
  if (row !== undefined && (row < 0 || row > rows.length)) return 'Choose an existing row or a new row';
  return row === undefined ? null : rows[row]?.map(s => stripRefusal(plan, s)).find(Boolean) ?? null;
}
export function editRefusal(plan: SheetPlan, edit: StripEdit): string | null {
  const find = (key: StripKey) => plan.strips.find(s => sameKey(s.key, key) || s.bands.some(b => sameKey(b.key, key)));
  const locked = (keys: StripKey[]) => keys.map(find).filter((s): s is SheetStrip => !!s).map(s => stripRefusal(plan, s)).find(Boolean) ?? null;
  if (edit.op === 'transform_page' || edit.op === 'auto_arrange_page') {
    const keys = edit.op === 'transform_page' ? edit.pieces.map(p => p.strip) : edit.strips;
    const source = keys.map(find).find(s => s && stripRefusal(plan, s));
    const target = edit.op === 'transform_page' ? edit.pieces.find(p => sheetLocked(plan, p.sheet)) : undefined;
    if (source || target) return `Page ${(source?.sheet ?? target!.sheet) + 1} has a locked piece or page. Unlock it before arranging these pieces.`;
    if (edit.op === 'transform_page') {
      const invalid = edit.pieces.find(p => p.sheet < 0 || p.sheet > plan.sheet_bodies.length);
      if (invalid) return `Page ${invalid.sheet + 1} is not available. Choose an existing page.`;
    }
    return null;
  }
  switch (edit.op) {
    case 'lock': case 'rerun': return null;
    case 'place': return locked([edit.strip]) ?? targetRefusal(plan, edit.sheet, edit.row);
    case 'move': return locked([edit.strip]) ?? targetRefusal(plan, edit.sheet);
    case 'move_grains': {
      const sources = plan.strips.filter(s => s.area === edit.area && s.bands.some(b => b.grains.some(g => edit.grains.includes(g))));
      const refused = sources.map(s => stripRefusal(plan, s)).find(Boolean);
      if (refused) return refused;
      if ('sheet' in edit.to) return targetRefusal(plan, edit.to.sheet);
      const dest = find(edit.to.strip);
      if (!dest) return 'Target band is no longer available';
      if (sources.some(s => s.sample !== dest.sample)) return 'Grains must stay with their sample; choose a sheet to make a new band';
      return stripRefusal(plan, dest);
    }
    case 'unplace_grains': return plan.strips.filter(s => s.area === edit.area && s.bands.some(b => b.grains.some(g => edit.grains.includes(g)))).map(s => stripRefusal(plan, s)).find(Boolean) ?? null;
    case 'scale_section': return locked(edit.strips);
    case 'scale_sample': return plan.strips.filter(s => s.sample === edit.sample).map(s => stripRefusal(plan, s)).find(Boolean) ?? null;
    case 'order_samples': return plan.strips.map(s => stripRefusal(plan, s)).find(Boolean) ?? null;
    case 'crop': case 'split': return locked([edit.band]);
    case 'join': return locked([edit.band_a, edit.band_b]);
    case 'transform': return locked(edit.pieces.map(p => p.strip)) ?? edit.pieces.map(p => targetRefusal(plan, p.sheet)).find(Boolean) ?? null;
    case 'auto_arrange': return locked(edit.strips);
    case 'remove_sheet': return edit.sheet >= plan.sheet_bodies.length ? 'Choose an existing sheet' : targetRefusal(plan, edit.sheet) ?? plan.strips.filter(s => !s.hidden && s.sheet === edit.sheet).map(s => stripRefusal(plan, s)).find(Boolean) ?? null;
    case 'move_sheet': {
      const sheets = Array.from({ length: Math.abs(edit.to - edit.from) + 1 }, (_, i) => Math.min(edit.to, edit.from) + i);
      return sheets.map(sheet => targetRefusal(plan, sheet)).find(Boolean)
        ?? plan.strips.filter(s => sheets.includes(s.sheet)).map(s => stripRefusal(plan, s)).find(Boolean) ?? null;
    }
    case 'add_sheet': return null;
    case 'repack': case 'arrange': return plan.strips.map(s => stripRefusal(plan, s)).find(Boolean) ?? null;
    default: return locked([edit.strip]);
  }
}

export interface BandSlot { sheet: number; row: number; index: number }
export function bandSlot(plan: SheetPlan, strip: SheetStrip): BandSlot {
  const rows = sheetRows(plan, strip.sheet), row = rows.findIndex(r => r.some(s => sameKey(s.key, strip.key)));
  return { sheet: strip.sheet, row: Math.max(0, row), index: Math.max(0, rows[row]?.findIndex(s => sameKey(s.key, strip.key)) ?? 0) };
}
/** Keyboard pickup chooses a destination only; Enter is the sole history change. */
export function stepSlot(plan: SheetPlan, slot: BandSlot, key: string, moving: StripKey[] = []): BandSlot {
  let { sheet, row, index } = slot;
  if (key === 'PageDown' || key === 'PageUp') { sheet = Math.max(0, Math.min(plan.sheet_bodies.length, sheet + (key === 'PageDown' ? 1 : -1))); row = sheetRows(plan, sheet).length; index = 0; }
  const rows = sheetRows(plan, sheet);
  if (key === 'ArrowDown' || key === 'ArrowUp') { row = Math.max(0, Math.min(rows.length, row + (key === 'ArrowDown' ? 1 : -1))); index = 0; }
  if (key === 'ArrowRight' || key === 'ArrowLeft') index = Math.max(0, Math.min(rows[row]?.filter(s => !moving.some(k => sameKey(k, s.key))).length ?? 0, index + (key === 'ArrowRight' ? 1 : -1)));
  return { sheet, row, index };
}
export function sampleList(plan: SheetPlan) {
  const ordered = plan.strips.filter(s => !s.hidden).sort((a, b) => a.sheet - b.sheet || a.origin_mm[1] - b.origin_mm[1] || a.origin_mm[0] - b.origin_mm[0]);
  const names = [...new Set(ordered.map(s => s.sample))];
  return names.map(name => {
    const strips = plan.strips.filter(s => !s.hidden && s.sample === name);
    return { name, grains: new Set(strips.flatMap(s => s.bands.flatMap(b => b.grains.map(g => s.area + '/' + g)))).size, sheets: new Set(strips.map(s => s.sheet)).size };
  });
}

/** Mark only newly submitted edits. Saving/reopening never upgrades old edits. */
export function pageLocalEdit(plan: SheetPlan, edit: StripEdit): StripEdit {
  if ((plan.params.planner_version ?? 0) < 2) return edit;
  if (edit.op === 'transform') return {...edit, op:'transform_page'};
  if (edit.op === 'auto_arrange') return {...edit, op:'auto_arrange_page'};
  return edit;
}

/** Validate before touching shared undo or project state, including engine refusals. */
export async function proposeLayoutEdit<T extends { dropped?: { index: number; reason: string }[] }>(
  plan: SheetPlan, edits: StripEdit[], edit: StripEdit, replay: (edits: StripEdit[]) => Promise<T | null>,
): Promise<{ refused: string; result?: T } | { edits: StripEdit[]; result: T } | null> {
  return proposeLayoutEdits(plan, edits, [edit], replay);
}

/** A failed member cancels the entire gesture before checkpoint, persistence or publication. */
export async function proposeLayoutEdits<T extends { dropped?: { index: number; reason: string }[] }>(
  plan: SheetPlan, edits: StripEdit[], actions: StripEdit[], replay: (edits: StripEdit[]) => Promise<T | null>,
): Promise<{ refused: string; result?: T } | { edits: StripEdit[]; result: T } | null> {
  if (!actions.length) return null;
  const localActions = actions.map(action => pageLocalEdit(plan, action));
  for (const action of localActions) { const refused = editRefusal(plan, action); if (refused) return { refused }; }
  const next = [...edits, ...transportSnapshot(localActions)];
  const result = await replay(next);
  if (!result) return null;
  // A new operation must not silently invalidate an earlier accepted action.
  const dropped = result.dropped?.[0];
  // Rejected candidates never replace the accepted engine job.
  if (dropped) return { refused: dropped.reason };
  return { edits: next, result };
}

/** Section overrides belong to the edit list, never to the registered grains. */
export function sectionScale(plan: SheetPlan, strip: SheetStrip, edits: StripEdit[] = []): number {
  if (strip.section_um_per_mm != null) return strip.section_um_per_mm;
  if (strip.transform) return sampleScale(plan, strip) / strip.transform.scale;
  for (let i = edits.length - 1; i >= 0; i--) {
    const e = edits[i];
    if (e.op === 'scale_section' && e.strips.some(k => sameKey(k, strip.key))) return e.um_per_mm ?? sampleScale(plan, strip);
  }
  return sampleScale(plan, strip);
}
export function cornerScale(scale: number, size: [number, number], delta: [number, number], corner: number): number {
  const dx = delta[0] * (corner % 2 ? 1 : -1), dy = delta[1] * (corner < 2 ? -1 : 1);
  const ratio = Math.max(0.02, Math.min(50, 1 + (dx * size[0] + dy * size[1]) / (size[0] ** 2 + size[1] ** 2)));
  return scale / ratio;
}
export function emptyPages(plan: SheetPlan) {
  return plan.sheet_bodies.map((_, i) => i).filter(i => !plan.strips.some(s => !s.hidden && s.sheet === i));
}
export function pageItems(plan: SheetPlan) {
  const empty = new Set(emptyPages(plan));
  return plan.sheet_bodies.map((_, index) => ({ index, label: `Page ${index + 1}`, empty: empty.has(index), locked: sheetLocked(plan, index) }));
}
export function toggleGrainSelection(selection: GrainSelection[], grain: GrainSelection, additive: boolean) {
  const has = selection.some(g => g.area === grain.area && g.grain === grain.grain);
  return additive ? has ? selection.filter(g => g.area !== grain.area || g.grain !== grain.grain) : [...selection, grain] : has ? selection : [grain];
}
export function grainGroups(selection: GrainSelection[]) {
  const groups = new Map<string, Set<string>>();
  for (const { area, grain } of selection) { const ids = groups.get(area) ?? new Set(); ids.add(grain); groups.set(area, ids); }
  return [...groups].map(([area, ids]) => ({ area, grains: [...ids] }));
}
export function unplaceSelection(selection: GrainSelection[]): StripEdit[] {
  return grainGroups(selection).map(group => ({ op: 'unplace_grains', ...group }));
}
export function placeSelection(selection: GrainSelection[], sheet: number, origin?: [number, number]): StripEdit[] {
  return grainGroups(selection).map(group => ({ op: 'move_grains', ...group, to: { sheet, ...(origin ? { origin_mm: origin } : {}) } }));
}
export function unplacedMessage(plan: SheetPlan) {
  const entries = plan.unplaced ?? [], added = entries.filter(g => g.reason === 'new').length, removed = entries.length - added;
  return [added ? `${added} new grain${added === 1 ? '' : 's'} not placed yet` : '', removed ? `${removed} grain${removed === 1 ? '' : 's'} unplaced` : ''].filter(Boolean).join('; ');
}
export function selectedStrips(plan: SheetPlan, keys: StripKey[]) { const ids = new Set(keys.map(keyId)); return plan.strips.filter(s => !s.hidden && ids.has(keyId(s.key))); }
export function boxSelection(plan: SheetPlan, sheet: number, rect: SheetRect, grains: Record<string, Grain[]>, edits: StripEdit[] = []) {
  const bands: StripKey[] = [], chosen: GrainSelection[] = [];
  for (const s of plan.strips.filter(s => !s.hidden && s.sheet === sheet)) {
    if (intersects(rect, stripBlock(s))) bands.push(s.key);
    const lookup = new Map((grains[s.area] ?? []).map(g => [g.id, g]));
    for (const b of s.bands) {
      const br = bandRect(s, b, sectionScale(plan, s, edits)), k = sectionScale(plan, s, edits);
      for (const id of b.grains) {
        const g = lookup.get(id); if (!g) continue;
        const r: SheetRect = [br[0] + (g.bbox_um[0] - b.mosaic_rect_um[0]) / k, br[1] + (g.bbox_um[1] - b.mosaic_rect_um[1]) / k, br[0] + (g.bbox_um[2] - b.mosaic_rect_um[0]) / k, br[1] + (g.bbox_um[3] - b.mosaic_rect_um[1]) / k];
        if (contains(rect, r)) chosen.push({ area: s.area, grain: id });
      }
    }
  }
  return { bands, grains: chosen };
}
export interface LayoutGuide { axis: 0 | 1; at: number }
/** One rigid group delta, measured against page margins and sibling edges/centres. */
export function snapBands(plan: SheetPlan, keys: StripKey[], delta: [number, number], tolerance = 2, rects?: SheetRect[]): { delta: [number, number]; guides: LayoutGuide[] } {
  const selected = selectedStrips(plan, keys), ids = new Set(keys.map(keyId));
  if (!selected.length || tolerance <= 0) return { delta, guides: [] };
  const out: [number, number] = [...delta], guides: LayoutGuide[] = [];
  const body = plan.sheet_bodies[selected[0].sheet].body_rect_mm;
  const siblings = plan.strips.filter(s => !s.hidden && s.sheet === selected[0].sheet && !ids.has(keyId(s.key)));
  for (const axis of [0, 1] as const) {
    const targets = [body[axis], (body[axis] + body[axis + 2]) / 2, body[axis + 2], ...siblings.flatMap(s => { const r = stripBlock(s); return [r[axis], (r[axis] + r[axis + 2]) / 2, r[axis + 2]]; })];
    const candidates = (rects ?? selected.map(s => stripBlock(s))).flatMap(r => [r[axis], (r[axis] + r[axis + 2]) / 2, r[axis + 2]].flatMap(edge => targets.map(at => ({ shift: at - edge - delta[axis], at }))));
    const best = candidates.filter(c => Math.abs(c.shift) <= tolerance).sort((a, b) => Math.abs(a.shift) - Math.abs(b.shift))[0];
    if (best) { out[axis] += best.shift; guides.push({ axis, at: best.at }); }
  }
  return { delta: out, guides };
}
/** Existing transform batches encode a rigid translation in one operation per area. */
export function moveBandSelection(plan: SheetPlan, keys: StripKey[], delta: [number, number], sheet?: number): StripEdit[] {
  const strips = selectedStrips(plan, keys);
  if (strips.length === 1) return [{ op: 'move', strip: strips[0].key, sheet: sheet ?? strips[0].sheet, origin_mm: [strips[0].origin_mm[0] + delta[0], strips[0].origin_mm[1] + delta[1]] }];
  const areas = [...new Set(strips.map(s => s.area))];
  return areas.map(area => ({ op: 'transform', pieces: strips.filter(s => s.area === area).map(s => ({ strip: s.key, sheet: sheet ?? s.sheet, origin_mm: [s.origin_mm[0] + delta[0], s.origin_mm[1] + delta[1]], scale: s.transform?.scale ?? 1, rotation_deg: s.transform?.rotation_deg ?? 0 })) }));
}
/** Two or more selected sections become full-width rows with an explicit white gap. */
export function fullWidthBands(plan: SheetPlan, keys: StripKey[], gap: number, edits: StripEdit[] = []): StripEdit[] {
  if (!Number.isFinite(gap) || gap < 0) return [];
  const strips = selectedStrips(plan, keys).sort((a, b) => a.origin_mm[1] - b.origin_mm[1] || a.origin_mm[0] - b.origin_mm[0]);
  if (!strips.length) return [];
  const sheet = strips[0].sheet, body = plan.sheet_bodies[sheet].body_rect_mm;
  let y = body[1]; const actions: StripEdit[] = [];
  for (const s of strips) {
    const k = sectionScale(plan, s, edits), width = s.bands.reduce((n, b) => n + b.mosaic_rect_um[2] - b.mosaic_rect_um[0], 0);
    const fixed = Math.max(0, s.size_mm[0] - width / k), divider = s.labelled ? 0 : GAP_MM;
    const scale = width / (body[2] - body[0] - divider - fixed);
    if (!(scale > 0 && Number.isFinite(scale))) return [];
    actions.push({ op: 'scale_section', strips: [s.key], um_per_mm: scale }, { op: 'move', strip: s.key, sheet, origin_mm: [body[0] + divider, y] });
    y += LABEL_MM + Math.max(0, s.size_mm[1] - LABEL_MM) * k / scale + gap;
  }
  return actions;
}

export function paperGrains(plan: SheetPlan, grains: Record<string, Grain[]>, edits: StripEdit[] = []) {
  const out: { area: string; grain: string; sheet: number; rect: SheetRect }[] = [];
  const lookup = Object.fromEntries(Object.entries(grains).map(([a, gs]) => [a, new Map(gs.map(g => [g.id, g]))]));
  for (const s of plan.strips.filter(s => !s.hidden)) for (const b of s.bands) {
    const k = sectionScale(plan, s, edits), r = bandRect(s, b, k);
    for (const id of b.grains) {
      const g = lookup[s.area]?.get(id); if (!g) continue;
      out.push({ area: s.area, grain: id, sheet: s.sheet, rect: [r[0] + (g.bbox_um[0] - b.mosaic_rect_um[0]) / k, r[1] + (g.bbox_um[1] - b.mosaic_rect_um[1]) / k, r[0] + (g.bbox_um[2] - b.mosaic_rect_um[0]) / k, r[1] + (g.bbox_um[3] - b.mosaic_rect_um[1]) / k] });
    }
  }
  return out;
}
export function moveSelectedGrains(plan: SheetPlan, selection: GrainSelection[], grains: Record<string, Grain[]>, delta: [number, number], sheet: number, edits: StripEdit[] = []): StripEdit[] {
  const rects = paperGrains(plan, grains, edits);
  return grainGroups(selection).map(group => {
    const owned = rects.filter(g => g.area === group.area && group.grains.includes(g.grain));
    const origin: [number, number] = [Math.min(...owned.map(g => g.rect[0])) + delta[0], Math.min(...owned.map(g => g.rect[1])) - LABEL_MM + delta[1]];
    return { op: 'move_grains', ...group, to: { sheet, ...(owned.length ? { origin_mm: origin } : {}) } };
  });
}

/** Follow the destination restored by undo/redo, including a restored blank page.
 * Before replay, null returns the destination hint without guessing the page
 * count. The engine bounds it against its actual restored plan. */
export function historyPage(plan: SheetPlan | null, edits: StripEdit[], current: number): number {
  const last = edits.at(-1);
  const destination = last?.op === 'add_sheet' ? last.at
    : last?.op === 'move_sheet' ? last.to
    : last?.op === 'remove_sheet' ? Math.max(0, last.sheet - 1)
    : last?.op === 'move' || last?.op === 'place' ? last.sheet
    : last?.op === 'move_grains' && 'sheet' in last.to ? last.to.sheet
    : last?.op === 'transform' || last?.op === 'transform_page' ? last.pieces[0]?.sheet
    : undefined;
  return Math.max(0, plan ? Math.min(destination ?? current, plan.sheet_bodies.length - 1) : destination ?? current);
}

/** Measure decorations with the engine before fitting complete section blocks.
 * Previews stay outside history; the returned scales and moves are one action.
 */
export async function measuredFullWidthBands(plan: SheetPlan, keys: StripKey[], gap: number, preview: (actions: StripEdit[]) => Promise<{ plan: SheetPlan } | null>): Promise<StripEdit[] | null> {
  const initial = fullWidthBands(plan, keys, gap);
  if (!initial.length) return null;
  const seed = await preview(initial);
  if (!seed) return null;
  const strips = selectedStrips(seed.plan, keys), sheet = selectedStrips(plan, keys)[0].sheet;
  const body = seed.plan.sheet_bodies[sheet].body_rect_mm, width = body[2] - body[0];
  const scales: StripEdit[] = strips.map(s => {
    const r = stripBlock(s);
    return { op: 'scale_section', strips: [s.key], um_per_mm: sectionScale(seed.plan, s) * (r[2] - r[0]) / width };
  });
  const measured = await preview(scales);
  if (!measured) return null;
  // Replay can reserve a larger shared key before the final explicit moves.
  // Fit against that measured header as well as the frozen page body.
  let y = Math.max(measured.plan.sheet_bodies[sheet].body_rect_mm[1],
    measured.plan.params.margin_mm! + measured.plan.cut_stats.header_mm[Number(sheet > 0)] + 1);
  const moves: StripEdit[] = strips.map(s => {
    const actual = measured.plan.strips.find(t => sameKey(t.key, s.key))!;
    const r = stripBlock(actual), origin_mm: [number, number] = [body[0], y];
    y += r[3] - r[1] + gap;
    return { op: 'move', strip: s.key, sheet, origin_mm };
  });
  return [...scales, ...moves];
}
