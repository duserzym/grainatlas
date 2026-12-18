import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parse, compileModule } from 'svelte/compiler';
import ts from 'typescript';
import { flush as flushSync } from 'svelte/internal/client';
import '../../../scripts/perf/store-loader.mjs';
import { neutralTone } from './bundle-tone.ts';
const { liveKey } = await import('./actions.ts');
import { pixelSignature } from './sync-pixels.ts';

// Execute the components' real script and markup handlers without a DOM or port.
// This covers input-before-blur and capture ownership; browser routing stays in e2e.
function component(name) {
  const source = readFileSync(new URL(`../components/${name}.svelte`, import.meta.url), 'utf8');
  const ast = parse(source, { modern: true }), elements = [];
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'RegularElement') elements.push(node);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value);
    }
  }
  walk(ast.fragment);
  const script = ast.instance.content.body.filter(n => n.type !== 'ImportDeclaration')
    .map(n => source.slice(n.start, n.end)).join('\n').replace('$props()', 'props').replaceAll('$bindable(', '(');
  const element = id => elements.find(n => n.attributes.some(a => a.name === 'data-testid' && Array.isArray(a.value) && a.value.map(v => v.type === 'Text' ? v.data : '{key}').join('') === id));
  const expression = (id, name) => {
    const attribute = element(id)?.attributes.find(a => a.name === name);
    assert.ok(attribute?.value?.expression, `${id} must have ${name}`);
    return source.slice(attribute.value.expression.start, attribute.value.expression.end);
  };
  return { script, expression };
}
const tone = component('ToneControls'), hist = component('Histogram');
const source = `
import { DISPLAY_DEFAULTS, midpoint, midpointGamma, remapBins, clipping, identityLut } from '${new URL('./tone-controls.ts', import.meta.url).href}';
export function createTone(props) {
  let control;
  const destroy = $effect.root(() => {
  ${tone.script.replace('before = (false)', 'before: initialBefore = (false)').replace('showClipping = (false)', 'showClipping: initialClipping = (false)')}
  // Preserve reactivity for the two bound props read by the clipping effect.
  let before = $state(initialBefore), showClipping = $state(initialClipping);
  control = {
    low: ${tone.expression('low-pct', 'oninput')},
    high: ${tone.expression('high-pct', 'oninput')},
    slider(key) { return { down: ${tone.expression('tone-{key}', 'onpointerdown')}, input: ${tone.expression('tone-{key}', 'oninput')} }; },
    compare: ${tone.expression('before-after', 'onclick')},
    invert: ${tone.expression('tone-invert', 'onchange')},
    pin: ${tone.expression('tone-show-clipping', 'onchange')},
    begin, end, clipping,
    get before() { return before; }, get showClipping() { return showClipping; },
    numeric(k) { return { value: ${tone.expression('tone-{key}-input', 'value')}, input: ${tone.expression('tone-{key}-input', 'oninput')} }; }
  };
  });
  return Object.assign(control, { destroy });
}
export function createHistogram(props, element) {
  ${hist.script}
  el = element;
  return {
    handle(handle) { return { down: ${hist.expression('levels-{key}', 'onpointerdown')}, key: ${hist.expression('levels-{key}', 'onkeydown')}, double: ${hist.expression('levels-{key}', 'ondblclick')} }; },
    move, end, get black() { return black; }, get white() { return white; }, get gamma() { return gamma; }
  };
}`;
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).outputText;
const compiled = compileModule(js, { filename: 'tone-interactions.svelte.ts', generate: 'client' }).js.code
  .replaceAll("'svelte/internal/client'", JSON.stringify(import.meta.resolve('svelte/internal/client')));
const { createTone, createHistogram } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const input = value => ({ currentTarget: { valueAsNumber: value } });

test('percentile input immediately changes the base render and publication keys before blur', t => {
  const tone = neutralTone(), project = { areas: [{ id: 'a', mosaic: { sha256: 'synthetic', w: 16, h: 16, um_per_px: 1 }, params: { tone, photometric: {}, blend: {} } }] };
  const render = liveKey(project.areas[0].params, tone), pixels = pixelSignature(project);
  let starts = 0, ends = 0;
  const control = createTone({ tone, onstart: () => starts++, onend: () => ends++ });
  t.after(control.destroy);
  control.low(input(12));
  assert.equal(tone.low_pct, 12);
  assert.notEqual(liveKey(project.areas[0].params, tone), render);
  assert.notEqual(pixelSignature(project), pixels);
  control.high(input(98.5));
  assert.equal(tone.high_pct, 98.5);
  assert.equal(starts, 2); assert.equal(ends, 2);
});

test('numeric readouts round gamma to two and endpoints to three decimals without rounding stored tone', t => {
  const tone = { ...neutralTone(), gamma: 1.2826337938517631, black: .123456789, white: .987654321 };
  const before = structuredClone(tone), control = createTone({ tone });
  t.after(control.destroy);
  assert.equal(control.numeric('gamma').value, 1.28);
  assert.equal(control.numeric('black').value, .123);
  assert.equal(control.numeric('white').value, .988);
  assert.deepEqual(tone, before);
  control.low(input(12));
  assert.equal(tone.gamma, before.gamma);
  control.numeric('gamma').input(input(2.3456789));
  assert.equal(tone.gamma, 2.3456789);
  assert.equal(control.numeric('gamma').value, 2.35);
  control.numeric('gamma').input(input(1));
  assert.equal(String(control.numeric('gamma').value), '1');
});

test('Before hides pinned and temporary clipping and After restores the exact tone and overlay', t => {
  const tone = { ...neutralTone(), black: .12, white: .87, gamma: 1.2826337938517631, exposure: .8, contrast: 24, highlights: -30, shadows: 40, whites: 12, blacks: -8, invert: true };
  const original = structuredClone(tone), control = createTone({ tone });
  t.after(control.destroy);
  control.pin({ currentTarget: { checked: true } }); flushSync();
  assert.equal(control.showClipping, true);
  control.compare(); flushSync();
  assert.equal(control.before, true); assert.equal(control.showClipping, false);
  control.clipping(true); flushSync();
  assert.equal(control.showClipping, false);
  control.clipping(false); control.end(); flushSync();
  assert.equal(control.showClipping, false);
  assert.deepEqual(tone, original);
  control.compare(); flushSync();
  assert.equal(control.before, false); assert.equal(control.showClipping, true);
  assert.deepEqual(tone, original);
  control.pin({ currentTarget: { checked: false } }); control.clipping(true); flushSync();
  assert.equal(control.showClipping, true);
  control.compare(); flushSync(); assert.equal(control.showClipping, false);
  control.compare(); flushSync(); assert.equal(control.showClipping, true);
});

test('every tone slider, numeric edit, Invert and Levels interaction exits Before', t => {
  const tone = neutralTone();
  let starts = 0, ends = 0;
  const control = createTone({ tone, onstart: () => starts++, onend: () => ends++ });
  t.after(control.destroy);
  for (const key of ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks']) {
    control.compare(); assert.equal(control.before, true);
    control.slider(key).input(input(key === 'exposure' ? .8 : 20));
    assert.equal(control.before, false); assert.equal(tone[key], key === 'exposure' ? .8 : 20);
    control.compare();
    control.slider(key).down({ shiftKey: false, altKey: false });
    control.slider(key).input(input(key === 'exposure' ? .7 : 30));
    control.end(); assert.equal(control.before, false);
  }
  for (const [key, value] of [['black', .1], ['white', .9], ['gamma', 1.7]]) {
    control.compare(); control.numeric(key).input(input(value));
    assert.equal(control.before, false); assert.equal(tone[key], value);
  }
  const histogram = createHistogram({ bins: null, onstart: control.begin, onend: () => ends++ }, { getBoundingClientRect: () => ({ left: 0, width: 280 }) });
  for (const edit of [() => control.low(input(2)), () => control.high(input(98)), () => control.invert({ currentTarget: { checked: true } }), () => histogram.handle('gamma').key({ key: 'ArrowLeft', preventDefault() {} })]) {
    control.compare(); edit(); assert.equal(control.before, false);
  }
  assert.equal(starts, ends);
});

test('Levels drag captures its handle and double-click resets gamma after dragging and a keyboard nudge', () => {
  const captures = [], element = { getBoundingClientRect: () => ({ left: 0, width: 280 }), setPointerCapture() { assert.fail('parent capture would retarget handle clicks'); } };
  let starts = 0, ends = 0;
  const histogram = createHistogram({ bins: null, onstart: () => starts++, onend: () => ends++ }, element);
  const handle = histogram.handle('gamma'), target = { setPointerCapture: id => captures.push(id) };
  handle.down({ currentTarget: target, pointerId: 7, clientX: 140, preventDefault() {} });
  histogram.move({ clientX: 115 }); histogram.end();
  assert.notEqual(histogram.gamma, 1);
  handle.key({ key: 'ArrowLeft', preventDefault() {} });
  assert.notEqual(histogram.gamma, 1);
  // Both clicks retain the same handle as their target, even with pointer capture.
  for (let i = 0; i < 2; i++) { handle.down({ currentTarget: target, pointerId: 7, clientX: 115, preventDefault() {} }); histogram.end(); }
  handle.double();
  assert.deepEqual({ black: histogram.black, white: histogram.white, gamma: histogram.gamma }, { black: 0, white: 1, gamma: 1 });
  assert.deepEqual(captures, [7, 7, 7]);
  assert.equal(starts, ends);
});
