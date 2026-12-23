import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parse, compileModule } from 'svelte/compiler';
import ts from 'typescript';
import { untrack } from 'svelte';
import { toneWork } from './tone-work.ts';
import { flush as flushSync } from 'svelte/internal/client';
import '../../../scripts/perf/store-loader.mjs';
import { neutralTone } from './bundle-tone.ts';
import { sliderRange } from './tone-controls.ts';
const { liveKey } = await import('./actions.ts');
const { current } = await import('./store.svelte.ts');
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
const histScript = hist.script.replace('bins, black', 'bins: initialBins, black')
  .replace('lut = identityLut()', 'lut: initialLut = identityLut()')
  .replace('const W =', 'let bins=$state.raw(initialBins), lut=$state.raw(initialLut);\nconst W =');
const source = `
import { untrack } from '${import.meta.resolve('svelte')}';
import { current } from '${new URL('./store.svelte.ts', import.meta.url).href}';
import { toneWork } from '${new URL('./tone-work.ts', import.meta.url).href}';
import { DISPLAY_DEFAULTS, sliderRange, midpoint, midpointGamma, remapBins, clipping, identityLut } from '${new URL('./tone-controls.ts', import.meta.url).href}';
export function createTone(props) {
  let control;
  const destroy = $effect.root(() => {
  ${tone.script.replace('tone, bins', 'tone: initialTone, bins').replace('before = (false)', 'before: initialBefore = (false)').replace('showClipping = (false)', 'showClipping: initialClipping = (false)')}
  // Preserve reactivity for the tone prop and the two bound clipping props.
  let tone = $state.raw(initialTone), before = $state(initialBefore), showClipping = $state(initialClipping);
  control = {
    low: ${tone.expression('low-pct', 'oninput')},
    high: ${tone.expression('high-pct', 'oninput')},
    slider(key) { return { down: ${tone.expression('tone-{key}', 'onpointerdown')}, input: ${tone.expression('tone-{key}', 'oninput')} }; },
    compare: ${tone.expression('before-after', 'onclick')},
    invert: ${tone.expression('tone-invert', 'onchange')},
    pin: ${tone.expression('tone-show-clipping', 'onchange')},
    begin, end, clipping, replaceTone(value) { tone=value; },
    get before() { return before; }, get showClipping() { return showClipping; },
    numeric(k) { return { value: ${tone.expression('tone-{key}-input', 'value')}, input: ${tone.expression('tone-{key}-input', 'oninput')} }; }
  };
  });
  return Object.assign(control, { destroy });
}
export function createHistogram(props, element) {
  let control;
  const destroy = $effect.root(() => {
  ${histScript}
  el = element;
  control = {
    handle(handle) { return { down: ${hist.expression('levels-{key}', 'onpointerdown')}, key: ${hist.expression('levels-{key}', 'onkeydown')}, double: ${hist.expression('levels-{key}', 'ondblclick')} }; },
    move, end, setData(b,l) { bins=b;lut=l; }, get clips() { return clips; }, get adjusted() { return adjusted; }, get black() { return black; }, get white() { return white; }, get gamma() { return gamma; }
  };
  });
  return Object.assign(control,{destroy});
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

test('numeric readouts round gamma to two and endpoints to four decimals without rounding stored tone', t => {
  const tone = { ...neutralTone(), gamma: 1.2826337938517631, black: .123456789, white: .987654321 };
  const before = structuredClone(tone), control = createTone({ tone });
  t.after(control.destroy);
  assert.equal(control.numeric('gamma').value, 1.28);
  assert.equal(control.numeric('black').value, .1235);
  assert.equal(control.numeric('white').value, .9877);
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


test('heavy CL settings have headroom while retaining fine exposure and full Levels endpoints', t => {
  assert.deepEqual(sliderRange('exposure'), { min: -6, max: 6, step: .01 });
  assert.deepEqual(sliderRange('contrast'), { min: -100, max: 300, step: 1 });
  const tone = neutralTone(), control = createTone({ tone }); t.after(control.destroy);
  control.slider('exposure').input(input(-3.25)); control.slider('contrast').input(input(180));
  assert.equal(tone.exposure, -3.25); assert.equal(tone.contrast, 180); assert.equal(tone.extended_range, true);
  control.numeric('black').input(input(.9998)); control.numeric('white').input(input(1));
  assert.equal(tone.black, .9998); assert.equal(tone.white, 1);
});


test('base processing does not replace the project display default and fine integer sliders show exact values', t => {
  const tone=neutralTone(), carried=[];
  const control=createTone({tone,onend:carry=>carried.push(carry)});t.after(control.destroy);
  control.low(input(3));control.high(input(98));assert.deepEqual(carried,[false,false]);
  control.slider('contrast').down({shiftKey:true,altKey:false});
  control.slider('contrast').input(input(3));assert.equal(tone.contrast,0);
  control.slider('contrast').input(input(6));assert.equal(tone.contrast,1);control.end();
});


test('changing the viewed image exits Before and clears pinned clipping', t => {
  const control=createTone({tone:neutralTone()});t.after(control.destroy);
  control.pin({currentTarget:{checked:true}});flushSync();assert.equal(control.showClipping,true);
  control.compare();flushSync();assert.equal(control.before,true);
  control.replaceTone({...neutralTone(),exposure:-2});flushSync();
  assert.equal(control.before,false);assert.equal(control.showClipping,false);
});


test('published slider input records a default after bundle readiness; opening the next area pins it', t => {
  const app=current();
  const project={uuid:'synthetic-slider',name:'Synthetic',package:{name:'Synthetic'},settings:{},upbdb:{mount_id:null},areas:['a','b','c'].map(id=>({id,name:`Image ${id}`,params:{tone:neutralTone(),segment:{},stitch:{},photometric:{},blend:{}},mosaic:{sha256:id,w:4,h:4,um_per_px:1}})),grainatlas_ui:{tone:{},grains:{},spots:[],labels:[]}};
  app.project=structuredClone(project);app.adopt(structuredClone(project));app.viewMode=false;
  app.remote={readOnly:false};app.bundle=null;app.tone={};
  t.mock.method(app,'persist',()=>{});t.mock.method(app,'persistPrintLabels',()=>{});
  // This reproduces the old spec's invalid edit of a disabled placeholder.
  const waiting=createTone({tone:neutralTone(),onend:(carry=true)=>app.rememberTone('a',carry)});t.after(waiting.destroy);
  waiting.slider('exposure').input(input(-3.25));assert.equal(app.toneState.default,null);
  // Loading replaces placeholders with the editable bundle tone records.
  app.bundle=Object.fromEntries(project.areas.map(a=>[a.id,{rawCurve:neutralTone(),rawDisplay:neutralTone(),sha256:a.id}]));
  app.tone=Object.fromEntries(project.areas.map(a=>[a.id,neutralTone()]));
  const control=createTone({tone:app.tone.a,onstart:()=>app.checkpoint(),onend:(carry=true)=>app.rememberTone('a',carry)});t.after(control.destroy);
  control.slider('exposure').input(input(-3.25));control.slider('contrast').input(input(180));
  assert.equal(app.toneState.default.exposure,-3.25);assert.equal(app.toneState.default.contrast,180);
  assert.ok(app.toneState.own.includes('a'));assert.equal(app.pinTone('b'),true);
  app.tone.c.exposure=-1;app.rememberTone('c');assert.equal(app.tone.b.exposure,-3.25);assert.deepEqual(JSON.parse(JSON.stringify(app.toneState.carried)),['b']);
  app.remote=null;app.bundle=null;app.viewMode=true;
});


test('actual Histogram freezes bins and clipping during drag while its handle stays live', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const bins=new Uint32Array(256).fill(1), lut=Uint8Array.from({length:256},(_,i)=>i);
  const histogram=createHistogram({bins,lut},{getBoundingClientRect:()=>({left:0,width:280})});
  t.after(()=>{histogram.destroy();toneWork.end();toneWork.flush();t.mock.timers.reset();});
  flushSync();
  const previous=histogram.adjusted, clips=histogram.clips;
  toneWork.begin();
  for(let i=0;i<60;i++) {
    const next=lut.slice();next.fill(0,0,i+1);histogram.setData(bins,next);flushSync();
  }
  histogram.handle('black').key({key:'ArrowRight',preventDefault(){}});
  assert.ok(histogram.black>0,'the handle remains live while histogram bins are frozen');
  t.mock.timers.tick(1000);flushSync();
  assert.equal(histogram.adjusted,previous);assert.equal(histogram.clips,clips);
  toneWork.end();t.mock.timers.tick(120);flushSync();
  assert.notEqual(histogram.adjusted,previous);assert.ok(histogram.clips.black>20);
});

test('browser gamma gesture through actual Levels handlers changes the shipped LUT on the real print fixture',async t=>{
  const {initSync,tone_lut}=await import('./core/pkg/grainatlas.js');
  initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
  const {printBrowserFixture}=await import('../../../scripts/perf/print-browser-fixture.mjs');
  const {pixels}=printBrowserFixture(),tone=neutralTone();
  const histogram=createHistogram({bins:null}, {getBoundingClientRect:()=>({left:90,width:280})});t.after(histogram.destroy);
  const handle=histogram.handle('gamma'),before=tone_lut(JSON.stringify(tone));
  handle.down({clientX:230,pointerId:7,currentTarget:{setPointerCapture(){}},preventDefault(){}});
  for(let step=1;step<=8;step++)histogram.move({clientX:230-25*step/8});histogram.end();
  assert.notEqual(histogram.gamma,1);
  const after=tone_lut(JSON.stringify({...tone,gamma:histogram.gamma}));
  assert.notEqual(after[pixels[2200*1600+1400]],before[pixels[2200*1600+1400]],'Canvas2D and WebGL use the same changed LUT for actual background pixels');
  handle.key({key:'ArrowLeft',preventDefault(){}});handle.double();
  assert.equal(histogram.gamma,1);assert.deepEqual(tone_lut(JSON.stringify({...tone,gamma:histogram.gamma})),before);
});
