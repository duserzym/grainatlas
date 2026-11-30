import type { Grain, Spot } from '../../src/lib/core/types';

/** Invented geometry only. No files or lab records are read by this generator. */
export function denseSpots(template: Grain, bounds: [number, number, number, number], count = 1200) {
  const [left, top, right, bottom] = bounds, w = right - left, h = bottom - top;
  const cols = 40, rows = Math.ceil(count / cols);
  const grains: Grain[] = Array.from({ length: count }, (_, i) => {
    const x = left + (i % cols + .5) * w / cols, y = top + (Math.floor(i / cols) + .5) * h / rows;
    const rx = w / cols * .4, ry = h / rows * .4;
    return { ...template, id: `70000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      number: i + 1, label: `synthetic/${i + 1}`, centroid_um: [x, y], bbox_um: [x-rx, y-ry, x+rx, y+ry],
      polygon_um: Array.from({ length: 64 }, (_, j) => [x + rx * Math.cos(j * Math.PI / 32), y + ry * Math.sin(j * Math.PI / 32)]),
      major_um: rx * 2, minor_um: ry * 2, orientation_deg: i % 180 };
  });
  // One spot per grain in the central rows, no overlapping spot targets.
  const spots: Spot[] = Array.from({ length: 500 }, (_, i) => {
    const g = grains[320 + i];
    return { id: `80000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, area_id: 'a',
      name: `registered-${i}`, sample: 'synthetic', grain_id: g.id, grain_number: g.number, n: i + 1,
      x_um: g.centroid_um[0], y_um: g.centroid_um[1], x2_um: null, y2_um: null, diameter_um: Math.min(w / cols, h / rows) * .25,
      kind: 'spot', acquisition_id: `synthetic-acquisition-${i}`, comment: 'keep', created: '', created_by: '' };
  });
  return { grains, spots };
}
