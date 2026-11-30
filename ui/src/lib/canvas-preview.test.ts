import { describe, expect, it } from 'vitest';
import { previewWindow } from './canvas/preview-window';
import { panBy, rotateAt, toMosaic, toScreen, zoomAt, type View } from './canvas/view';
import { applyAffine } from './image-edits';

describe('viewport-bounded hover surface', () => {
  it('keeps exact world geometry under pan, zoom, rotation, flips and calibration', () => {
    for (const um of [.1, 1, 3]) for (const rot of [0, .7, Math.PI]) for (const flip of [-1, 1]) {
      const v: View = { cx: 100, cy: 120, zoom: .4, rot, w: 1440, h: 900, image: [flip, .2, .1, 1, 100, -20] };
      const bounds = [10, 20, 200, 250];
      const window = previewWindow(v, bounds, um);
      for (const p of [[10, 20], [200, 250], [80, 120]] as [number, number][]) {
        const local = applyAffine(window.axes, p), expected = toScreen(v, p[0] / um, p[1] / um);
        expect(local[0] + window.left).toBeCloseTo(expected[0], 8);
        expect(local[1] + window.top).toBeCloseTo(expected[1], 8);
      }
      expect(window.width).toBeLessThanOrEqual(v.w); expect(window.height).toBeLessThanOrEqual(v.h);
    }
  });
  it('allocates only local stroke bounds, clips huge geometry and drops offscreen geometry', () => {
    const v: View = { cx: 720, cy: 450, zoom: 1, rot: 0, w: 1440, h: 900 };
    expect(previewWindow(v, [100, 200, 110, 220], 1)).toMatchObject({ left: 92, top: 192, width: 26, height: 36 });
    expect(previewWindow(v, [-1e9, -1e9, 1e9, 1e9], 1)).toMatchObject({ left: 0, top: 0, width: 1440, height: 900 });
    expect(previewWindow(v, [2000, 2000, 3000, 3000], 1)).toMatchObject({ width: 0, height: 0 });
  });
  it('does not quantize the pointer or world geometry when the preview bounds move', () => {
    const initial: View = { cx: 12000, cy: 9000, zoom: .04, rot: .1, w: 1280, h: 800 };
    const p: [number, number] = [6332.61572265625, 1706.6666259765625];
    for (const v of [initial, panBy(initial, 30, -22), rotateAt(zoomAt(initial, 600, 300, 1.2), 600, 300, .2)]) {
      const screen = toScreen(v, ...p), world = toMosaic(v, ...screen);
      expect(world[0]).toBeCloseTo(p[0], 8); expect(world[1]).toBeCloseTo(p[1], 8);
    }
  });
});
