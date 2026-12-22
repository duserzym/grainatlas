import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parse } from 'svelte/compiler';
import ts from 'typescript';
import '../../../scripts/perf/store-loader.mjs';
import { bounds, textToolbarPosition } from './page-items/geometry.ts';
// Shared CI machines are slower and noisier than a laptop; local limits stay strict.
const slower = process.env.CI ? 4 : 1;

const layout = readFileSync(new URL('../screens/Layout.svelte', import.meta.url), 'utf8');
const editor = readFileSync(new URL('../components/page-items/PageItemsEditor.svelte', import.meta.url), 'utf8');
const controls = readFileSync(new URL('../components/StripControls.svelte', import.meta.url), 'utf8');
const section = (source, start, end) => {
  const at = source.indexOf(start), to = source.indexOf(end, at);
  assert.ok(at >= 0 && to > at, start);
  return source.slice(at, to);
};
const js = source => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
const ast = parse(layout, { modern: true });
const css = selector => {
  const rule = ast.css.children.find(rule => layout.slice(rule.prelude?.start, rule.prelude?.end).trim() === selector);
  assert.ok(rule, selector);
  return Object.fromEntries(rule.block.children.map(({ property, value }) => [property, value]));
};

test('all print modes share one bounded flex sidebar with a shrinking scroller and pinned ends', () => {
  // Structural constraints, not a substitute for the host's pixel/scroll checks.
  assert.equal(css('.layout')['grid-template-rows'], 'minmax(0, 1fr)');
  const side = css('.side');
  for (const [property, value] of Object.entries({height:'100%', 'max-height':'100%', 'min-height':'0', display:'flex', 'flex-direction':'column', overflow:'hidden'})) assert.equal(side[property], value);
  assert.equal(css('.side-mode').flex, 'none');
  assert.equal(css('.arrange-export').flex, 'none');
  const middle = css('.side-content');
  assert.equal(middle.position, 'relative');
  assert.equal(middle.flex, '1 1 auto');
  assert.equal(middle['min-height'], '0');
  assert.equal(middle.overflow, 'auto');
  assert.equal((layout.match(/data-testid="print-controls-scroll"/g) ?? []).length, 1);
  assert.doesNotMatch(layout, /\.side(?:-content)?\.arranging/);
  assert.doesNotMatch(layout, /data-has-selection[^\n]*display\s*:\s*none/);
  assert.match(controls, /\{#if selected\}[\s\S]*>Split<\/button>[\s\S]*>Join<\/button>/);
});

test('the named strip region starts with the notice, before every gallery and inspector', () => {
  const sidebar = section(layout, '    <div class="side-content"', '    {#if isSheetsStyle(style)}');
  assert.match(sidebar, /role=\{stripEditing \? 'region' : undefined\} aria-label=\{stripEditing \? 'Strip controls' : undefined\}/);
  assert.ok(sidebar.indexOf('{@render droppedNotice(true)}') < sidebar.indexOf('<QuickLayouts'));
  assert.ok(sidebar.indexOf('{@render droppedNotice(true)}') < sidebar.indexOf('bind:this={editorControls}'));
  assert.doesNotMatch(controls, /aria-label="Strip controls"|@render droppedNotice/);
  assert.match(editor, /!scroller.querySelector\('\[data-testid=dropped-edits\]'\)/);
  assert.doesNotMatch(editor, /scrollIntoView/);
});

test('refusal scrolling waits for Svelte and the layout frame, changes only the middle, and ignores teardown', async () => {
  const code = js(section(layout, '  function refusedDrop(', '  let moveLabels'));
  let finishTick;
  const ticks = () => new Promise(resolve => { finishTick = resolve; });
  const frames = [], scroller = { scrollTop: 420 }, aside = { scrollTop: 0 };
  const run = new Function('tick', 'requestAnimationFrame', 'scroller', `
    let refusedDrops=[],history={count:3},destroyed=false;
    const editorControls={closest:selector=>{if(selector!=='[data-testid=print-controls-scroll]')throw Error(selector);return scroller;}};
    ${code}
    return {refusedDrop,get notices(){return refusedDrops;},destroy(){destroyed=true;}};
  `)(ticks, fn => frames.push(fn), scroller);
  run.refusedDrop('no room on sheet 1');
  assert.deepEqual(run.notices, [{index:3,reason:'no room on sheet 1'}]);
  assert.equal(frames.length, 0); assert.equal(scroller.scrollTop, 420);
  finishTick(); await Promise.resolve(); assert.equal(frames.length, 1);
  frames.shift()(); assert.equal(scroller.scrollTop, 0); assert.equal(aside.scrollTop, 0);
  scroller.scrollTop = 420; run.refusedDrop('no room'); finishTick(); await Promise.resolve();
  run.destroy(); frames.shift()(); assert.equal(scroller.scrollTop, 420);
});

test('38 edit frames coalesce toolbar work; an unselected editor does no DOM measurement', t => {
  const code = js(section(editor, '  let toolbarFrame =', '  $effect(() => { void chosen;'));
  const frames = [], measurements = [];
  const run = new Function('requestAnimationFrame', 'bounds', 'textToolbarPosition', 'measurements', `
    let disposed=false,chosen=[],editing=null,toolbarAnchor;
    const plan={paper_mm:[210,297]},window={innerWidth:1280,innerHeight:800};
    const overlay={getBoundingClientRect(){measurements.push('page');return {left:400,top:150,width:420,height:594};}};
    const textToolbar={rect(){measurements.push('toolbar');return {width:600,height:118};}};
    ${code}
    return {scheduleToolbar,select(){chosen=[{id:'title',x:10,y:20,w:40,h:10,style:{}}];},clear(){chosen=[];},destroy(){disposed=true;},get anchor(){return toolbarAnchor;}};
  `)(fn => {frames.push(fn); return frames.length;}, bounds, textToolbarPosition, measurements);
  const start = performance.now();
  for (let i=0; i<2000; i++) run.scheduleToolbar();
  assert.equal(frames.length, 0); assert.equal(measurements.length, 0);
  run.select();
  for (let edit=0; edit<38; edit++) {
    for (let event=0; event<48; event++) run.scheduleToolbar();
    assert.equal(frames.length, 1);
    frames.shift()();
  }
  assert.equal(measurements.filter(kind=>kind==='page').length, 38);
  assert.equal(measurements.filter(kind=>kind==='toolbar').length, 38);
  assert.ok(Number.isFinite(run.anchor.x) && Number.isFinite(run.anchor.y));
  run.scheduleToolbar(); run.clear(); frames.shift()();
  assert.equal(measurements.length, 76, 'deselection cancels measurement already queued');
  run.select(); run.scheduleToolbar(); run.destroy(); frames.shift()();
  assert.equal(measurements.length, 76, 'teardown cancels measurement already queued');
  const ms = performance.now() - start;
  t.diagnostic(`38 toolbar edit frames, 1,824 pointer events: ${ms.toFixed(2)} ms, 38 position calculations (formerly 1,824 scheduled)`);
  assert.ok(ms < 250 * slower, `toolbar edit path took ${ms.toFixed(2)} ms`);
});

test('components that move their own nodes keep one stationary or single root for teardown', () => {
  // A moved first node makes Svelte delete siblings in its new home and leave the old layer behind.
  const roots = source => parse(source, { modern: true }).fragment.nodes.filter(node => node.type !== 'Comment' && !(node.type === 'Text' && !node.data.trim()));
  assert.equal(roots(controls).length, 1);
  assert.equal(roots(controls)[0].attributes.find(attribute => attribute.name === 'class').value[0].data, 'strip-controls-root');
  const [root, ...others] = roots(editor);
  assert.equal(others.length, 0);
  assert.equal(root.attributes.find(attribute => attribute.name === 'class').value[0].data, 'page-items-root');
  assert.match(editor, /\.page-items-root\{display:contents;\}/);
  assert.match(editor, /inspector\.remove\(\); toolbarHost\.remove\(\)/);
});

test('opening a print mode starts its controls at the top, and a chosen swatch keeps its colour', () => {
  assert.match(layout, /void editMode; void editor\.arrange; if \(sideScroll\) sideScroll\.scrollTop = 0;/);
  const look = readFileSync(new URL('../components/page-items/look.css', import.meta.url), 'utf8');
  assert.match(look, /\.ga-root \.pi-ui button\.pi-swatch\[aria-pressed='true'\]:not\(\.pi-swatch-none\) \{[^}]*background: var\(--swatch-color/);
});
