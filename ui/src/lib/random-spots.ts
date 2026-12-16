// Random spot picker: chooses N grains of an area at random (seeded, so a pick can be
// repeated and reported) and places one spot on each at the point deepest inside the
// outline, or at a random point where the spot still fits. Pure functions; the Canvas
// turns the picks into spots with its naming rules and one undo step.
import type { Grain, Spot } from './core/types';

export type RandomPlacement = 'deepest' | 'random';

export interface RandomOptions {
  /** Spots to place (one per grain). */
  count: number;
  seed: number;
  diameter_um: number;
  /** Clearance between the spot's edge and the grain outline. */
  margin_um: number;
  placement: RandomPlacement;
  /** Leave out grains that already carry a spot. */
  skipSpotted: boolean;
  /** Leave out grains added by Find missed grains and not yet accepted. */
  skipUnreviewed: boolean;
}

export interface RandomPick { grain: Grain; x: number; y: number }

export interface RandomResult {
  picks: RandomPick[];
  /** Grains that qualified, before drawing. */
  eligible: number;
  excluded: { artifact: number; duplicate: number; spotted: number; unreviewed: number; small: number };
}

type Pt = [number, number];

/** mulberry32: small, fast, well-distributed 32-bit PRNG; same seed, same sequence. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fresh seed for the dialog (1 to 999999, short enough to note down). */
export function newSeed(): number {
  const b = new Uint32Array(1);
  crypto.getRandomValues(b);
  return (b[0] % 999999) + 1;
}

function segmentDistance(px: number, py: number, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l = dx * dx + dy * dy;
  let t = l ? ((px - a[0]) * dx + (py - a[1]) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

/** Distance from a point to the outline: positive inside, negative outside. */
export function signedDistance(poly: readonly Pt[], px: number, py: number): number {
  let inside = false;
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a[1] > py !== b[1] > py && px < ((b[0] - a[0]) * (py - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    d = Math.min(d, segmentDistance(px, py, a, b));
  }
  return inside ? d : -d;
}

/**
 * The point of a polygon farthest from its outline (pole of inaccessibility) and that
 * distance, by subdividing square cells and keeping only those that could still beat the
 * best so far. `precision` is in the polygon's units. The search stops early once a point
 * at least `enough` deep is found (a fit test needs no more).
 */
export function deepestPoint(poly: readonly Pt[], precision = 0.5, enough = Infinity): { x: number; y: number; depth: number } {
  if (poly.length < 3) return { x: poly[0]?.[0] ?? 0, y: poly[0]?.[1] ?? 0, depth: 0 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of poly) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  const size = Math.min(maxX - minX, maxY - minY);
  if (size <= 0) return { x: minX, y: minY, depth: 0 };
  interface Cell { x: number; y: number; h: number; d: number; max: number }
  const cell = (x: number, y: number, h: number): Cell => {
    const d = signedDistance(poly, x, y);
    return { x, y, h, d, max: d + h * Math.SQRT2 };
  };
  // Start from the area centroid (good for convex grains) or the bbox centre.
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const f = poly[i][0] * poly[j][1] - poly[j][0] * poly[i][1];
    cx += (poly[i][0] + poly[j][0]) * f; cy += (poly[i][1] + poly[j][1]) * f; a += f * 3;
  }
  let best = a ? cell(cx / a, cy / a, 0) : cell(minX + (maxX - minX) / 2, minY + (maxY - minY) / 2, 0);
  const centre = cell(minX + (maxX - minX) / 2, minY + (maxY - minY) / 2, 0);
  if (centre.d > best.d) best = centre;
  // Max-heap on each cell's upper bound.
  const heap: Cell[] = [];
  const push = (c: Cell) => {
    heap.push(c);
    for (let i = heap.length - 1; i > 0;) {
      const up = (i - 1) >> 1;
      if (heap[up].max >= heap[i].max) break;
      [heap[up], heap[i]] = [heap[i], heap[up]];
      i = up;
    }
  };
  const pop = (): Cell => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l].max > heap[m].max) m = l;
        if (r < heap.length && heap[r].max > heap[m].max) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  const h = size / 2;
  for (let x = minX; x < maxX; x += size) for (let y = minY; y < maxY; y += size) push(cell(x + h, y + h, h));
  while (heap.length && best.d < enough) {
    const c = pop();
    if (c.d > best.d) best = c;
    if (c.max - best.d <= precision) break;
    const k = c.h / 2;
    push(cell(c.x - k, c.y - k, k)); push(cell(c.x + k, c.y - k, k)); push(cell(c.x - k, c.y + k, k)); push(cell(c.x + k, c.y + k, k));
  }
  return { x: best.x, y: best.y, depth: Math.max(0, best.d) };
}

/** A random point where a circle of `clearance` fits inside; null after `tries` misses. */
function randomPointInside(poly: readonly Pt[], g: Grain, clearance: number, next: () => number, tries = 200): Pt | null {
  const [x0, y0, x1, y1] = g.bbox_um;
  for (let i = 0; i < tries; i++) {
    const x = x0 + next() * (x1 - x0), y = y0 + next() * (y1 - y0);
    if (signedDistance(poly, x, y) >= clearance) return [x, y];
  }
  return null;
}

function median(ns: number[]): number {
  const s = [...ns].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Rows top to bottom, each left to right (as Renumber's "along the rows"), so names follow a short stage path. */
export function orderAlongRows(picks: RandomPick[]): RandomPick[] {
  if (!picks.length) return [];
  const tol = 0.6 * median(picks.map((p) => p.grain.eq_diameter_um));
  const rows: RandomPick[][] = [];
  let mean = 0;
  for (const p of [...picks].sort((a, b) => a.y - b.y)) {
    if (!rows.length || p.y - mean > tol) { rows.push([p]); mean = p.y; }
    else {
      const row = rows[rows.length - 1];
      row.push(p);
      mean += (p.y - mean) / row.length;
    }
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x));
}

/**
 * Draws up to `count` qualifying grains uniformly at random without replacement and
 * places one spot on each. `duplicates` are grains another area holds (they are picked
 * there, never twice). The result is in stage-path order, not draw order.
 */
export function pickRandomSpots(grains: readonly Grain[], spots: readonly Spot[], options: RandomOptions, duplicates: ReadonlySet<string> = new Set()): RandomResult {
  const excluded = { artifact: 0, duplicate: 0, spotted: 0, unreviewed: 0, small: 0 };
  const spotted = new Set(spots.map((s) => s.grain_id).filter((id): id is string => !!id));
  const clearance = options.diameter_um / 2 + Math.max(0, options.margin_um);
  const candidates: Grain[] = [];
  const precision = Math.min(0.5, clearance / 10);
  for (const g of grains) {
    if (g.artifact) { excluded.artifact++; continue; }
    if (duplicates.has(g.id)) { excluded.duplicate++; continue; }
    if (options.skipUnreviewed && g.added) { excluded.unreviewed++; continue; }
    if (options.skipSpotted && spotted.has(g.id)) { excluded.spotted++; continue; }
    // A cheap bound first: a circle wider than the grain's short axis cannot fit.
    if (g.minor_um > 0 && g.minor_um < 2 * clearance) { excluded.small++; continue; }
    // Fit test only: stops at the first point deep enough.
    if (deepestPoint(g.polygon_um as Pt[], precision, clearance).depth < clearance) { excluded.small++; continue; }
    candidates.push(g);
  }
  // Stable input order (grain number) so the same seed gives the same grains.
  candidates.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
  const next = rng(options.seed);
  const n = Math.max(0, Math.min(Math.floor(options.count), candidates.length));
  // Partial Fisher-Yates: the first n entries are a uniform sample.
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(next() * (candidates.length - i));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  const picks = candidates.slice(0, n).map((grain) => {
    const p = options.placement === 'random' ? randomPointInside(grain.polygon_um as Pt[], grain, clearance, next) : null;
    if (p) return { grain, x: p[0], y: p[1] };
    const d = deepestPoint(grain.polygon_um as Pt[], precision);
    return { grain, x: d.x, y: d.y };
  });
  return { picks: orderAlongRows(picks), eligible: candidates.length, excluded };
}

/** One line for each spot's comment, so the pick is documented wherever the spot goes. */
export function pickComment(options: RandomOptions, eligible: number): string {
  return `random pick: seed ${options.seed}, ${options.count} of ${eligible} grains, ${options.placement === 'deepest' ? 'deepest point' : 'random point'}, margin ${options.margin_um} µm`;
}

/**
 * Moves one spot to another grain drawn at random: a grain without spots (the spot's own
 * grain has one, so it is never drawn again) that fits the spot. Null when none is left.
 */
export function redrawSpot(grains: readonly Grain[], areaSpots: readonly Spot[], spot: Spot, options: Omit<RandomOptions, 'count' | 'skipSpotted'>, duplicates: ReadonlySet<string> = new Set()): RandomPick | null {
  return pickRandomSpots(grains, areaSpots, { ...options, count: 1, skipSpotted: true }, duplicates).picks[0] ?? null;
}

/** The placement a random spot was made with, read back from its comment. */
export function placementOf(comment: string): RandomPlacement {
  return /random point/.test(comment) ? 'random' : 'deepest';
}
