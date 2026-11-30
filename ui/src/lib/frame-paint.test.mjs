import test from 'node:test';
import assert from 'node:assert/strict';
import { framePaint } from './canvas/frame-paint.ts';

test('camera image paints in its publication frame; reactive scheduling does not add another frame', () => {
  let view = {}, scene = 0, paints = 0, id = 0;
  const frames = new Map();
  const paint = framePaint(() => [view, scene], () => paints++,
    run => { frames.set(++id, run); return id; }, key => frames.delete(key));
  paint.schedule(); paint.flush();
  assert.equal(paints, 1); assert.equal(frames.size, 0);
  for (let i = 0; i < 120; i++) {
    view = {}; paint.flush(); // callback after frameView publishes the next camera
    paint.schedule(); // Svelte's subsequent effect sees already painted inputs
    assert.equal(paints, i + 2); assert.equal(frames.size, 0);
  }
  // Late tiles invalidate exactly once; spot/selection changes are not image inputs.
  scene++; paint.schedule(); paint.schedule();
  assert.equal(frames.size, 1);
  const callback = frames.values().next().value; callback();
  assert.equal(paints, 122); assert.equal(frames.size, 0);
  paint.schedule(); assert.equal(frames.size, 0);
  scene++; paint.schedule(); paint.dispose(); assert.equal(frames.size, 0);
  scene++; paint.schedule(); paint.flush();
  assert.equal(frames.size, 0); assert.equal(paints, 122, 'late callbacks cannot rearm a destroyed viewer');
});

test('a failed draw can retry the same inputs; latest inputs win a queued frame', () => {
  let value = 0, fail = true, painted;
  const paint = framePaint(() => [value], () => { if (fail) throw Error('unavailable'); painted = value; }, () => 1, () => {});
  assert.throws(() => paint.flush(), /unavailable/);
  fail = false; paint.schedule(); value = 2; paint.flush();
  assert.equal(painted, 2);
});
