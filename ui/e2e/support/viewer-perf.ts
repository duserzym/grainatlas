import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { generated, root } from './image-edit';
import type { Grain, Spot } from '../../src/lib/core/types';

export function generateViewerTiles() {
  for (const example of ['print_edit_bundle', 'viewer_perf_tiles']) execFileSync('cargo', ['run', '-p', 'grainatlas-core', '--example', example], { cwd: root, stdio: 'pipe' });
}

/** Full valid pyramid, without allocating a 400-million-pixel source raster.
 * Repeated invented checker tiles have real WebP bytes, correct edge sizes and
 * hashes. This stresses viewport/decode work, not network entropy/compression. */
export async function viewerFixture() {
  const project = JSON.parse(await readFile(path.join(generated, 'project.json'), 'utf8'));
  const atlas = JSON.parse(await readFile(path.join(generated, 'atlas.json'), 'utf8'));
  const width = 20480, height = 20480, tileSize = 256;
  const template: Grain = project.grainatlas_ui.grains.a[0];
  const grains: Grain[] = Array.from({ length: 1050 }, (_, i) => {
    const x = (i%35+.5)*width/35, y = (Math.floor(i/35)+.5)*height/30, rx = width/100, ry = height/85;
    const count = i === 0 ? 378 : [7,8,9,9,9,9,10,12,40,64][i%10];
    const polygon_um: [number, number][] = Array.from({ length: count }, (_, j) => {
      const a = j*2*Math.PI/count, ripple = 1-.08*Math.sin(3*a+i)**2;
      return [x+rx*Math.cos(a)*ripple, y+ry*Math.sin(a)*ripple];
    });
    return { ...template, id: `70000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`, number: i+1, label: `synthetic/${i+1}`,
      centroid_um: [x,y], bbox_um: [x-rx,y-ry,x+rx,y+ry], polygon_um, major_um: rx*2, minor_um: ry*2, orientation_deg: i%180 };
  });
  const spots: Spot[] = Array.from({ length: 350 }, (_, i) => {
    const g = grains[i*3];
    return { id: `80000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`, area_id: 'a', name: `registered-${i}`, sample: 'synthetic', grain_id: g.id,
      grain_number: g.number, n: i+1, x_um: g.centroid_um[0], y_um: g.centroid_um[1], x2_um: null, y2_um: null,
      diameter_um: 80, kind: 'spot', comment: 'keep', created: '', created_by: '' };
  });
  project.grainatlas_ui.grains.a = grains; project.grainatlas_ui.spots = spots;
  project.grainatlas_ui.labels = [];
  const files = new Map<string, Buffer>(), payloads = new Map<string, Buffer>();
  atlas.files = atlas.files.filter((f: { path: string }) => !f.path.startsWith('pyramid/'));
  const area = atlas.areas[0];
  area.w = width; area.h = height; area.levels = []; area.grains = grains.length; area.spots = spots.length;
  for (let z=0, w=width, h=height; ; z++, w=Math.ceil(w/2), h=Math.ceil(h/2)) {
    const cols = Math.ceil(w/tileSize), rows = Math.ceil(h/tileSize);
    area.levels.push({ z, w, h, cols, rows, scale: 2**z });
    for (let row=0; row<rows; row++) for (let col=0; col<cols; col++) {
      const tw = Math.min(tileSize, w-col*tileSize), th = Math.min(tileSize, h-row*tileSize), key = `${tw}x${th}`;
      if (!payloads.has(key)) payloads.set(key, await readFile(path.join(root, 'target/viewer-perf-tiles', `${key}.webp`)));
      const bytes = payloads.get(key)!, relative = `${area.path}/${z}/${col}_${row}.webp`;
      files.set(relative, bytes);
      atlas.files.push({ path: relative, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
    if (cols === 1 && rows === 1) break;
  }
  project.areas[0].mosaic = { ...project.areas[0].mosaic, w: width, h: height, tile_size: tileSize,
    levels: area.levels.map((l: { z: number }) => ({ ...l, level: l.z })) };
  return { project, grains, spots, bundle: { atlas, files }, width, height };
}
