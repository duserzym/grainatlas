import test from 'node:test';
import assert from 'node:assert/strict';
import { sharpestTip, suggestReferenceTips } from './reference-tips.ts';

const ring = (cx, cy, rx, ry, n = 120, rot = 0) => Array.from({ length: n }, (_, k) => {
  const a = (k / n) * 2 * Math.PI, x = rx * Math.cos(a), y = ry * Math.sin(a);
  return [cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)];
});
// A zircon-like outline: a prism with pyramidal ends, tips at (cx ± (len/2 + 20), cy).
const prism = (cx, cy, len = 120, w = 40) => {
  const h = len / 2, t = h + 20, pts = [];
  const step = (a, b, n) => { for (let i = 0; i < n; i++) pts.push([a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]); };
  const P = [[cx - h, cy - w / 2], [cx + h, cy - w / 2], [cx + t, cy], [cx + h, cy + w / 2], [cx - h, cy + w / 2], [cx - t, cy]];
  for (let i = 0; i < P.length; i++) step(P[i], P[(i + 1) % P.length], 20);
  return pts;
};
const grain = (id, poly, extra = {}) => {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  return { id, number: Number(id.slice(1)), polygon_um: poly, bbox_um: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], centroid_um: [0, 0], eq_diameter_um: Math.sqrt((Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))), ...extra };
};

test('the tip of a pyramidal end is found; a round grain has none sharp', () => {
  const t = sharpestTip(prism(0, 0), 10);
  assert.ok(Math.abs(Math.abs(t.x) - 80) < 1e-9 && Math.abs(t.y) < 1e-9, `${t.x}, ${t.y}`);
  assert.ok(t.angle_deg > 80 && t.angle_deg < 95, String(t.angle_deg));
  assert.ok(sharpestTip(ring(0, 0, 50, 50), 10).angle_deg > 150);
  // Clockwise outlines work too.
  assert.ok(Math.abs(Math.abs(sharpestTip([...prism(0, 0)].reverse(), 10).x) - 80) < 1e-9);
});

const id = (a, x, y) => [x, y];

test('one sharp, clear tip per corner, top left and bottom right first', () => {
  const gs = [];
  let n = 1;
  // A 5 x 5 field of prisms 600 µm apart, plus round grains that must never be chosen.
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) gs.push({ area_id: 'A', grain: grain(`g${n++}`, prism(i * 600, j * 600)) });
  gs.push({ area_id: 'A', grain: grain('g99', ring(-200, -200, 60, 60)) });
  const picks = suggestReferenceTips(gs, id);
  assert.deepEqual(picks.map((p) => p.corner), ['top left', 'bottom right', 'top right', 'bottom left']);
  assert.deepEqual(picks.map((p) => p.grain.id), ['g1', 'g25', 'g21', 'g5']);
  for (const p of picks) assert.ok(p.angle_deg < 100 && p.clear_um >= 60);
});

test('crowded, small, flagged and unreviewed grains are passed over', () => {
  const gs = [
    { area_id: 'A', grain: grain('g1', prism(0, 0)) },
    { area_id: 'A', grain: grain('g2', prism(0, 70)) }, // 30 µm from g1: neither is clear
    { area_id: 'A', grain: grain('g3', prism(1000, 0, 20, 10)) }, // too small to see
    { area_id: 'A', grain: grain('g4', prism(0, 1000), { artifact: { reason: 'edge' } }) },
    { area_id: 'A', grain: grain('g5', prism(1000, 1000), { added: true }) },
    { area_id: 'A', grain: grain('g6', prism(600, 600)) },
  ];
  assert.deepEqual(suggestReferenceTips(gs, id).map((p) => p.grain.id), ['g6']);
});

test('areas are placed on one mount frame and areas without one are skipped', () => {
  const gs = [
    { area_id: 'A', grain: grain('g1', prism(100, 100)) },
    { area_id: 'B', grain: grain('g2', prism(100, 100)) },
    { area_id: 'C', grain: grain('g3', prism(100, 100)) },
  ];
  const toMount = (a, x, y) => (a === 'A' ? [x, y] : a === 'B' ? [x + 5000, y + 5000] : null);
  const picks = suggestReferenceTips(gs, toMount);
  assert.deepEqual(picks.map((p) => [p.corner, p.area_id]), [['top left', 'A'], ['bottom right', 'B']]);
});
