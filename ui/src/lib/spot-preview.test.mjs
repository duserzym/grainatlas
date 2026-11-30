import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';

const hooks = registerHooks({ load(url, context, next) {
  if (url.endsWith('/canvas/SpotPreview.svelte') || url.endsWith('/canvas/PointerPreview.svelte')) return {
    format: 'module', shortCircuit: true,
    source: compile(readFileSync(new URL(url), 'utf8'), { filename: new URL(url).pathname, generate: 'server' }).js.code,
  };
  return next(url, context);
} });
const { default: SpotPreview } = await import('./canvas/SpotPreview.svelte');
const { default: PointerPreview } = await import('./canvas/PointerPreview.svelte');
const { toScreen, matrix } = await import('./canvas/view.ts');
test.after(() => hooks.deregister());

test('snapped and free previews draw the actual diameter at the placement centre; leave clears it', () => {
  for (const diameter of [15, 30, 50]) for (const snap of [null, { x: 100, y: 200, what: 'synthetic centre' }]) {
    const body = render(SpotPreview, { props: { position: [10, 20], snap, diameter, k: .5, colour: '#fff', halo: '#111', contrast: 'light' } }).body;
    const ghost = body.match(/<circle[^>]*data-testid="spot-ghost"[^>]*>/)?.[0];
    assert.ok(ghost);
    assert.match(ghost, new RegExp(`r="${diameter / 2}"`));
    assert.match(ghost, new RegExp(`cx="${snap?.x ?? 10}"`));
    assert.match(ghost, new RegExp(`cy="${snap?.y ?? 20}"`));
  }
  assert.doesNotMatch(render(SpotPreview, { props: { position: null, snap: null, diameter: 30, k: .5, colour: '#fff', halo: '#111', contrast: 'light' } }).body, /data-testid="spot-ghost"/);
});

test('independent preview retains the exact view axes, centre and diameter under rotation, flips and zoom', () => {
  const position = [220, 440], umPerPx = 2;
  for (const zoom of [.01, .5, 16]) for (const rot of [0, .7, Math.PI]) for (const flip of [1, -1]) {
    const view = { cx: 100, cy: 200, zoom, rot, w: 800, h: 600, image: [flip, 0, 0, 1, flip < 0 ? 200 : 0, 0] };
    for (const snap of [null, { x: 200, y: 400, what: 'centre' }]) {
      const body = render(PointerPreview, { props: { position, snap, diameter: 40, k: umPerPx / zoom, colour: '#fff', halo: '#111', contrast: 'light', view, umPerPx } }).body;
      const [x, y] = toScreen(view, (snap?.x ?? position[0]) / umPerPx, (snap?.y ?? position[1]) / umPerPx);
      const radius = Math.ceil(Math.max(40 * zoom / (2 * umPerPx), snap ? 10 : 0) + 4);
      const left = Math.max(0, x - radius), top = Math.max(0, y - radius);
      assert.ok(body.includes(`translate3d(${left}px, ${top}px, 0)`));
      assert.ok(body.includes(`matrix(${matrix(view).slice(0, 4).join(' ')} ${x - left} ${y - top})`));
      assert.ok(body.includes(`scale(${1 / umPerPx})`));
      assert.match(body, /r="20"[^>]*data-testid="spot-ghost"/);
      assert.match(body, /cx="0" cy="0"/);
    }
  }
});

test('preview surface clips at the viewport and disappears on leave or entirely offscreen', () => {
  const props = { position: [400, 300], snap: null, diameter: 10000, k: 1, colour: '#fff', halo: '#111', contrast: 'light', view: { cx: 400, cy: 300, zoom: 1, rot: 0, w: 800, h: 600 }, umPerPx: 1 };
  assert.match(render(PointerPreview, { props }).body, /width="800" height="600"/);
  for (const position of [null, [-20000, -20000]]) {
    assert.doesNotMatch(render(PointerPreview, { props: { ...props, position } }).body, /pointer-preview-window/);
  }
});
