import test from 'node:test';
import assert from 'node:assert/strict';
import { deepestPoint, orderAlongRows, pickComment, pickRandomSpots, rng, signedDistance } from './random-spots.ts';

const square = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
const grain = (number, poly, extra = {}) => {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
  return {
    id: `g${number}`, number, polygon_um: poly, bbox_um: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    centroid_um: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2],
    area_um2: w * h, eq_diameter_um: Math.sqrt(w * h), major_um: Math.max(w, h), minor_um: Math.min(w, h),
    orientation_deg: 0, mean_intensity: 0.5, manual: false, scale_bar_um: 50, ...extra,
  };
};
const opts = (extra = {}) => ({ count: 3, seed: 42, diameter_um: 25, margin_um: 4, placement: 'deepest', skipSpotted: true, skipUnreviewed: true, ...extra });
// A 10 x 10 grid of 80 µm grains, 200 µm apart.
const field = Array.from({ length: 100 }, (_, i) => grain(i + 1, square((i % 10) * 200, Math.floor(i / 10) * 200, 80)));

test('the generator repeats for a seed and differs between seeds', () => {
  const a = rng(7), b = rng(7), c = rng(8);
  const sa = [a(), a(), a()], sb = [b(), b(), b()], sc = [c(), c(), c()];
  assert.deepEqual(sa, sb);
  assert.notDeepEqual(sa, sc);
  for (const v of sa) assert.ok(v >= 0 && v < 1);
});

test('signed distance is positive inside and negative outside', () => {
  const sq = square(0, 0, 10);
  assert.equal(signedDistance(sq, 5, 5), 5);
  assert.equal(signedDistance(sq, 2, 5), 2);
  assert.equal(signedDistance(sq, -3, 5), -3);
});

test('the deepest point of an L-shaped grain is inside its thick arm, not at the centroid', () => {
  // The bounding-box centre (50, 50) of this L lies outside the grain.
  const L = [[0, 0], [100, 0], [100, 30], [30, 30], [30, 100], [0, 100]];
  assert.ok(signedDistance(L, 50, 50) < 0);
  const p = deepestPoint(L, 0.1);
  // The largest circle sits in the corner, touching both outer walls and the inner vertex:
  // r = 30·√2 / (1 + √2) ≈ 17.57 µm.
  assert.ok(Math.abs(p.depth - (30 * Math.SQRT2) / (1 + Math.SQRT2)) < 0.2, `depth ${p.depth}`);
  assert.ok(Math.abs(signedDistance(L, p.x, p.y) - p.depth) < 1e-9);
});

test('the same seed picks the same grains, another seed others', () => {
  const a = pickRandomSpots(field, [], opts({ count: 10 }));
  const b = pickRandomSpots(field, [], opts({ count: 10 }));
  const c = pickRandomSpots(field, [], opts({ count: 10, seed: 43 }));
  assert.deepEqual(a.picks.map((p) => p.grain.id), b.picks.map((p) => p.grain.id));
  assert.notDeepEqual(new Set(a.picks.map((p) => p.grain.id)), new Set(c.picks.map((p) => p.grain.id)));
  assert.equal(new Set(a.picks.map((p) => p.grain.id)).size, 10, 'one spot per grain');
});

test('the input order of the grains does not change the pick', () => {
  const a = pickRandomSpots(field, [], opts({ count: 5 }));
  const b = pickRandomSpots([...field].reverse(), [], opts({ count: 5 }));
  assert.deepEqual(a.picks.map((p) => p.grain.id), b.picks.map((p) => p.grain.id));
});

test('every grain is about equally likely', () => {
  const hits = new Map();
  for (let seed = 1; seed <= 600; seed++) for (const p of pickRandomSpots(field, [], opts({ count: 10, seed })).picks) hits.set(p.grain.id, (hits.get(p.grain.id) ?? 0) + 1);
  // Expected 60 each (sd about 7); a fair sampler stays within 30..90.
  for (const g of field) { const h = hits.get(g.id) ?? 0; assert.ok(h > 30 && h < 90, `${g.id}: ${h}`); }
});

test('artifacts, held duplicates, unreviewed, spotted and too-small grains are left out and counted', () => {
  const gs = [
    grain(1, square(0, 0, 80)),
    grain(2, square(200, 0, 80), { artifact: { reason: 'edge' } }),
    grain(3, square(400, 0, 80), { added: true }),
    grain(4, square(600, 0, 80)),
    grain(5, square(800, 0, 30)),
    grain(6, square(1000, 0, 80)),
  ];
  const spots = [{ id: 's', grain_id: 'g4' }];
  const r = pickRandomSpots(gs, spots, opts({ count: 10 }), new Set(['g6']));
  assert.deepEqual(r.picks.map((p) => p.grain.id), ['g1']);
  assert.equal(r.eligible, 1);
  assert.deepEqual(r.excluded, { artifact: 1, duplicate: 1, spotted: 1, unreviewed: 1, small: 1 });
  const loose = pickRandomSpots(gs, spots, opts({ count: 10, skipSpotted: false, skipUnreviewed: false }));
  assert.deepEqual(loose.picks.map((p) => p.grain.id).sort(), ['g1', 'g3', 'g4', 'g6']);
});

test('every spot fits inside its grain with the margin, for both placements', () => {
  for (const placement of ['deepest', 'random']) {
    const r = pickRandomSpots(field, [], opts({ count: 30, placement, diameter_um: 40, margin_um: 5 }));
    assert.equal(r.picks.length, 30);
    for (const p of r.picks) assert.ok(signedDistance(p.grain.polygon_um, p.x, p.y) >= 25 - 0.5, `${placement} ${p.grain.id}`);
  }
  const deepest = pickRandomSpots(field, [], opts({ count: 1 })).picks[0];
  assert.ok(Math.abs(deepest.x - deepest.grain.centroid_um[0]) < 1 && Math.abs(deepest.y - deepest.grain.centroid_um[1]) < 1);
});

test('asking for more spots than grains places one on each that qualifies', () => {
  const r = pickRandomSpots(field.slice(0, 4), [], opts({ count: 50 }));
  assert.equal(r.picks.length, 4);
  assert.equal(pickRandomSpots(field, [], opts({ count: 0 })).picks.length, 0);
});

test('picks are named along the rows: top row first, each row left to right', () => {
  const r = pickRandomSpots(field, [], opts({ count: 20 }));
  const ordered = orderAlongRows(r.picks);
  assert.deepEqual(r.picks, ordered);
  for (let i = 1; i < r.picks.length; i++) {
    const a = r.picks[i - 1], b = r.picks[i];
    assert.ok(b.y > a.y + 1 || (Math.abs(b.y - a.y) < 1 && b.x > a.x));
  }
});

test('the comment records seed, count and placement', () => {
  assert.equal(pickComment(opts({ count: 20 }), 87), 'random pick: seed 42, 20 of 87 grains, deepest point, margin 4 µm');
});

test('redrawing one spot moves it to a grain without spots and never back to its own', async () => {
  const { redrawSpot, placementOf } = await import('./random-spots.ts');
  const gs = field.slice(0, 5);
  const spots = [{ id: 'a', grain_id: 'g1' }, { id: 'b', grain_id: 'g2' }, { id: 'c', grain_id: 'g3' }];
  for (let seed = 1; seed < 50; seed++) {
    const p = redrawSpot(gs, spots, spots[0], { ...opts(), seed });
    assert.ok(p && ['g4', 'g5'].includes(p.grain.id), p?.grain.id);
  }
  const all = [...spots, { id: 'd', grain_id: 'g4' }, { id: 'e', grain_id: 'g5' }];
  assert.equal(redrawSpot(gs, all, all[0], opts()), null);
  assert.equal(placementOf('random pick: seed 4, 3 of 9 grains, random point, margin 4 µm'), 'random');
  assert.equal(placementOf(''), 'deepest');
});

test('a spot measured in the database counts as registered, so a redraw leaves it in place', async () => {
  const { registeredSpot } = await import('./spots.ts');
  assert.equal(registeredSpot({ acquisition_id: 'a1' }), true);
  assert.equal(registeredSpot({ acquisition_ids: ['a1'] }), true);
  assert.equal(registeredSpot({ acquisition_ids: [] }), false);
  assert.equal(registeredSpot({}), false);
});
