import type { Grain, Spot } from './core/types';
import type { Elements } from './sync';
/** Invented mount for offline and browser interaction measurements. */
export function screenPerformanceMount() {
  const areas = Array.from({ length: 6 }, (_, i) => ({ id: `area-${i}`, sample: 'invented', tiles: [], mosaic: { w: 13500, h: 2000 } }));
  const grains: Record<string, Grain[]> = Object.fromEntries(areas.map(a => [a.id, []]));
  for (let i = 0; i < 2200; i++) {
    const area = areas[i % 6], x = 25 + (Math.floor(i / 6) % 100) * 130, y = 25 + Math.floor(i / 600) * 400;
    grains[area.id].push({ id: `grain-${i}`, number: i + 1, centroid_um: [x, y], bbox_um: [x-20, y-20, x+20, y+20],
      polygon_um: Array.from({ length: 32 }, (_, j) => [x+20*Math.cos(j*Math.PI/16), y+20*Math.sin(j*Math.PI/16)]),
      area_um2: 1200, eq_diameter_um: 40, major_um: 40, minor_um: 40, orientation_deg: 0, mean_intensity: 100, manual: false, scale_bar_um: 10 });
  }
  const flat = Object.entries(grains).flatMap(([area_id, list]) => list.map(g => ({ ...g, area_id, sample: 'invented' })));
  const spots: Spot[] = flat.slice(0,340).map((g,i) => ({ id: `spot-${i}`, name: `invented-${i}`, area_id: g.area_id, sample: 'invented',
    grain_id: g.id, grain_number: g.number, n: i+1, x_um: g.centroid_um[0], y_um: g.centroid_um[1], x2_um: null, y2_um: null,
    diameter_um: 10, kind: 'spot', comment: '', created: '', created_by: '' }));
  const elements: Elements = { grains: flat, spots, labels: [] };
  return { areas, grains, elements };
}
