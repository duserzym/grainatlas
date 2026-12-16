// Suggested reference points for laser registration: sharp, isolated grain tips near the
// four corners of the mount. A tip is far easier to hit on the laser camera than a grain's
// centre, a lone grain cannot be mistaken for its neighbour, and four points spread to the
// corners give the widest baseline with two spare readings to check the fit (and settle the
// mirror setting). They are ordered top left, bottom right, top right, bottom left, so the
// first two already fit the mount and predict where the other two are.
import type { Grain } from './core/types';
import { signedDistance } from './random-spots.ts';

type Pt = [number, number];

export interface Tip { x: number; y: number; angle_deg: number }

export interface TipGrain { area_id: string; grain: Grain }

export interface ReferenceTip {
  area_id: string;
  grain: Grain;
  /** The tip in the area's mosaic µm. */
  x: number;
  y: number;
  angle_deg: number;
  /** Distance from the tip to the nearest other grain, µm. */
  clear_um: number;
  corner: 'top left' | 'bottom right' | 'top right' | 'bottom left';
}

export const MAX_TIP_ANGLE = 100;
export const MIN_GRAIN_UM = 40;
export const MIN_CLEAR_UM = 60;

/**
 * The sharpest convex corner of an outline: at each vertex, the angle between the outline
 * a short arc length before and after it (so pixel steps do not count as corners).
 */
export function sharpestTip(poly: readonly Pt[], arc: number): Tip | null {
  const n = poly.length;
  if (n < 5) return null;
  const cum = [0];
  for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + Math.hypot(poly[i % n][0] - poly[i - 1][0], poly[i % n][1] - poly[i - 1][1]));
  const total = cum[n];
  if (total <= 4 * arc) return null;
  let area = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) area += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  const orient = Math.sign(area);
  /** The outline point at arc length s (wrapping). */
  const at = (s: number): Pt => {
    s = ((s % total) + total) % total;
    let lo = 0, hi = n;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
    const a = poly[lo], b = poly[(lo + 1) % n], seg = cum[lo + 1] - cum[lo] || 1, t = (s - cum[lo]) / seg;
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  };
  let best: Tip | null = null;
  for (let i = 0; i < n; i++) {
    const p = poly[i], a = at(cum[i] - arc), b = at(cum[i] + arc);
    const ux = a[0] - p[0], uy = a[1] - p[1], vx = b[0] - p[0], vy = b[1] - p[1];
    // Convex where the outline turns the same way as the polygon's orientation.
    const turn = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
    if (Math.sign(turn) !== orient) continue;
    const angle = (Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1)))) * 180) / Math.PI;
    if (!best || angle < best.angle_deg) best = { x: p[0], y: p[1], angle_deg: angle };
  }
  return best;
}

/** Distance from a point to the nearest other grain's outline in the same area. */
function clearance(x: number, y: number, self: Grain, others: readonly Grain[], reach: number): number {
  let d = reach;
  for (const g of others) {
    if (g.id === self.id) continue;
    const [x0, y0, x1, y1] = g.bbox_um;
    if (x < x0 - d || x > x1 + d || y < y0 - d || y > y1 + d) continue;
    d = Math.min(d, Math.max(0, -signedDistance(g.polygon_um as Pt[], x, y)));
  }
  return d;
}

/**
 * Up to four tips, one per mount corner. `toMount` maps an area's mosaic µm to one frame for
 * the whole mount, oriented as the canvas shows it (null when the area cannot be placed).
 */
export function suggestReferenceTips(grains: readonly TipGrain[], toMount: (area_id: string, x: number, y: number) => Pt | null, count = 4): ReferenceTip[] {
  const byArea = new Map<string, Grain[]>();
  for (const { area_id, grain } of grains) byArea.set(area_id, [...(byArea.get(area_id) ?? []), grain]);
  interface Cand { t: Omit<ReferenceTip, 'corner'>; m: Pt; quality: number }
  const cands: Cand[] = [];
  for (const { area_id, grain: g } of grains) {
    if (g.artifact || g.added || g.eq_diameter_um < MIN_GRAIN_UM) continue;
    const tip = sharpestTip(g.polygon_um as Pt[], Math.max(6, 0.15 * g.eq_diameter_um));
    if (!tip || tip.angle_deg > MAX_TIP_ANGLE) continue;
    const clear = clearance(tip.x, tip.y, g, byArea.get(area_id) ?? [], 4 * MIN_CLEAR_UM);
    if (clear < MIN_CLEAR_UM) continue;
    const m = toMount(area_id, tip.x, tip.y);
    if (!m) continue;
    // Sharper and clearer is better; both saturate so the corner decides between good tips.
    const quality = Math.min(1, (MAX_TIP_ANGLE - tip.angle_deg) / 50) + Math.min(1, (clear - MIN_CLEAR_UM) / (3 * MIN_CLEAR_UM));
    cands.push({ t: { area_id, grain: g, x: tip.x, y: tip.y, angle_deg: tip.angle_deg, clear_um: clear }, m, quality });
  }
  if (!cands.length) return [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { m } of cands) { x0 = Math.min(x0, m[0]); y0 = Math.min(y0, m[1]); x1 = Math.max(x1, m[0]); y1 = Math.max(y1, m[1]); }
  const span = Math.max(x1 - x0, y1 - y0, 1);
  const corners: [ReferenceTip['corner'], Pt][] = [['top left', [x0, y0]], ['bottom right', [x1, y1]], ['top right', [x1, y0]], ['bottom left', [x0, y1]]];
  const out: ReferenceTip[] = [];
  for (const [corner, c] of corners.slice(0, count)) {
    let best: Cand | null = null, bestScore = -Infinity;
    for (const k of cands) {
      if (out.some((o) => o.grain.id === k.t.grain.id)) continue;
      // Keep picks apart: a check point next to another adds nothing.
      if (out.some((o) => { const p = toMount(o.area_id, o.x, o.y)!; return Math.hypot(p[0] - k.m[0], p[1] - k.m[1]) < 0.3 * span; })) continue;
      const score = -Math.hypot(k.m[0] - c[0], k.m[1] - c[1]) / span * 4 + k.quality;
      if (score > bestScore) { bestScore = score; best = k; }
    }
    if (best) out.push({ ...best.t, corner });
  }
  return out;
}
