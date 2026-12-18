import assert from 'node:assert/strict';
import test from 'node:test';
import { RingContrasts, RingPixels, ringLuminance } from './canvas/contrast.ts';
import { readFileSync } from 'node:fs';
import { parse } from 'svelte/compiler';
import ts from 'typescript';
import { navigationIdle } from './canvas/navigation-idle.ts';

test('contrast reads only new or moved/resized rings, preserving hysteresis', () => {
  const cache = new RingContrasts(), reads = [];
  let luma = 0.7;
  const sample = (...geometry) => { reads.push(geometry); return luma; };
  const a = { id: 'a', x: 10, y: 20, r: 5 }, b = { id: 'b', x: 30, y: 20, r: 5 };
  assert.deepEqual(cache.update([a], 0, sample), { a: 'dark' });
  cache.update([{ ...a }], 0, sample);
  assert.equal(reads.length, 1);
  cache.update([a, b], 0, sample);
  assert.equal(reads.length, 2);
  luma = 0.5;
  assert.deepEqual(cache.update([{ ...a, x: 11 }, b], 0, sample), { a: 'dark', b: 'dark' });
  assert.equal(reads.length, 3);
  cache.update([{ ...a, x: 11, r: 6 }, b], 0, sample);
  assert.equal(reads.length, 4);
  luma = 0.2;
  assert.deepEqual(cache.update([a, b], 1, sample), { a: 'light', b: 'light' });
  assert.equal(reads.length, 6, 'a new pixel scene resamples all visible rings');
  cache.update([], 1, sample);
  luma = 0.5;
  assert.deepEqual(cache.update([a], 1, sample), { a: 'light' });
});

test('overlapping rings reuse exact displayed pixels with a bounded cache and paint invalidation', () => {
  let reads = 0, bright = false;
  const ctx = { getImageData(x, y, w, h) {
    reads++;
    return { data: Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) =>
      i % 4 === 3 ? 255 : bright ? 255 : (x + i % (w * 4) + y + Math.floor(i / (w * 4))) % 256) };
  } };
  const canvas = { width: 513, height: 385, getContext: () => ctx };
  const pixels = new RingPixels();
  for (const dpr of [1, 1.5, 2]) for (const [x, y, r] of [[63.4, 65.8, 6], [0, 0, 3], [510, 380, 30], [-4, 26, 7], [200, 200, 100]]) {
    const expected = ringLuminance(canvas, x, y, r, dpr);
    assert.equal(ringLuminance(canvas, x, y, r, dpr, pixels), expected);
  }
  pixels.clear(); reads = 0;
  const values = Array.from({ length: 120 }, (_, i) => ringLuminance(canvas, 150 + i / 10, 150 + i / 20, 6, 1, pixels));
  assert.ok(values.every(Number.isFinite)); assert.equal(reads, 1, 'all rings fit the same 64 px block');
  bright = true;
  pixels.clear();
  assert.ok(ringLuminance(canvas, 150, 150, 6, 1, pixels) > .99);
  const tiny = new RingPixels(1); reads = 0;
  for (const x of [32, 96, 32]) ringLuminance(canvas, x, 32, 3, 1, tiny);
  assert.equal(reads, 3, 'least recently used blocks are evicted');
  assert.equal(ringLuminance(canvas, -200, -200, 6, 1, pixels), null);
  assert.equal(ringLuminance({ ...canvas, getContext: () => ({ getImageData() { throw Error('tainted'); } }) }, 30, 30, 5, 1, new RingPixels()), null);
});

test('real Canvas contrast scheduler coalesces latest pixels/geometry at 20 Hz and never reads during navigation', () => {
  const source = readFileSync(new URL('../screens/Canvas.svelte', import.meta.url), 'utf8');
  const ast = parse(source, { modern: true });
  const node = ast.instance.content.body.find(n => n.type === 'FunctionDeclaration' && n.id.name === 'scheduleContrast');
  const schedule = ts.transpileModule(source.slice(node.start, node.end), { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  let now = 0, id = 0;
  const frames = new Map(), timers = new Map(), reads = [];
  const control = new Function('requestAnimationFrame', 'setTimeout', 'performance', 'RingContrasts', 'sample', `
    let contrastScene=0, contrastFrame=0, contrastTimer=null, lastContrast=-Infinity;
    let navigating=false, cameraMoving=false, autoColour=true, view={}, viewer={luminanceAt:sample}, umPerPx=1, k=1;
    let contrastRings=[{id:'ghost',x:10,y:20,r:5}], contrasts={};
    const ringContrasts=new RingContrasts(), timed=(_name,run)=>run(), toScreen=(_view,x,y)=>[x,y];
    ${schedule}
    return { scheduleContrast, moving(value){cameraMoving=value;}, navigating(value){navigating=value;},
      rings(value){contrastRings=value;}, get colours(){return contrasts;} };
  `)(callback => { frames.set(++id, callback); return id; },
    (callback, delay) => { timers.set(++id, { callback, at: now + delay }); return id; },
    { now: () => now }, RingContrasts, (...geometry) => { reads.push(geometry); return .8; });
  const frame = () => { const pending = [...frames.values()]; frames.clear(); pending.forEach(run => run()); };
  const tick = time => { now = time; for (const [key, timer] of timers) if (timer.at <= now) { timers.delete(key); timer.callback(); } frame(); };
  for (let i = 0; i < 120; i++) control.scheduleContrast(true);
  assert.equal(frames.size, 1); frame(); assert.equal(reads.length, 1);
  assert.deepEqual(control.colours, { ghost: 'dark' });
  for (let i = 0; i < 120; i++) {
    control.rings([{ id: 'ghost', x: i, y: 25, r: 5 }]); control.scheduleContrast(true);
  }
  assert.equal(timers.size, 1); tick(49); assert.equal(reads.length, 1);
  tick(50); assert.deepEqual(reads.at(-1), [119, 25, 5]); assert.equal(reads.length, 2);
  control.scheduleContrast(true); control.moving(true); tick(100);
  assert.equal(reads.length, 2, 'a queued sample cannot synchronise GL during a camera move');
  for (let i = 0; i < 120; i++) control.scheduleContrast(true);
  assert.equal(frames.size + timers.size, 0, 'navigation does not even queue contrast frames');
  control.moving(false); control.scheduleContrast(); frame(); assert.equal(reads.length, 3);
  control.scheduleContrast(); tick(150); assert.equal(reads.length, 3, 'unchanged rings and pixels need no readback');
  // Live SVG never marks cameraMoving. Input must still suppress already
  // queued readback before the camera rAF, and held-input pauses cannot settle.
  const activity = navigationIdle(value => { control.navigating(value); control.scheduleContrast(); },
    (callback, delay) => { timers.set(++id, { callback, at: now + delay }); return id; },
    key => timers.delete(key));
  control.scheduleContrast(true); activity.hold(true); frame();
  assert.equal(reads.length, 3);
  for (let i = 0; i < 24; i++) { activity.moved(); control.scheduleContrast(true); tick(160 + i * 17); }
  tick(2000); assert.equal(reads.length, 3, 'a held drag/pinch cannot read even across a long input pause');
  activity.hold(false); tick(2159); assert.equal(reads.length, 3);
  tick(2160); assert.equal(reads.length, 4, 'exactly one latest-scene read after release and idle');
  activity.moved(); control.scheduleContrast(true); tick(2300); activity.moved();
  tick(2459); assert.equal(reads.length, 4, 'wheel or keyboard input resets the idle deadline');
  tick(2460); assert.equal(reads.length, 5);
  activity.moved(); activity.dispose(); tick(3000);
  assert.equal(reads.length, 5, 'unmount cancels the idle callback');
});

test('GPU contrast reads the active bitmap through the same bounded blocks without requesting a 2D context', () => {
  const canvas = { width: 320, height: 200, getContext() { assert.fail('GL canvas cannot provide a 2D context'); } };
  const reads = [], pixels = new RingPixels();
  const read = (x,y,w,h) => {
    reads.push({x,y,w,h});
    return { data: new Uint8ClampedArray(w*h*4).fill(255) };
  };
  assert.ok(Math.abs(ringLuminance(canvas, 100, 100, 5, 1, pixels, read) - 1) < 1e-12);
  assert.ok(Math.abs(ringLuminance(canvas, 101, 100, 5, 1, pixels, read) - 1) < 1e-12);
  assert.equal(reads.length, 1);
  assert.ok(reads.every(({x,y,w,h}) => w<=64 && h<=64 && x>=0 && y>=0 && x+w<=canvas.width && y+h<=canvas.height));
  pixels.clear(); ringLuminance(canvas,100,100,5,1,pixels,read);
  assert.equal(reads.length, 2, 'a new active image invalidates the displayed-pixel cache');
});
