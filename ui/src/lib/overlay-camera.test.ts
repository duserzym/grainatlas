import { describe, expect, it } from 'vitest';
import { applyAffine } from './image-edits';
import { matrix, panBy, rotateAt, zoomAt, type View } from './canvas/view';
import { frameView } from './canvas/frame-view';
import { overlayCamera, overlayCovered, overlayDelta, OVERLAY_MARGIN, OVERLAY_SETTLE_MS } from './canvas/overlay-camera';

const initial: View = { cx: 10000, cy: 9000, w: 1440, h: 900, zoom: .04, rot: 0 };
function harness() {
  let current = initial, id = 0;
  const timers = new Map<number, () => void>(), rendered: { view: View; moving: boolean }[] = [];
  const camera = overlayCamera({
    read: () => current,
    publish: view => { current = view; },
    render: (view, moving) => rendered.push({ view, moving }),
    delay: (callback, ms) => { expect(ms).toBe(OVERLAY_SETTLE_MS); timers.set(++id, callback); return id as unknown as ReturnType<typeof setTimeout>; },
    cancel: id => { timers.delete(id as unknown as number); },
  });
  return { camera, rendered, timers, get current() { return current; }, idle() { const jobs = [...timers.values()]; timers.clear(); jobs.forEach(job => job()); } };
}

describe('frozen composited overlay camera', () => {
  it('maps all original geometry to the exact live camera under zoom, pan, rotation, flips and calibration axes', () => {
    for (const zoom of [.02, .04, 1, 32]) for (const rot of [0, .8, Math.PI]) for (const flip of [1, -1]) {
      const rendered: View = { ...initial, rot, image: [flip, .2, .1, 1, 300, -20] };
      const current = rotateAt(panBy(zoomAt(rendered, 470, 310, zoom / rendered.zoom), 44, -20), 720, 450, .1);
      for (const p of [[0, 0], [10300, 9400], [20480, 20480]] as [number, number][]) {
        const actual = applyAffine(overlayDelta(current, rendered), applyAffine(matrix(rendered), p));
        const expected = applyAffine(matrix(current), p);
        expect(actual[0]).toBeCloseTo(expected[0], 7); expect(actual[1]).toBeCloseTo(expected[1], 7);
      }
    }
  });

  it('180 continuous pan/zoom updates retain one rendering camera and exactly one idle timer', () => {
    const h = harness();
    for (let i = 0; i < 180; i++) {
      h.camera.move(panBy(zoomAt(initial, 720, 450, i % 2 ? 1 : 1.04), Math.sin(i) * 75, Math.cos(i) * 60));
      expect(h.rendered).toHaveLength(1); expect(h.rendered[0]).toEqual({ view: initial, moving: true });
      expect(h.timers.size).toBe(1);
    }
    h.idle();
    expect(h.rendered).toHaveLength(2); expect(h.rendered[1]).toEqual({ view: h.current, moving: false });
    expect(h.timers.size).toBe(0);
  });

  it('refreshes beyond bounded overscan before any visible geometry can be clipped', () => {
    expect(overlayCovered(panBy(initial, 300, -300), initial)).toBe(true);
    expect((1440 + 2 * OVERLAY_MARGIN) * (900 + 2 * OVERLAY_MARGIN) * 4 * 4).toBeLessThan(80 * 1024 * 1024);
    expect(overlayCovered(panBy(initial, OVERLAY_MARGIN + 1, 0), initial)).toBe(false);
    expect(overlayCovered(zoomAt(initial, 720, 450, .4), initial)).toBe(false);
    // The wider margin covers this centred quarter turn; a wide/short
    // viewport exposes an edge and requires a refresh.
    expect(overlayCovered(rotateAt(initial, 720, 450, Math.PI / 2), initial)).toBe(true);
    const wide = { ...initial, h: 400 };
    expect(overlayCovered(rotateAt(wide, 720, 200, Math.PI / 2), wide)).toBe(false);
    for (const next of [panBy(initial, 1000, -800), zoomAt(initial, 720, 450, .1), rotateAt(initial, 0, 0, Math.PI / 2)]) {
      const h = harness();
      h.camera.move(next);
      expect(h.current).toBe(next);
      expect(h.rendered).toEqual([{ view: initial, moving: true }, { view: next, moving: true }]);
      expect(overlayCovered(h.current, h.rendered.at(-1)!.view)).toBe(true);
      h.camera.move(panBy(next, 10, 10)); expect(h.rendered).toHaveLength(2);
      expect(overlayCovered(h.current, h.rendered.at(-1)!.view)).toBe(true);
      h.idle();
      expect(h.rendered.at(-1)).toEqual({ view: h.current, moving: false });
      expect(overlayCovered(h.current, h.current)).toBe(true);
    }
  });

  it('held drags/pinches remain frozen through pauses and refresh only after release and idle', () => {
    const h = harness();
    h.camera.move(panBy(initial, 20, 0));
    const stale = [...h.timers.values()];
    h.camera.hold(true);
    expect(h.timers.size).toBe(0);
    h.camera.move(panBy(initial, 4000, -3000)); h.idle();
    expect(h.rendered).toEqual([{ view: initial, moving: true }, { view: h.current, moving: true }]);
    h.camera.hold(false);
    expect(h.rendered).toHaveLength(2); expect(h.timers.size).toBe(1);
    h.idle(); expect(h.rendered.at(-1)).toEqual({ view: h.current, moving: false });
    // A disposed camera must ignore both activity transitions and old callbacks.
    h.camera.dispose(); h.camera.hold(true); h.camera.hold(false); stale.forEach(job => job());
    expect(h.timers.size).toBe(0); expect(h.rendered).toHaveLength(3);
  });

  it('tool presses settle once and a rapid new gesture starts from the latest exact camera', () => {
    const h = harness(), first = zoomAt(initial, 720, 450, 1.2);
    h.camera.move(first); h.camera.settle(); h.camera.settle();
    expect(h.rendered).toHaveLength(2); expect(h.timers.size).toBe(0);
    h.camera.move(panBy(first, 20, 30));
    expect(h.rendered[2]).toEqual({ view: first, moving: true });
    h.idle(); expect(h.rendered.at(-1)).toEqual({ view: h.current, moving: false });
  });

  it('resize, Fit and external focus replace the frozen camera and cancel its old refresh', () => {
    const h = harness(); h.camera.move(zoomAt(initial, 720, 450, 1.2));
    const resized = { ...initial, w: 1280, h: 800 };
    h.camera.immediate(resized); h.idle();
    expect(h.current).toBe(resized); expect(h.rendered.at(-1)).toEqual({ view: resized, moving: false });
    expect(h.rendered).toHaveLength(2);
  });

  it('unmount cancels pending work and no later input can publish or refresh', () => {
    const h = harness(); h.camera.move(panBy(initial, 10, 20));
    const queued = [...h.timers.values()]; h.camera.dispose(); queued.forEach(job => job());
    h.camera.move(initial); h.camera.immediate(initial); h.camera.settle();
    expect(h.timers.size).toBe(0); expect(h.rendered).toHaveLength(1);
    expect(h.current).not.toBe(initial);
  });
});


it('a press flushes pending frame-paced camera input before tool geometry runs', () => {
  let current = initial, cancelled = 0, publish = 0;
  const view = frameView(() => current, v => { current = v; publish++; }, () => 1, () => { cancelled++; });
  const zoomed = zoomAt(initial, 300, 200, 1.2);
  view.set(zoomed); expect(current).toBe(initial);
  view.flush(); expect(current).toBe(zoomed); expect(publish).toBe(1); expect(cancelled).toBe(1);
  view.flush(); expect(publish).toBe(1);
});

it('an external Fit/resize supersedes pending camera input before a press', () => {
  let current = initial, publish = 0;
  const view = frameView(() => current, v => { current = v; publish++; }, () => 1, () => {});
  view.set(zoomAt(initial, 300, 200, 1.2));
  current = { ...initial, w: 1280, h: 800 }; const fitted = current;
  view.flush(); expect(current).toBe(fitted); expect(publish).toBe(0);
});
