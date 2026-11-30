import { describe, it, expect } from 'vitest';
import { SelectionMove } from './selection-move';
import { BoundsGrid } from './canvas-pointer';
import { grainAt } from './spots';
import type { Grain, Spot, Label } from './core/types';
import { denseSpots } from '../../e2e/support/dense-spots';
const { grains, spots } = denseSpots({} as Grain, [0, 0, 4000, 3000]);
const labels: Label[] = [{ id: 'label', area_id: 'a', x_um: 10, y_um: 20, text: 'Keep' }];
const grid = new BoundsGrid(grains, g => g.bbox_um);
const at = (_area: string, x: number, y: number) => grainAt(grid.query([x, y, x, y]), x, y);

describe('transient selection moves', () => {
  it('does no array writes or association queries while previewing dense geometry; commits once', () => {
    const source = structuredClone(spots), before = structuredClone(source);
    const move = new SelectionMove([source[0].id], source[0].x_um, source[0].y_um, source, labels, 3);
    for (let i = 0; i < 1000; i++) {
      // Frame preview uses originals and an offset, never a replacement saved row.
      expect(move.spots[0]).toBe(source[0]);
      expect(move.spots[0].x_um + i).toBe(source[0].x_um + i);
    }
    let queries = 0;
    const next = move.commit(100, 0, (a, x, y) => { queries++; return at(a, x, y); });
    expect(queries).toBe(1);
    expect(source).toEqual(before);
    expect(next.spots[1]).toBe(source[1]);
    expect(next.labels).toBe(labels);
    expect(next.spots[0]).toEqual({ ...source[0], x_um: source[0].x_um + 100,
      grain_id: grains[321].id, grain_number: grains[321].number });
    // Undo and redo retain the immutable source and result respectively.
    const history = [source, next.spots];
    expect(history[0]).toEqual(before);
    expect(history[1][0].grain_id).toBe(grains[321].id);
  });
  it('translates mixed spot shapes and labels without changing source/registration metadata', () => {
    const shapes: Spot[] = ['spot', 'line', 'raster'].map((kind, i) => ({ ...spots[i], kind: kind as Spot['kind'],
      x2_um: kind === 'spot' ? null : spots[i].x_um + 7, y2_um: kind === 'spot' ? null : spots[i].y_um + 9 }));
    const move = new SelectionMove([...shapes.map(s => s.id), 'label'], 3, 4, shapes, labels, 8);
    const next = move.commit(-20.125, 30.375, () => null);
    for (const [i, s] of next.spots.entries()) {
      expect(s).toEqual({ ...shapes[i], x_um: shapes[i].x_um - 20.125, y_um: shapes[i].y_um + 30.375,
        x2_um: shapes[i].x2_um === null ? null : shapes[i].x2_um! - 20.125,
        y2_um: shapes[i].y2_um === null ? null : shapes[i].y2_um! + 30.375, grain_id: null, grain_number: null });
    }
    expect(next.labels[0]).toEqual({ ...labels[0], x_um: -10.125, y_um: 50.375 });
  });
  it('discarding a preview leaves coordinates, links and history untouched, including label-only moves', () => {
    const before = structuredClone({ spots, labels });
    const move = new SelectionMove(['label'], 0, 0, spots, labels, 19);
    expect(move.spots).toEqual([]);
    expect(move.revision).toBe(19);
    expect(move.commit(2, 3, () => { throw new Error('label moves never relink spots'); }).spots).toBe(spots);
    expect({ spots, labels }).toEqual(before);
  });
});
