import { spotDiameter } from './spot-size.ts';
// Spot helpers for the canvas: naming (same rules as grainatlas-core
// spots::format_name), snapping, hit tests and the stage mapping.

import { contains } from './polygon-edit.ts';
import { grainNumber } from './grain-lineage.ts';
import type { AreaRecord, Grain, Spot } from './core/types';

export function formatName(pattern: string, sample: string, grain: number | null, n: number): string {
  return pattern.replace(/\{(\w+)(?::(0\d+))?\}/g, (m, key: string, width?: string) => {
    let v: string;
    if (key === 'sample') return sample;
    else if (key === 'grain') v = String(grain ?? 0);
    else if (key === 'n') v = String(n);
    else return m;
    return width ? v.padStart(Number(width), '0') : v;
  });
}

/** The next `{n}` of a sample: one more than the highest of its spots. */
export function nextN(spots: Spot[], sample: string): number {
  return spots.reduce((m, s) => (s.sample === sample ? Math.max(m, s.n || 0) : m), 0) + 1;
}

export function projectNextN(spots: Spot[]): number {
  return spots.reduce((m, s) => Math.max(m, s.n || 0), 0) + 1;
}

export function nextNumber(spots: Spot[], sample: string, perSample: boolean): number {
  return perSample ? nextN(spots, sample) : projectNextN(spots);
}

/** Decimal entry accepts either separator and at most two decimal places. */
export function parseDiameter(text: string): number | null {
  const s = text.trim().replace(',', '.');
  if (!/^\d+(?:\.\d{0,2})?$/.test(s)) return null;
  const d = Number(s);
  return d >= 1 && d <= 500 ? d : null;
}

/** Move strictly to the next grid point, including from an off-grid diameter. */
export function stepDiameter(value: number, direction: number, step: number): number {
  const grid = value / step;
  const next = direction > 0 ? Math.floor(grid + 1e-9) + 1 : Math.ceil(grid - 1e-9) - 1;
  return Math.min(500, Math.max(1, Math.round(next * step * 100) / 100));
}

export function inside(poly: [number, number][], px: number, py: number) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[j];
    if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) c = !c;
  }
  return c;
}

/** The grain under a point; artifacts only when asked (selection), never for spot linking. */
export function grainAt(gs: Grain[], x: number, y: number, artifacts = false): Grain | null {
  for (const g of gs) {
    if (g.artifact && !artifacts) continue;
    const [x0, y0, x1, y1] = g.bbox_um;
    if (x < x0 || y < y0 || x > x1 || y > y1) continue;
    if (contains(g.polygon_um, [x, y])) return g;
  }
  return null;
}

/** Automatic local links require one strict interior match. Registered repairs use
 * Sync's original-position/ownership review instead of guessing from replacement order. */
function uniqueGrain(grains: Grain[], s: Spot): Grain | null {
  const hits = grains.filter(g => contains(g.polygon_um, [s.x_um, s.y_um]));
  return hits.length === 1 && !hits[0].artifact && !hits[0].split_from && !hits[0].merged_from?.length
    && contains(hits[0].polygon_um, [s.x_um, s.y_um], false) ? hits[0] : null;
}
const reviewedLink = (s: Spot) => s.grain_link_review && s.grain_link_review.grain_id === s.grain_id;
export const registeredSpot = (s: Spot) => !!s.acquisition_id || ('acquisition_ids' in s && Array.isArray(s.acquisition_ids) && s.acquisition_ids.length > 0);
export function relinkSpots(spots: Spot[], areaId: string, grains: Grain[]): Spot[] {
  return spots.map((s) => {
    if (s.area_id !== areaId) return s;
    const linked = grains.find(g => g.id === s.grain_id && (!g.artifact || g.split_from || g.merged_from) && contains(g.polygon_um, [s.x_um, s.y_um]));
    if (linked || reviewedLink(s) || registeredSpot(s)) return s;
    const g = uniqueGrain(grains, s);
    return g ? { ...s, grain_id: g.id, grain_number: g.number } : s;
  });
}

/** Link only unlinked spots inside new real grains, checking all available outlines for overlap. */
export function linkUnlinkedSpots(spots: Spot[], areaId: string, newGrains: Grain[], allGrains = newGrains): Spot[] {
  return spots.map((s) => {
    if (s.area_id !== areaId || s.grain_id != null || reviewedLink(s) || registeredSpot(s)) return s;
    const g = uniqueGrain(allGrains, s);
    return g && newGrains.some(n => n.id === g.id) ? { ...s, grain_id: g.id, grain_number: g.number } : s;
  });
}

export interface SnapTarget { x: number; y: number; what: string }

/** Snap targets: grain centroids, long-axis ends (kept inside by the spot radius), previous spot. */
export function snapTargets(grains: Grain[], previous: Spot | null, diameter: number): SnapTarget[] {
  const out: SnapTarget[] = [];
  for (const g of grains) {
    out.push({ x: g.centroid_um[0], y: g.centroid_um[1], what: `grain ${grainNumber(g)} centre` });
    const a = (g.orientation_deg * Math.PI) / 180;
    const r = Math.max(0, g.major_um / 2 - diameter / 2 - 2);
    if (r > diameter / 2) {
      out.push({ x: g.centroid_um[0] + r * Math.cos(a), y: g.centroid_um[1] + r * Math.sin(a), what: `grain ${grainNumber(g)} tip` });
      out.push({ x: g.centroid_um[0] - r * Math.cos(a), y: g.centroid_um[1] - r * Math.sin(a), what: `grain ${grainNumber(g)} tip` });
    }
  }
  if (previous) out.push({ x: previous.x_um, y: previous.y_um, what: `previous spot ${previous.name}` });
  return out;
}

export function snap(x: number, y: number, targets: SnapTarget[], radiusUm: number): SnapTarget | null {
  let best: SnapTarget | null = null;
  let bd = radiusUm;
  for (const t of targets) {
    const d = Math.hypot(t.x - x, t.y - y);
    if (d < bd) {
      bd = d;
      best = t;
    }
  }
  return best;
}

/** Stage position (nm) of a mosaic point (um), through the nearest tile (same as AreaRecord::stage_of). */
export function stageOf(area: AreaRecord | null, x: number, y: number): [number, number] | null {
  const pl = area?.placement;
  if (!area || !pl) return null;
  const k = area.pixel_size_nm / 1000;
  let best: [number, [number, number]] | null = null;
  pl.tiles.forEach((t, i) => {
    const st = area.tiles[i]?.stage_nm;
    if (!st) return;
    const cx = (t.pos[0] + t.w / 2) * k, cy = (t.pos[1] + t.h / 2) * k;
    const d = Math.hypot(x - cx, y - cy);
    const s: [number, number] = [st[0] + area.stage_sign[0] * (x - cx) * 1000, st[1] + area.stage_sign[1] * (y - cy) * 1000];
    if (!best || d < best[0]) best = [d, s];
  });
  return best ? (best as [number, [number, number]])[1] : null;
}

/** Distance (um) from a point to a spot's shape. */
export function spotDistance(s: Spot, x: number, y: number, markerRadiusUm = 0): number {
  if (spotDiameter(s) === null) return Math.max(0, Math.hypot(x - s.x_um, y - s.y_um) - markerRadiusUm);
  if (s.kind === 'line' && s.x2_um != null && s.y2_um != null) {
    const dx = s.x2_um - s.x_um, dy = s.y2_um - s.y_um;
    const t = Math.max(0, Math.min(1, ((x - s.x_um) * dx + (y - s.y_um) * dy) / (dx * dx + dy * dy || 1)));
    return Math.max(0, Math.hypot(x - (s.x_um + t * dx), y - (s.y_um + t * dy)) - spotDiameter(s)! / 2);
  }
  if (s.kind === 'raster' && s.x2_um != null && s.y2_um != null) {
    const [x0, x1] = [Math.min(s.x_um, s.x2_um), Math.max(s.x_um, s.x2_um)];
    const [y0, y1] = [Math.min(s.y_um, s.y2_um), Math.max(s.y_um, s.y2_um)];
    const dx = Math.max(x0 - x, 0, x - x1), dy = Math.max(y0 - y, 0, y - y1);
    return Math.hypot(dx, dy);
  }
  return Math.max(0, Math.hypot(x - s.x_um, y - s.y_um) - spotDiameter(s)! / 2);
}

export function newId(): string {
  // UUIDv7: 48-bit ms timestamp, version 7, variant 10, random rest (RFC 9562).
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  const ms = Date.now();
  for (let i = 0; i < 6; i++) b[i] = Math.floor(ms / 2 ** (8 * (5 - i))) & 0xff;
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
