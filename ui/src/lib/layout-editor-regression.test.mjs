import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { compile, compileModule } from 'svelte/compiler';
import { render as renderServer } from 'svelte/server';
import ts from 'typescript';
import '../../../scripts/perf/store-loader.mjs';
import { syncFixture } from '../../../scripts/perf/sync-fixture.ts';
const {flushSync}=await import(new URL('index-client.js',import.meta.resolve('svelte')).href);
const { current } = await import('./store.svelte.ts');

const { initSync, Session } = await import('./core/pkg/grainatlas.js');
initSync({ module: readFileSync(new URL('./core/pkg/grainatlas_bg.wasm', import.meta.url)) });
const { makePrintEdits, measuredFullWidthBands, moveBandSelection, emptyPages, historyPage, sameKey } = await import('./strip-edit.ts');
const { printBrowserFixture, decodeGray } = await import('../../../scripts/perf/print-browser-fixture.mjs');
const { placement, groupScale } = await import('./arrange.ts');
const { spotDisplay, pinLabel } = await import('./print-labels.ts');
const { tone_lut, paper_output } = await import('./core/pkg/grainatlas.js');

// Run the real transaction queue and keyboard/pointer handlers with rune-backed
// project values. Only pixel rendering and DOM hit-testing are replaced.
const editor = readFileSync(new URL('../components/StripEditor.svelte', import.meta.url), 'utf8');
const pageSource = readFileSync(new URL('../components/StripPage.svelte', import.meta.url), 'utf8');
const layout = readFileSync(new URL('../screens/Layout.svelte', import.meta.url), 'utf8');
const samples = readFileSync(new URL('../components/layout-edit/SampleOrderList.svelte', import.meta.url), 'utf8');
const section = (text, start, end) => {
  const at = text.indexOf(start); assert.ok(at >= 0, start);
  const to = text.indexOf(end, at); assert.ok(to > at, end);
  return text.slice(at, to);
};
const imports = `
import {tick} from '${import.meta.resolve('svelte')}';
import {PrintGesture} from '${new URL('./print-gesture.ts',import.meta.url).href}';
import {LatestPrintValue} from '${new URL('./print-latest.ts',import.meta.url).href}';
import {presentedPrintPlan} from '${new URL('./print-presentation.ts',import.meta.url).href}';
import { readItems } from '${new URL('./page-items/model.ts',import.meta.url).href}';
import { measuredFullWidthBands, bandImageKey, bandSlot, stepSlot, sheetRows, stripRefusal, targetRefusal, sectionScale, bandRect, cropRect, grainChanges, keyId, sameKey, snapGap, stripBlock, targetGrains, boxSelection, cornerScale, pageItems, paperGrains, moveBandSelection, moveSelectedGrains, snapBands, toggleGrainSelection, grainGroups, placeSelection, unplaceSelection, LABEL_MM, ownsLayoutKeys, historyPage, emptyPages, proposeLayoutEdits, makePrintEdits, readPrintEdits, storePrintEdits, StripHistory } from '${new URL('./strip-edit.ts', import.meta.url).href}';
import { chosen, nudge } from '${new URL('./arrange.ts', import.meta.url).href}';
`;
const source = `${imports}
export function createEditor(app, base, render, lazyFrames=false) {
  const unsupportedDesign=false;
  let result=$state.raw({plan:structuredClone(base),pages:base.sheet_bodies.map((_,i)=>'p'+i)}), revision=$state(0), busy=false, disposed=false;
  let editorState=$state({arrange:false,selections:[base.strips[0].key],selection:base.strips[0].key,splitting:false});
  let grainSelection=[], selectionMode='bands', page=0, view, enabled=true, placement=true;
  const selected=$derived(result.plan.strips.find(s=>editorState.selection && sameKey(s.key,editorState.selection)));
  const history=new StripHistory(), displayGrains=app.grains;
  let message='', notices=[], madeControls={}, madeWith='', renderedGeometry='', refusedDrops=[], savedDrops=[];
  const fingerprint=()=>JSON.stringify(app.project?.print_sheets??null), geometryKey=()=>'';
  const automaticPlan=base, sheet=base.params, style='sheets', sheets={plan:base}, compactEditing=true, editor=editorState;
  ${section(layout, '  function storeHistory()', '  function replacePages(')}
  const pendingEvents=[],onchange=storeHistory, onpending=value=>pendingEvents.push({value,result}), onresult=r=>{if(r.job_id)void render.printTask?.(r.job_id,'accept',0);result=r;sheets.plan=r.plan;}, onrestored=historyRendered;
  const onrefused=reason=>{refusedDrops=[{index:history.count,reason}];notices.push(reason);};
  const announce=text=>{message=text;}, onautomatic=()=>{};
  app.core=Promise.resolve({printPlanRender:render,printTask:async(...args)=>render.printTask?.(...args)});
  ${section(editor, '  let queue:', '  // App-wide undo')}
  ${section(editor, '    function key(e:', '    window.addEventListener')}
  return { edit, undo, redo, automatic, fitBands, key, ready, restore, dispose(){disposed=true;}, settled:()=>queue,
    get busy(){return busy;},get pendingEvents(){return pendingEvents;},
    watchHistory(){return $effect.root(()=>{let stop;const onMount=fn=>stop=fn();
      ${section(editor,'  // App-wide undo','  onMount(() => {')}
      return ()=>stop();
    });},
    get result(){return result;}, get edits(){return history.edits;}, get message(){return message;}, get notices(){return notices;},
    get stale(){return madeWith!==fingerprint();}, get refused(){return refusedDrops;},
    set view(v){view=v;}, set arrange(v){editorState.arrange=v;},
    get page(){return page;}, get selection(){return editorState.selections;}, select(keys){editorState.selections=keys;editorState.selection=keys[0]??null;}
  };
}
export function createPage(plan, edit, selectionMode='grains', initialPage=0, snapping=false) {
  const PX=6, grains={a:[{id:'g1',bbox_um:[0,0,10,10]},{id:'g2',bbox_um:[20,0,30,10]}]}, bounds={}, edits=[], split=false, axis='x', snap=snapping, placement=true;
  const gesture=new PrintGesture();let itemEditor;
  let page=$state(initialPage), selected=$state(null), selections=$state([]), grainSelection=$state([]), panzoom;
  const select=key=>{selected=key;}, selectMany=keys=>{selections=keys;selected=keys[0]??null;};
  let message=''; const announce=text=>message=text, cancelSplit=()=>{};
  const CLICK_SLOP=4;
  ${section(pageSource, '  type Drag =', '</script>').replaceAll('export function', 'function')}
  return {press,update,release,itemKey,cornerKey,nudgeSelection,get message(){return message;},get page(){return page;}, get drag(){return drag;}};
}
export function createSamples(initial, onreorder) {
  let samples=$state(initial), rowEls=[], dragIndex=null, dropSlot=null, grabbedIndex=null, grabSlot=null, announcement='';
  const canReorder=$derived(samples.length>1), tick=async()=>{};
  ${section(samples, '  function namesAfterMove(', '  function activeMarkerSlot(')}
  return {key:onRowKeydown,start:onDragStart,over:onDragOver,drop:onDrop,set samples(v){samples=v;}};
}
`;
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).outputText;
const compiled = compileModule(js, { filename: 'layout-editor-regression.svelte.ts', generate: 'client' }).js.code
  .replaceAll("'svelte/internal/client'", JSON.stringify(import.meta.resolve('svelte/internal/client')));
const { createEditor, createPage, createSamples } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
// Shared CI machines are slower and noisier than a laptop; local limits stay strict.
const slower = process.env.CI ? 4 : 1;
const copy = v => JSON.parse(JSON.stringify(v));
const key = id => ({ area: 'a', grains_hash: id, split: 0 });
const plan = () => ({ params: { packing: 'packed' }, um_per_mm: 4, targets: {a:['g1','g2']},
  sheet_bodies: [0,1].map(()=>({body_rect_mm:[8,40,200,250]})),
  strips: ['s1','s2'].map((id,i)=>({key:key(id),area:'a',sample:'A',sheet:0,row:i,labelled:true,origin_mm:[10,50+i*40],size_mm:[30,25],
    bands:[{key:key(id),grains:[i?'g2':'g1'],offset_mm:0,mosaic_rect_um:[0,0,100,80]}]})) });
function setup(render = async (base, input) => {
  const p=copy(base);
  for(const op of input.edits ?? input) {
    if(op.op==='transform') for(const piece of op.pieces) { const s=p.strips.find(s=>s.key.grains_hash===piece.strip.grains_hash);s.origin_mm=piece.origin_mm;s.transform={scale:piece.scale,rotation_deg:piece.rotation_deg}; }
    if(op.op==='move') {const s=p.strips.find(s=>s.key.grains_hash===op.strip.grains_hash);s.origin_mm=op.origin_mm;s.sheet=op.sheet;}
  }
  return {plan:p,pages:['p1','p2'],dropped:[]};
}) {
  const app=current(), project=syncFixture();
  app.loadingProject=true;app.project=project;app.adopt(project);app.clearHistory();app.viewMode=false;
  app.persist=()=>{};app.run=async(_label,fn)=>fn();app.error='';
  return {app,model:createEditor(app,plan(),render)};
}
const target = local => ({closest:selector=>local && selector.includes(local)?{}:null,matches:()=>false});
const event = (key, extra={}) => ({ key, target:target(), preventDefault(){this.defaultPrevented=true;}, stopPropagation(){}, stopImmediatePropagation(){}, ...extra });

test('strips, Arrange and Add page reserve pending before edit preparation, timers or engine admission',async()=>{
 for(const arrange of [false,true]) {
  const {model}=setup();model.arrange=arrange;let prepare;
  model.edit(()=>new Promise(resolve=>prepare=resolve));
  assert.equal(model.busy,true);assert.equal(prepare,undefined);
  for(let i=0;i<10&&!prepare;i++)await Promise.resolve();assert.ok(prepare);
  model.edit({op:'add_sheet',at:2});assert.equal(model.busy,true);
  prepare({op:'move',strip:key('s1'),sheet:0,origin_mm:[15,50]});await model.settled();
  assert.equal(model.busy,false);assert.ok(model.pendingEvents.slice(0,-1).every(e=>e.value));
  assert.equal(model.pendingEvents.at(-1).result,model.result);
 }
});
test('app-wide undo and redo reserve pending in the invoking turn, before the history effect or replay runs',async()=>{
 let finish,paused=false,calls=0;
 const {app,model}=setup(async(base,input)=>{calls++;if(paused)await new Promise(resolve=>finish=resolve);return {plan:copy(base),pages:['confirmed'],dropped:[]};});
 model.edit({op:'lock',target:{strips:[key('s1')]},locked:true});await model.settled();
 const stop=model.watchHistory();
 try {
  flushSync();await model.settled();
  for(const action of ['undo','redo']) {
   paused=true;finish=undefined;const before=calls;
   app[action]();assert.equal(model.busy,true,'history callback precedes the Svelte effect');assert.equal(calls,before);
   flushSync();for(let n=0;n<20&&!finish;n++)await Promise.resolve();assert.ok(finish);
   assert.equal(model.busy,true);finish();await model.settled();assert.equal(model.busy,false);
   assert.equal(model.pendingEvents.at(-1).result,model.result);
  }
 }finally{stop();}
});
test('a completed edit stays pending until the matching sharp editor frame is installed',async()=>{
 const {model}=setup();model.edit({op:'move',strip:key('s1'),sheet:0,origin_mm:[15,50]});
 model.ready(false);await model.settled();assert.equal(model.busy,true);
 assert.equal(model.pendingEvents.some(e=>!e.value),false);
 model.ready(true);assert.equal(model.busy,false);assert.equal(model.pendingEvents.at(-1).result,model.result);
});

test('38 successive edits keep the real transaction and save path below 250 ms with a stub pixel renderer', async t => {
  const {app,model}=setup();
  // Match the browser's 38 four-corner grains and one registered spot. setup's
  // general sync stress fixture has 150 256-vertex grains and 500 spots.
  app.grains={a:app.grains.a.slice(0,38).map(g=>{const [x,y,r,b]=g.bbox_um;return {...g,polygon_um:[[x,y],[r,y],[r,b],[x,b]]};})};
  app.spots=app.spots.slice(0,1);app.clearHistory();
  assert.equal(app.grains.a.length,38);assert.equal(app.spots.length,1);
  const started=performance.now();
  for(let i=1;i<=38;i++) {
    model.edit({op:'move',strip:key('s1'),sheet:0,origin_mm:[10+i/10,50]});
    await model.settled();
    assert.equal(app.error,'');assert.equal(model.refused.length,0,model.message);
    assert.equal(app.project.print_sheets.edits.length,i);
    assert.deepEqual(model.result.plan.strips[0].origin_mm,[10+i/10,50]);
  }
  const ms=performance.now()-started;
  t.diagnostic(`38 transaction/save edits: ${ms.toFixed(2)} ms (pixel renderer stubbed; real wasm fit/replay timed separately)`);
  assert.ok(ms<250*slower,`38 transaction/save edits took ${ms.toFixed(2)} ms`);
});

test('queued drag and nudges persist, reopen at 17.5 degrees / scale 8 and undo one action', async () => {
  const {app,model}=setup();model.arrange=true;
  model.edit({op:'arrange'});await model.settled();
  const piece={strip:key('s1'),sheet:0,origin_mm:[20,80],scale:0.5,rotation_deg:17.5};
  model.edit({op:'transform',pieces:[piece]});
  // Both key events arrive before the drag render completes. Use the latest
  // rendered origin at execution time, rather than the origin at keydown.
  const previousDocument=globalThis.document;globalThis.document={querySelector:()=>null};
  try { model.key(event('ArrowDown',{target:target('button')}));model.key(event('ArrowDown',{shiftKey:true,target:target('button')}));await model.settled(); }
  finally {globalThis.document=previousDocument;}
  assert.equal(app.error,'');assert.deepEqual(model.result.plan.strips[0].origin_mm,[20,91]);
  const saved=copy(app.project.print_sheets);assert.equal(saved.edits.length,4);assert.equal(saved.version,2);
  assert.equal(saved.edits.at(-1).pieces[0].rotation_deg,17.5);
  assert.equal(4/saved.edits.at(-1).pieces[0].scale,8);
  model.undo();await model.settled();assert.deepEqual(model.result.plan.strips[0].origin_mm,[20,81]);assert.equal(model.stale,false);
  model.redo();await model.settled();assert.deepEqual(copy(app.project.print_sheets),saved);assert.equal(model.stale,false);
});

test('strip nudges after registration stay exact; only repeated equal nudges share an undo step', async () => {
  const {app,model}=setup(), p=plan(), page=createPage(p,(...args)=>model.edit(...args),'bands');
  page.itemKey(event(' '),p.strips[0]);page.itemKey(event('Escape'),p.strips[0]);model.view=page;
  model.edit({op:'move',strip:key('s1'),sheet:0,origin_mm:[20,50]});await model.settled();
  const previousDocument=globalThis.document;globalThis.document={querySelector:()=>null};
  try {
    model.key(event('ArrowRight',{target:target('button')}));
    model.key(event('ArrowRight',{target:target('button')}));await model.settled();
    assert.deepEqual(model.result.plan.strips[0].origin_mm,[21,50]);
    model.key(event('ArrowRight',{shiftKey:true,target:target('button')}));await model.settled();
  } finally {globalThis.document=previousDocument;}
  assert.equal(app.error,'');assert.deepEqual(model.result.plan.strips[0].origin_mm,[26,50]);
  model.undo();await model.settled();assert.deepEqual(model.result.plan.strips[0].origin_mm,[21,50]);
  model.undo();await model.settled();assert.deepEqual(model.result.plan.strips[0].origin_mm,[20,50]);
});

test('refused drops publish the reason without changing saves or undo; next action clears the notice', async () => {
  const {app,model}=setup(async (p,input)=>({plan:p,pages:['1','2'],dropped:(input.edits ?? input).at(-1)?.op==='move'?[{index:(input.edits ?? input).length-1,reason:'no room on sheet 1'}]:[]}));
  model.edit({op:'crop',band:key('s1'),mosaic_rect_um:[0,0,100,80]});await model.settled();
  const before=copy(app.project.print_sheets);
  model.edit({op:'move',strip:key('s1'),sheet:0});await model.settled();
  assert.deepEqual(model.notices,['no room on sheet 1']);assert.equal(model.refused.length,1);
  assert.deepEqual(copy(app.project.print_sheets),before);assert.equal(model.edits.length,1);
  model.edit({op:'scale_sample',sample:'A',um_per_mm:5});await model.settled();assert.equal(model.refused.length,0);
  model.undo();await model.settled();assert.deepEqual(copy(app.project.print_sheets),before);
});

test('each placement, crop/scale, lock/rerun and sample reorder remains an independent saved undo step', async () => {
  const {app,model}=setup();
  const actions=[
    {op:'place',strip:key('s1'),sheet:0,row:1,index:0},{op:'place',strip:key('s1'),sheet:1,row:0,index:0},
    {op:'crop',band:key('s1'),mosaic_rect_um:[0,0,100,80]},{op:'scale_sample',sample:'A',um_per_mm:5},
    {op:'lock',target:{strips:[key('s1')]},locked:true},{op:'rerun'},
    {op:'order_samples',samples:['B','A']},{op:'order_samples',samples:['A','B']},
  ];
  for(const action of actions) {
    const before=app.project.print_sheets?copy(app.project.print_sheets):null;
    model.edit(action);await model.settled();assert.equal(app.error,'');
    const after=copy(app.project.print_sheets);assert.equal(after.edits.length,(before?.edits.length??0)+1);assert.deepEqual(after.edits.at(-1),action);
    model.undo();await model.settled();assert.deepEqual(app.project.print_sheets?copy(app.project.print_sheets):null,before);
    model.redo();await model.settled();assert.deepEqual(copy(app.project.print_sheets),after);
  }
});

test('pointer thumbnail hit and keyboard PageDown produce sheet 1; locks and Escape refuse without emitting', t => {
  const commands=[],p=plan(),page=createPage(p,(...args)=>commands.push(copy(args)));
  const stripTarget={closest:s=>s==='[data-strip]'?{getAttribute:()=>JSON.stringify(['a','s1',0])}:s==='[data-grain]'?{getAttribute:()=> 'g1'}:null,getAttribute:()=>null};
  const previousDocument=globalThis.document;
  globalThis.document={elementFromPoint:()=>({closest:()=>({getAttribute:()=> '1'})})};
  t.after(()=>globalThis.document=previousDocument);
  const point=(x,y)=>({x:x*6,y:y*6,ev:{target:stripTarget,clientX:x,clientY:y,type:'pointerup'}});
  assert.equal(page.press(point(12,55)),true);page.update(point(1,100));page.release(point(1,100));
  assert.deepEqual(commands.at(-1)[0][0].to,{sheet:1});assert.equal(commands.at(-1)[1],1);
  commands.length=0;
  page.itemKey(event(' '),p.strips[0],{id:'g1'});page.itemKey(event('PageDown'),p.strips[0]);page.itemKey(event('Enter'),p.strips[0]);
  assert.deepEqual(commands[0][0][0].to,{sheet:1});
  commands.length=0;p.locked_sheets=[1];
  page.itemKey(event(' '),p.strips[0],{id:'g1'});page.itemKey(event('PageDown'),p.strips[0]);page.itemKey(event('Enter'),p.strips[0]);
  assert.equal(commands.length,0);assert.equal(page.message,'Sheet is locked');
  page.itemKey(event('Escape'),p.strips[0]);assert.match(page.message,/cancelled/);
  delete p.locked_sheets;
  const bands=createPage(p,(...args)=>commands.push(copy(args)),'bands');
  assert.equal(bands.press(point(12,55)),true);bands.release(point(1,100));
  assert.deepEqual(commands.at(-1)[0],{op:'move',strip:key('s1'),sheet:1},'thumbnail placement lets the engine find free space');
});

test('sample Alt+Down reaches the real local handler without a layout nudge', async () => {
  const commands=[],samples=createSamples([{name:'A'},{name:'B'}],names=>commands.push(names));
  await samples.key(event('ArrowDown',{altKey:true}),0);assert.deepEqual(commands,[['B','A']]);
  samples.samples=[{name:'B'},{name:'A'}];
  await samples.key(event('ArrowDown',{altKey:true}),0);assert.deepEqual(commands,[['B','A'],['A','B']]);
});

test('sample pointer reordering distinguishes before and after insertion slots', async t => {
  const previousDocument=globalThis.document, body={};globalThis.document={activeElement:body,body};
  t.after(()=>globalThis.document=previousDocument);
  const commands=[],samples=createSamples([{name:'A'},{name:'B'}],names=>commands.push(names));
  const drag=y=>({preventDefault(){},clientY:y,currentTarget:{getBoundingClientRect:()=>({top:100,height:40})}});
  samples.start(drag(0),0);samples.over(drag(119),1);samples.drop(drag(119));
  assert.deepEqual(commands,[],'the before-slot of B already contains A');
  samples.start(drag(0),0);samples.over(drag(139),1);samples.drop(drag(139));
  await Promise.resolve();assert.deepEqual(commands,[['B','A']]);
});

// Exercise the same wasm shipped to the browser with entirely generated pixels
// and grains. No server, DOM, saved bundle or browser process is involved.
function engineFixture(count = 30, scale = count === 38 ? 2 : 4, planner_version = 0) {
  const project = { schema_version: 1, uuid: '10000000-0000-4000-8000-000000000001', name: 'Synthetic', created: '',
    package: { name: 'Synthetic', path: '', reader: 'synthetic' }, areas: [{ uuid: '30000000-0000-4000-8000-000000000001', id: 'a', name: 'A1', sample: 'A1', pixel_size_nm: 1000, stage_sign: [1,1], tiles: [] }] };
  const gs = { a: Array.from({ length: count }, (_, i) => {
    const x = count === 38 ? 100 + i % 19 * 35 : 160 + i % 5 * 200;
    const y = count === 38 ? 160 + Math.floor(i / 19) * 800 : 160 + Math.floor(i / 5) % 2 * 180 + Math.floor(i / 10) * 800;
    const w = count === 38 ? 20 : 80, h = count === 38 ? 40 : 80;
    return { id: `40000000-0000-4000-8000-${String(i + 1).padStart(12,'0')}`, number: i + 1, label: `A-${i + 1}`, sample: 'A1', bbox_um: [x,y,x+w,y+h], polygon_um: [[x,y],[x+w,y],[x+w,y+h],[x,y+h]], centroid_um: [x+w/2,y+h/2], area_um2:w*h, eq_diameter_um:count===38?32:90, major_um:h, minor_um:w, orientation_deg:0, mean_intensity:.6, manual:true, scale_bar_um:20 };
  }) };
  const session = new Session('Synthetic'); session.load_project(JSON.stringify(project));
  session.load_bundle_area('a',1600,2400,new Uint8Array(1600*2400).fill(110));
  const params = { planner_version, paper:'tabloid',landscape:true,um_per_mm:scale,packing:'lines',min_grain_um:0,enhance:{denoise:false,sharpen:false} };
  const base = JSON.parse(session.print_sheets(JSON.stringify(params),JSON.stringify(gs),'{}')).plan;
  const render = async (incoming, input) => JSON.parse(session.print_plan_render(JSON.stringify(incoming),JSON.stringify(input),JSON.stringify(gs),'{}'));
  const replay = (edits, current=base) => render(base, makePrintEdits(base,edits,current,[],true));
  return { session, base, gs, render, replay };
}

test('merged engine: successive placements, locks, page CRUD and history have exact live and saved lists', async t => {
  const f=engineFixture();t.after(()=>f.session.free());
  const {app}=setup();app.grains=f.gs;
  const model=createEditor(app,f.base,f.render), strip=f.base.strips[0].key;
  const actions=[
    {op:'place',strip,sheet:0,row:1,index:0}, {op:'place',strip,sheet:1,row:0,index:0},
    {op:'add_sheet',at:1}, {op:'move_sheet',from:1,to:0},
    {op:'lock',target:{sheet:0},locked:true}, {op:'rerun'},
  ];
  for(const action of actions) {
    const before=app.project.print_sheets?copy(app.project.print_sheets):null;
    model.edit(action);await model.settled();assert.equal(app.error,'');assert.equal(model.refused.length,0,model.message);
    const after=copy(app.project.print_sheets);assert.equal(after.edits.length,(before?.edits.length??0)+1);
    assert.deepEqual(copy(model.edits),after.edits);assert.ok(after.base_plan);
    model.undo();await model.settled();assert.deepEqual(app.project.print_sheets?copy(app.project.print_sheets):null,before);
    model.redo();await model.settled();assert.deepEqual(copy(app.project.print_sheets),after);assert.deepEqual(copy(model.edits),after.edits);
    if(action.op==='add_sheet') assert.equal(model.page,1,'redo returns to the restored empty page');
  }
});

test('merged engine: moving the sole band back retains an empty page and its removal offer', async t => {
  const f=engineFixture();t.after(()=>f.session.free());const sheet=f.base.sheet_bodies.length,strip=f.base.strips[0].key;
  const move={op:'place',strip,sheet,row:0,index:0};const moved=await f.replay([move]);
  assert.equal(moved.dropped?.length??0,0);assert.equal(moved.plan.sheet_bodies.length,sheet+1);
  const back={op:'place',strip,sheet:sheet-1,row:0,index:0};const r=await f.replay([move,back],moved.plan);
  assert.equal(r.dropped?.length??0,0);assert.ok(emptyPages(r.plan).includes(sheet));
  assert.equal(historyPage(moved.plan,[move],0),sheet,'redo follows the moved band, so PageUp moves that band back');
  const removed=await f.replay([move,back,{op:'remove_sheet',sheet}],r.plan);
  assert.equal(removed.dropped?.length??0,0);assert.equal(removed.plan.sheet_bodies.length,sheet);
});

for (const planner of [0,2,3]) test(`planner ${planner}: saved base geometry keeps three later grains unplaced on locked pages`, async t => {
  const f=engineFixture(30,4,planner);t.after(()=>f.session.free());const strip=f.base.strips[0].key;
  const edits=[{op:'scale_section',strips:[strip],um_per_mm:5},...f.base.sheet_bodies.map((_,sheet)=>({op:'lock',target:{sheet},locked:true}))];
  const before=await f.replay(edits);assert.equal(before.dropped?.length??0,0);
  const saved=makePrintEdits(f.base,edits,before.plan,[],true);assert.ok(saved.base_plan);
  for(let i=0;i<3;i++) f.gs.a.push({...copy(f.gs.a[0]),id:`40000000-0000-4000-8000-${String(100+i).padStart(12,'0')}`,number:100+i,bbox_um:[1200,2100+i*90,1280,2180+i*90],polygon_um:[[1200,2100+i*90],[1280,2100+i*90],[1280,2180+i*90],[1200,2180+i*90]],centroid_um:[1240,2140+i*90]});
  const incoming=JSON.parse(f.session.print_sheets(JSON.stringify(f.base.params),JSON.stringify(f.gs),'{}')).plan;
  const reopened=await f.render(incoming,saved);
  assert.equal(reopened.dropped?.length??0,0);assert.equal(reopened.plan.unplaced.length,3);assert.ok(reopened.plan.unplaced.every(g=>g.reason==='new'));
  assert.deepEqual(reopened.registration.bands.filter(b=>b.sheet===1),before.registration.bands.filter(b=>b.sheet===1));
  const placed=await f.render(incoming,makePrintEdits(incoming,[...edits,{op:'move_grains',area:'a',grains:reopened.plan.unplaced.map(g=>g.grain),to:{sheet:reopened.plan.sheet_bodies.length}}],reopened.plan,saved.anchors,true));
  assert.equal(placed.dropped?.length??0,0);assert.equal(placed.plan.unplaced?.length??0,0);
  f.gs.a[0].bbox_um=[0,0,1600,2400];f.gs.a[0].polygon_um=[[0,0],[1600,0],[1600,2400],[0,2400]];
  const changed=JSON.parse(f.session.print_sheets(JSON.stringify(f.base.params),JSON.stringify(f.gs),'{}')).plan;
  const outlined=await f.render(changed,saved);assert.equal(outlined.dropped?.length??0,0);
  assert.ok(outlined.problems.some(p=>p.kind==='grain_cut'));
  const geometry=bands=>bands.map(({sheet,row,area,sample,mosaic_rect_um,sheet_rect_mm,transform,paper_to_mount})=>({sheet,row,area,sample,mosaic_rect_um,sheet_rect_mm,transform,paper_to_mount}));
  assert.deepEqual(geometry(outlined.registration.bands.filter(b=>b.sheet===1)),geometry(before.registration.bands.filter(b=>b.sheet===1)));
});

test('merged engine: multi-band nudges preserve section geometry; thumbnail groups remain atomic', async t => {
  const f=engineFixture();t.after(()=>f.session.free());const keys=f.base.strips.slice(0,2).map(s=>s.key);
  const nudges=moveBandSelection(f.base,keys,[.5,0]);const moved=await f.replay(nudges);
  assert.equal(moved.dropped?.length??0,0,JSON.stringify(moved.dropped));
  for(let i=0;i<2;i++) {assert.ok(!moved.plan.strips[i].transform);assert.equal(moved.plan.strips[i].origin_mm[0],f.base.strips[i].origin_mm[0]+.5);}
  const previousDocument=globalThis.document;globalThis.document={elementFromPoint:()=>null};t.after(()=>globalThis.document=previousDocument);
  const commands=[],p=createPage(f.base,(...args)=>commands.push(copy(args)),'bands');
  p.itemKey(event(' '),f.base.strips[0]);p.itemKey(event('Escape'),f.base.strips[0]);
  // Select the next band additively through the real pointer handler.
  const point=(s,extra={})=>({x:s.origin_mm[0]*6,y:s.origin_mm[1]*6,ev:{target:{getAttribute:()=>null,closest:q=>q==='[data-strip]'?{getAttribute:()=>JSON.stringify([s.key.area,s.key.grains_hash,s.key.split])}:null},clientX:10,clientY:10,type:'pointerup',...extra}});
  p.press(point(f.base.strips[1],{shiftKey:true}));p.release(point(f.base.strips[1]));
  p.nudgeSelection([1,0]);assert.equal(commands.at(-1)[0][0].pieces.length,2);
  const target=f.base.sheet_bodies.length, add={op:'add_sheet',at:target};
  const {app}=setup();app.grains=f.gs;const model=createEditor(app,f.base,f.render);
  model.edit(add,target);await model.settled();const before=copy(app.project.print_sheets);
  const current=model.result.plan, members=current.strips.slice(0,2);
  const page=createPage(current,(...args)=>model.edit(...args),'bands');
  page.press(point(members[0]));page.release(point(members[0]));
  page.press(point(members[1],{shiftKey:true}));page.release(point(members[1]));
  globalThis.document={elementFromPoint:()=>({closest:()=>({getAttribute:()=>String(target)})})};
  page.press(point(members[0]));
  page.release({...point(members[0]),x:0,y:100,ev:{...point(members[0]).ev,clientX:50,clientY:100}});
  await model.settled();assert.equal(model.refused.length,0,model.message);
  assert.equal(model.edits.at(-1).op,'transform');assert.equal(model.edits.at(-1).pieces.length,2);
  assert.ok(model.result.plan.strips.slice(0,2).every(s=>s.sheet===target));
  const saved=copy(app.project.print_sheets);model.undo();await model.settled();assert.deepEqual(copy(app.project.print_sheets),before);
  model.redo();await model.settled();assert.deepEqual(copy(app.project.print_sheets),saved);
  const grainPage=createPage(model.result.plan,(...args)=>model.edit(...args),'grains',target);
  const owner=model.result.plan.strips.find(s=>s.sheet===target), ids=owner.bands[0].grains.slice(0,2);
  const grainPoint=(id,extra={})=>{const p=point(owner,extra);p.ev.target={getAttribute:()=>null,closest:q=>q==='[data-strip]'?{getAttribute:()=>JSON.stringify([owner.key.area,owner.key.grains_hash,owner.key.split])}:q==='[data-grain]'?{getAttribute:()=>id}:null};return p;};
  grainPage.press(grainPoint(ids[0]));grainPage.release(grainPoint(ids[0]));
  grainPage.press(grainPoint(ids[1],{metaKey:true}));grainPage.release(grainPoint(ids[1]));
  globalThis.document={elementFromPoint:()=>({closest:()=>({getAttribute:()=> '0'})})};
  grainPage.press(grainPoint(ids[0]));grainPage.release({...grainPoint(ids[0]),x:0,y:100,ev:{...grainPoint(ids[0]).ev,clientX:50,clientY:100}});
  await model.settled();assert.equal(model.refused.length,0,model.message);
  const placed=copy(app.project.print_sheets), op=placed.edits.at(-1);assert.equal(op.op,'move_grains');assert.deepEqual([...op.grains].sort(),[...ids].sort());assert.deepEqual(op.to,{sheet:0});
  model.undo();await model.settled();assert.deepEqual(copy(app.project.print_sheets),saved);
  model.redo();await model.settled();assert.deepEqual(copy(app.project.print_sheets),placed);
});

test('merged engine: 38 grains form equal full-width bands of 19 with a 9 mm gap and survive replay', async t => {
  const f=engineFixture(38);t.after(()=>f.session.free());assert.equal(f.base.strips.length,2);
  const started=performance.now();
  const {app}=setup();app.grains=f.gs;
  const model=createEditor(app,f.base,f.render);model.fitBands(f.base.strips.map(s=>s.key),9,0);await model.settled();
  assert.equal(app.error,'');assert.equal(model.refused.length,0,model.message);
  const actions=copy(model.edits);assert.equal(actions.length,4);
  const result=model.result;assert.equal(result.dropped?.length??0,0,JSON.stringify(result.dropped));
  assert.deepEqual(result.problems??[],[], JSON.stringify({body:result.plan.sheet_bodies,blocks:result.registration.strip_blocks,actions}));
  const blocks=result.registration.strip_blocks.map(b=>b.rect_mm).sort((a,b)=>a[1]-b[1]);
  const body=result.plan.sheet_bodies[0].body_rect_mm;
  for(const b of blocks) assert.ok(Math.abs(b[2]-b[0]-(body[2]-body[0]))<1e-7,JSON.stringify({blocks,body,strips:result.plan.strips.map(s=>({size:s.size_mm,transform:s.transform,origin:s.origin_mm})),actions}));
  assert.ok(Math.abs(blocks[1][1]-blocks[0][3]-9)<1e-7,JSON.stringify(blocks));
  assert.deepEqual(result.registration.bands.map(b=>b.grains.length),[19,19]);
  const saved=makePrintEdits(f.base,actions,result.plan,[],true), reopened=await f.render(f.base,saved);
  assert.deepEqual(reopened.registration.bands,result.registration.bands);assert.equal(reopened.stats.grains,38);
  model.undo();await model.settled();assert.equal(app.project.print_sheets,undefined);
  model.redo();await model.settled();assert.deepEqual(model.result.registration.bands,result.registration.bands);
  const ms=performance.now()-started;
  t.diagnostic(`38-grain edit path: full-width fit, saved replay, undo and redo in ${ms.toFixed(1)} ms`);
  assert.ok(ms<20000*slower,`38-grain edit/render/replay path took ${ms.toFixed(1)} ms (limit ${20000*slower} ms)`);
});


test('both reset entry points open the Back to automatic dialog with Cancel and Drop edits', async () => {
  const controls=readFileSync(new URL('../components/StripControls.svelte',import.meta.url),'utf8');
  let opened=0;
  const confirm=section(controls,'  export function confirmAutomatic()', '  const plan').replace('export function','function');
  const open=new Function('dialog',confirm+'; return confirmAutomatic;')({showModal:()=>opened++});
  const route=section(editor,'  export function confirmAutomatic()', '  let disposed').replace('export function','function');
  const fromEditor=new Function('stripControls',route+'; return confirmAutomatic;')({confirmAutomatic:open});
  open();fromEditor();assert.equal(opened,2);
  const markup=section(controls,'<dialog bind:this={dialog}', '</dialog>')+'</dialog>';
  const server=compile('<script>let dialog;let count=3,lockedRows=1,lockedSheets=0;const automatic=()=>{};</script>'+markup,{generate:'server',filename:'reset-dialog.svelte'}).js.code
    .replaceAll('"svelte/internal/server"',JSON.stringify(import.meta.resolve('svelte/internal/server')))
    .replaceAll("'svelte/internal/server'",JSON.stringify(import.meta.resolve('svelte/internal/server')));
  const {default:Dialog}=await import(`data:text/javascript;base64,${Buffer.from(server).toString('base64')}`);
  const {body}=renderServer(Dialog);
  assert.match(body,/<dialog[^>]*aria-label="Back to automatic"/);
  assert.match(body,/<button[^>]*autofocus[^>]*>Cancel<\/button>/);
  assert.match(body,/<button[^>]*>Drop edits<\/button>/);
  assert.match(body,/Drop all 3 edits/);assert.match(body,/1 locks/);
});


test('full-width fitting includes break marks and cascades rows that cannot share a page', async t => {
  const f=engineFixture(38,4);t.after(()=>f.session.free());
  const actions=await measuredFullWidthBands(f.base,f.base.strips.map(s=>s.key),9,ops=>f.replay(ops));
  const r=await f.replay(actions);assert.equal(r.dropped?.length??0,0);
  const blocks=r.registration.strip_blocks.map(b=>b.rect_mm).sort((a,b)=>a[1]-b[1]), body=r.plan.sheet_bodies[0].body_rect_mm;
  for(const b of blocks) assert.ok(Math.abs(b[2]-b[0]-(body[2]-body[0]))<1e-7);
  assert.equal(new Set(r.plan.strips.map(s=>s.sheet)).size,2,'the complete blocks exceed one page height');
  assert.equal(r.stats.grains,38);assert.equal(r.stats.bands_outside_body,0);
});

for (const planner of [0,2,3]) test(`planner ${planner}: pointer row placement then keyboard slot produces two saved edits`, async t => {
  const f=engineFixture(30,4,planner);t.after(()=>f.session.free());const {app}=setup();app.grains=f.gs;
  const model=createEditor(app,f.base,f.render);
  const previousDocument=globalThis.document;globalThis.document={elementFromPoint:()=>null};t.after(()=>globalThis.document=previousDocument);
  const point=(s,x,y)=>({x:x*6,y:y*6,ev:{target:{getAttribute:()=>null,closest:q=>q==='[data-strip]'?{getAttribute:()=>JSON.stringify([s.key.area,s.key.grains_hash,s.key.split])}:null},clientX:x*6,clientY:y*6,type:'pointerup'}});
  let p=createPage(f.base,(...args)=>model.edit(...args),'bands');
  const a=f.base.strips[0],b=f.base.strips[1];
  p.press(point(a,a.origin_mm[0]+a.size_mm[0]/2,a.origin_mm[1]+2));
  p.release(point(a,b.origin_mm[0]+b.size_mm[0]/2,b.origin_mm[1]+2));
  await model.settled();assert.equal(model.refused.length,0,model.message);assert.equal(model.edits.length,1);
  const current=model.result.plan;p=createPage(current,(...args)=>model.edit(...args),'bands');
  p.itemKey(event(' '),current.strips[0]);p.itemKey(event('ArrowRight'),current.strips[0]);p.itemKey(event('Enter'),current.strips[0]);
  await model.settled();assert.equal(model.refused.length,0,model.message);assert.equal(model.edits.length,2);
  const saved=copy(app.project.print_sheets);model.undo();await model.settled();assert.equal(model.edits.length,1);
  model.redo();await model.settled();assert.deepEqual(copy(app.project.print_sheets),saved);
});

for (const planner of [2,3]) test(`planner ${planner}: lock/rerun and full-width output retain valid geometry`, async t => {
  const f=engineFixture(38,2,planner);t.after(()=>f.session.free());const {app}=setup();app.grains=f.gs;
  const model=createEditor(app,f.base,f.render), before=copy(f.base.strips[0]);
  model.edit({op:'lock',target:{strips:[before.key]},locked:true});await model.settled();
  assert.deepEqual(copy(model.result.plan.strips[0]),{...before,locked:true});
  model.edit({op:'rerun'});await model.settled();assert.equal(model.refused.length,0,model.message);
  assert.deepEqual(copy(model.result.plan.strips.find(s=>s.key.grains_hash===before.key.grains_hash)),{...before,locked:true});
  const fresh=createEditor(app,f.base,f.render);app.project.print_sheets=undefined;app.clearHistory();
  fresh.fitBands(f.base.strips.map(s=>s.key),9,0);await fresh.settled();
  assert.equal(fresh.refused.length,0,fresh.message);assert.deepEqual(fresh.result.problems??[],[]);
  const blocks=fresh.result.registration.strip_blocks.map(b=>b.rect_mm).sort((a,b)=>a[1]-b[1]),body=fresh.result.plan.sheet_bodies[0].body_rect_mm;
  for(const b of blocks) assert.ok(Math.abs(b[2]-b[0]-(body[2]-body[0]))<1e-7);
  assert.ok(Math.abs(blocks[1][1]-blocks[0][3]-9)<1e-7);assert.equal(fresh.result.stats.grains,38);
});

test('real drag handlers publish a painted guide with positive dimensions and Alt removes it', t => {
  const f=engineFixture();t.after(()=>f.session.free());const s=f.base.strips[0];
  const previousDocument=globalThis.document;globalThis.document={elementFromPoint:()=>null};t.after(()=>globalThis.document=previousDocument);
  const p=createPage(f.base,()=>{},'bands',0,true);
  const point=(dx,dy,altKey=false)=>({x:(s.origin_mm[0]+dx)*6,y:(s.origin_mm[1]+dy)*6,ev:{target:{getAttribute:()=>null,closest:q=>q==='[data-strip]'?{getAttribute:()=>JSON.stringify([s.key.area,s.key.grains_hash,s.key.split])}:null},clientX:dx*6,clientY:dy*6,type:'pointermove',altKey}});
  p.press(point(8,2));p.update(point(8.2,8));assert.ok(p.drag.guides.length>0);
  const markup=section(pageSource,'        {#each drag?.guides','        {#if dropSlot');
  assert.match(markup,/<rect data-testid="alignment-guide"/);assert.match(markup,/width=\{guide.axis === 0 \? 0.35/);assert.match(markup,/height=\{guide.axis === 1 \? 0.35/);
  p.update(point(8.2,8,true));assert.deepEqual(copy(p.drag.guides),[]);
});

test('v3 edits, paper brightness and sample details survive layout undo, draft and core refresh', async t => {
  const {draftPrintRecipe,keepDraftPrintRecipe}=await import('./drafts.ts');
  const {keepPrintEdits}=await import('./strip-edit.ts');
  const f=engineFixture(30,4,2);t.after(()=>f.session.free());const {app}=setup();app.grains=f.gs;
  app.project.sample_metadata={A1:{lab_number:'SYN-001',mineral:'Synthetic'}};
  app.project.print_settings={paper_brightness:{enabled:true,gamma:1.6}};
  const details=copy(app.project.sample_metadata),settings=copy(app.project.print_settings);
  const model=createEditor(app,f.base,f.render);
  model.edit({op:'scale_section',strips:[f.base.strips[0].key],um_per_mm:5});await model.settled();
  const saved=copy(app.project.print_sheets);assert.equal(saved.version,3);assert.ok(saved.base_plan);
  model.undo();await model.settled();assert.equal(app.project.print_sheets,undefined);
  assert.deepEqual(copy(app.project.sample_metadata),details);assert.deepEqual(copy(app.project.print_settings),settings);
  model.redo();await model.settled();assert.deepEqual(copy(app.project.print_sheets),saved);
  const project=copy(app.project), draft={uuid:project.uuid,...draftPrintRecipe(project,{uuid:project.uuid})};
  const reopened=keepDraftPrintRecipe({...project,print_sheets:undefined,sample_metadata:undefined,print_settings:undefined},JSON.parse(JSON.stringify(draft)));
  const refreshed=keepPrintEdits({...project,print_sheets:undefined,sample_metadata:undefined,print_settings:undefined},reopened);
  assert.deepEqual(refreshed.print_sheets,saved);assert.deepEqual(refreshed.sample_metadata,details);assert.deepEqual(refreshed.print_settings,settings);
});

for(const planner of [0,2,3]) test(`planner ${planner}: section handler and wasm draw mixed scale bars with physical lengths`, async t => {
  const f=engineFixture(38,4,planner);t.after(()=>f.session.free());const {app}=setup();app.grains=f.gs;
  const model=createEditor(app,f.base,f.render);
  model.edit({op:'scale_section',strips:[f.base.strips[0].key],um_per_mm:5});await model.settled();
  assert.equal(model.refused.length,0,model.message);
  const r=model.result, bands=r.registration.bands.filter(b=>b.sheet===1), svg=r.pages[0];
  const bars=planner ? [...svg.matchAll(/<g data-scale-um="([\d.]+)"[^>]*><path d="M[-\d.]+ [-\d.]+ h([\d.]+)"/g)].map(m=>({label:+m[1],width:+m[2]}))
    : [...svg.matchAll(/<g stroke-linecap="butt"><path d="M([-\d.]+) [-\d.]+ H([-\d.]+)[\s\S]*?<text[^>]*>([\d.]+) µm<\/text><\/g>/g)].map(m=>({label:+m[3],width:Math.abs(+m[2]- +m[1])}));
  assert.equal(bars.length,bands.length);
  for(const [i,bar] of bars.entries()) {
    const k=bands[i].transform?.um_per_mm??4, multiplier=4/k;
    assert.ok(Math.abs(bar.width*multiplier-bar.label/k)<.01,JSON.stringify({bar,k}));
  }
  assert.ok(bands.some(b=>b.transform?.um_per_mm===5));
  if(planner) {
    model.edit({op:'scale_section',strips:[f.base.strips[0].key],um_per_mm:null});await model.settled();
    assert.equal(model.result.pages[0].match(/data-scale-um=/g)?.length,1);
  }
});

for(const planner of [2,3]) test(`planner ${planner}: empty v3 edit list preserves wasm registration and SVG pixels exactly`, async t => {
  const f=engineFixture(38,2,planner);t.after(()=>f.session.free());
  const before=await f.render(f.base,[]), after=await f.render(f.base,makePrintEdits(f.base,[],f.base,[],true));
  assert.deepEqual(after.registration,before.registration);assert.deepEqual(after.pages,before.pages);
  assert.deepEqual(after.plan,before.plan);
});

// Reproduce browser failures using the exact generated browser project, real
// editor transaction handlers, and the shipped wasm, without a browser or port.
function browserEngine(t, scale=3, packing='packed', extraParams={}, registeredSpot=false) {
  const {project,pixels}=printBrowserFixture(),session=new Session('Browser fixture');t.after(()=>session.free());
  if (registeredSpot) {
    const g=project.grainatlas_ui.grains.a[0];
    project.grainatlas_ui.spots=[{id:'50000000-0000-4000-8000-000000000001',area_id:'a',name:'A-1-1',sample:'A1',grain_id:g.id,grain_number:g.number,
      n:1,x_um:g.centroid_um[0],y_um:g.centroid_um[1],x2_um:null,y2_um:null,diameter_um:15,kind:'spot',acquisition_id:'60000000-0000-4000-8000-000000000001',comment:'',created:'',created_by:''}];
  }
  session.load_project(JSON.stringify(project));session.load_bundle_area('a',1600,2400,pixels);
  const grains=project.grainatlas_ui.grains,params={planner_version:3,header:'compact',paper:'tabloid',landscape:true,packing,um_per_mm:scale,enhance:{denoise:false,sharpen:false},...extraParams};
  const initial=JSON.parse(session.print_sheets(JSON.stringify(params),JSON.stringify(grains),'{}'));
  const render=async(plan,input)=>JSON.parse(session.print_plan_render(JSON.stringify(plan),JSON.stringify(input),JSON.stringify(grains),'{}'));
  render.printTask=(id,action,page=0)=>session.print_task(id,action,page);
  return {session,project,pixels,grains,params,initial,render};
}
test('browser strip fixture: scale-section edits and replay retain the full PRINT fact in the page image',async t=>{
  const {separatePage}=await import('./page-items/adapter.ts');
  const f=browserEngine(t,3,'lines',{template:'strip'},true),{app}=setup();app.grains=f.grains;app.spots=copy(f.project.grainatlas_ui.spots);
  const original=copy(f.grains),base=f.initial.plan,strip=base.strips[0].key,model=createEditor(app,base,f.render);
  const sentence='Scales differ; see each scale bar';
  const check=result=>{
    assert.deepEqual([...new Set(result.registration.bands.filter(b=>b.sheet===1).map(b=>b.transform.um_per_mm))].sort(),[3,5]);
    const page=result.items[0],fact=page.items.find(i=>i.id==='fact.print.value');
    assert.equal(fact.resolved,sentence);assert.deepEqual(fact.lines.map(line=>line.text),[sentence]);
    assert.ok(result.pages[0].includes(sentence));
    const split=separatePage(result.pages[0],page);assert.equal(split.separated,true);
    assert.ok(split.background.includes(sentence),'the page image must retain the fact after decorations are separated');
    assert.match(split.background,/<desc>[\s\S]*Scales differ; see each scale bar[\s\S]*<\/desc>/);
    assert.ok(!split.background.includes('data-page-item='),'decorations still paint only once');
  };
  // The same keyboard corner handler, transaction, saved anchors and undo/redo
  // replay as layout-edit:350, followed by the explicit section scale of 5.
  createPage(model.result.plan,action=>model.edit(action),'bands').cornerKey(event('ArrowRight'),base.strips[0]);
  await model.settled();assert.equal(app.error,'');model.undo();await model.settled();model.redo();await model.settled();
  model.edit({op:'scale_section',strips:[strip],um_per_mm:5});await model.settled();
  assert.equal(app.error,'');assert.equal(model.refused.length,0,model.message);check(model.result);
  model.undo();await model.settled();model.redo();await model.settled();check(model.result);
  const saved=copy(app.project.print_sheets);assert.equal(saved.edits.at(-1).op,'scale_section');
  check(await f.render(base,saved));assert.deepEqual(f.grains,original);
});
test('browser compact fixture: two-page placement, target locks and populated removal preserve records and undo',async t=>{
  const f=browserEngine(t,3,'lines'),{app}=setup();app.grains=f.grains;
  const grain=f.grains.a[0];
  app.spots=[{id:'90000000-0000-4000-8000-000000000001',area_id:'a',sample:'A1',name:'Invented spot',n:1,grain_id:grain.id,grain_number:grain.number,x_um:grain.centroid_um[0],y_um:grain.centroid_um[1],diameter_um:15,acquisition_id:'synthetic-acquisition'}];
  const original=copy({grains:app.grains,spots:app.spots}),base=f.initial.plan;
  assert.equal(base.sheet_bodies.length,2);
  const model=createEditor(app,base,f.render),strip=base.strips[0].key;
  const apply=async action=>{model.edit(action);await model.settled();assert.equal(app.error,'');assert.equal(model.refused.length,0,model.message);};
  await apply({op:'scale_section',strips:[strip],um_per_mm:5});
  const svg=model.result.pages[0];assert.match(svg,/Scales differ; see each scale bar/);
  const bars=[],groups=[];
  for(const [tag] of svg.matchAll(/<g\b[^>]*>|<\/g>|<path\b[^>]*>/g)) {
    if(tag==='</g>') {groups.pop();continue;}
    if(tag.startsWith('<g')) {
      if(tag.endsWith('/>'))continue;
      const matrix=tag.match(/matrix\(([^)]+)\)/)?.[1].split(/[ ,]+/).map(Number);
      groups.push({scale:(groups.at(-1)?.scale??1)*(matrix?Math.hypot(matrix[0],matrix[1]):1),label:Number(tag.match(/data-scale-um="([\d.]+)"/)?.[1])});
    } else if(Number.isFinite(groups.at(-1)?.label)) {
      const width=tag.match(/d="M[-\d.]+ [-\d.]+ h([\d.]+)/);
      if(width)bars.push({label:groups.at(-1).label,length:+width[1]*groups.at(-1).scale});
    }
  }
  assert.equal(bars.length,2);
  for(const scale of [3,5])assert.ok(bars.some(b=>Math.abs(b.length-b.label/scale)<.05));
  model.undo();await model.settled();
  await apply({op:'place',strip,sheet:1,row:1,index:0});
  assert.equal(model.result.plan.strips.find(s=>sameKey(s.key,strip)).sheet,1);
  const moved=copy(app.project.print_sheets);model.undo();await model.settled();
  assert.deepEqual(model.result.registration.bands,f.initial.registration.bands);
  model.redo();await model.settled();assert.deepEqual(copy(app.project.print_sheets),moved);
  model.undo();await model.settled();
  await apply({op:'lock',target:{sheet:1},locked:true});
  const locked=copy(app.project.print_sheets);
  model.edit({op:'place',strip,sheet:1,row:1,index:0});await model.settled();
  assert.equal(model.refused.length,1);assert.deepEqual(copy(app.project.print_sheets),locked);
  model.undo();await model.settled();
  await apply({op:'remove_sheet',sheet:0,move_content:true});
  const ids=r=>r.registration.bands.flatMap(b=>b.grains.map(g=>g.id)).sort();
  assert.deepEqual(ids(model.result),ids(f.initial));
  assert.equal(new Set(ids(model.result)).size,30);
  assert.deepEqual(copy({grains:app.grains,spots:app.spots}),original);
  const removed=copy(app.project.print_sheets);model.undo();await model.settled();
  assert.deepEqual(model.result.registration.bands,f.initial.registration.bands);
  model.redo();await model.settled();assert.deepEqual(copy(app.project.print_sheets),removed);
});
for(const packing of ['lines','packed'])test(`browser ${packing} fixture: two pages, exact thumbnail move, refused drop restores export job`,async t=>{
  const f=browserEngine(t,3,packing),base=f.initial.plan;assert.equal(f.initial.pages.length,2);assert.equal(base.strips.filter(s=>s.sheet===0).length,2);
  const {app}=setup();app.grains=f.grains;const model=createEditor(app,base,f.render),strip=base.strips[0].key;
  model.edit({op:'move',strip,sheet:1});await model.settled();assert.equal(model.refused.length,0,model.message);
  assert.equal(model.result.plan.strips.find(s=>sameKey(s.key,strip)).sheet,1);assert.equal(model.edits.length,1);
  const saved=copy(app.project.print_sheets),before=model.result.registration;
  // Page 2 now contains two bands; returning the third there must be refused.
  model.edit({op:'move',strip:base.strips[1].key,sheet:1});await model.settled();
  assert.equal(model.refused.length,1);assert.deepEqual(copy(app.project.print_sheets),saved);assert.equal(model.edits.length,1);
  assert.deepEqual(model.result.registration,before);
  const job=model.result.job_id;
  for(let i=0;i<model.result.pages.length;i++)f.session.print_task(job,'quality',i);
  const exported=JSON.parse(new TextDecoder().decode(f.session.print_task(job,'full',0)));
  assert.deepEqual(exported.registration.bands,before.bands);
});
test('browser arrangement fixture: resize, right-angle glyph, saved 17.5-degree rotation, horizontal nudges',async t=>{
  const f=browserEngine(t),{app}=setup();app.grains=f.grains;
  const model=createEditor(app,f.initial.plan,f.render);model.arrange=true;
  model.edit({op:'arrange'});await model.settled();
  const transform=async(scale,rotation_deg)=>{const s=model.result.plan.strips[0];model.edit({op:'transform',pieces:[{...placement(s),scale:3/scale,rotation_deg}]});await model.settled();assert.equal(model.refused.length,0,model.message);};
  await transform(15,90);assert.match(model.result.pages[0],/data-orientation="90"/);assert.match(model.result.pages[0],/mount \+y/);
  assert.equal(model.result.registration.bands[0].transform.um_per_mm,15);
  await transform(8,17.5);assert.equal(model.result.registration.bands[0].transform.rotation_deg,17.5);
  const reopened=await f.render(f.initial.plan,copy(app.project.print_sheets));assert.deepEqual(reopened.registration.bands,model.result.registration.bands);
  // The strip-editor drag fixture first makes horizontal clearance explicitly.
  const other=createEditor(app,f.initial.plan,f.render);
  other.edit({op:'scale_section',strips:[f.initial.plan.strips[0].key],um_per_mm:6});await other.settled();
  const s=other.result.plan.strips[0],origin=s.origin_mm;
  other.edit({op:'move',strip:s.key,sheet:0,origin_mm:[origin[0]+10,origin[1]]});await other.settled();assert.equal(other.refused.length,0,other.message);
  assert.equal(other.result.plan.strips[0].origin_mm[0],origin[0]+10);
});
for(const packing of ['lines','packed'])test(`browser pinned ${packing} labels: decorations yield to fixed plates; clear drag stays clear`,async t=>{
  const f=browserEngine(t,4,packing),source=readFileSync(new URL('../../e2e/print-spots.spec.ts',import.meta.url),'utf8');
  const spots=Function('return '+source.slice(source.indexOf('const spots = ')+14,source.indexOf('test.beforeAll')).trim().replace(/;$/,''))();
  const base=f.initial.plan,options={size_mm:3,pins:{}},render=options=>f.render(spotDisplay(base,true,spots,options),[]);
  const before=await render(options),label=before.registration.spot_labels[0].labels[0];
  // Use the same physical gesture across the screen scales used by the spec.
  for(const px of [1.4,2,6]) {
    const pinned=pinLabel(options,label,[label.box_mm[0]-15/px,label.box_mm[1]+12/px]);
    const r=await render(pinned),report=r.registration.spot_labels[0],plate=report.labels.find(l=>l.pinned);
    assert.equal(report.counts.pinned,1);assert.equal(report.counts.pinned_overlapping,0);assert.equal(report.counts.still_overlapping,0);
    assert.deepEqual(plate.box_mm.slice(0,2),[label.box_mm[0]-15/px,label.box_mm[1]+12/px]);
  }
  const frame=before.registration.bands.find(b=>b.frame_rect_mm&&label.anchor_mm[0]>=b.frame_rect_mm[0]&&label.anchor_mm[0]<=b.frame_rect_mm[2]&&label.anchor_mm[1]>=b.frame_rect_mm[1]&&label.anchor_mm[1]<=b.frame_rect_mm[3]).frame_rect_mm;
  const boxes=[...before.pages[0].matchAll(/<g data-page-item="band\.[^"]+\.(?:scalebar|spotdot)"[^>]*><g data-annotation-box="([^"]+)"/g)].map(m=>m[1].split(' ').map(Number)).filter(b=>b[0]>=frame[0]&&b[1]>=frame[1]&&b[2]<=frame[2]&&b[3]<=frame[3]);
  assert.equal(boxes.length,2);
  // Marks now prefer the full band's bottom right, including black padding.
  // Pin over this label's own band; a foreign image is itself a hard obstacle.
  for(const box of boxes.slice(0,2)) {
    const nearest=[...before.registration.spot_labels[0].labels].sort((a,b)=>Math.hypot(a.anchor_mm[0]-box[0],a.anchor_mm[1]-box[1])-Math.hypot(b.anchor_mm[0]-box[0],b.anchor_mm[1]-box[1]))[0];
    const origin=[Math.floor(Math.min(box[0],base.paper_mm[0]-9-(nearest.box_mm[2]-nearest.box_mm[0]))),Math.floor(box[1])],r=await render(pinLabel(options,nearest,origin));
    const report=r.registration.spot_labels[0],plate=report.labels.find(l=>l.pinned);
    assert.deepEqual(plate.box_mm.slice(0,2),origin);assert.equal(report.counts.pinned_overlapping,0,JSON.stringify({box,plate}));
    assert.equal(r.pages[0].match(/data-scale-um=/g)?.length,1);
    for(const m of r.pages[0].matchAll(/data-annotation-box="([^"]+)"/g)) {
      const b=m[1].split(' ').map(Number),p=plate.box_mm;
      assert.ok(b[0]>=p[2]||b[2]<=p[0]||b[1]>=p[3]||b[3]<=p[1],'new decorations avoid the exact pinned plate');
    }
  }
});
test('browser adjusted gray: actual band and 1-pixel frame match editor LUT, including paper lift',async t=>{
  const f=browserEngine(t,4),tone={...f.project.areas[0].params.tone,exposure:-.75,contrast:35,extended_range:true};
  const editor=tone_lut(JSON.stringify(tone))[f.pixels[2200*1600+1400]];
  assert.equal(editor,22);
  const result=JSON.parse(f.session.print_sheets_with_edits(JSON.stringify(f.params),JSON.stringify(f.grains),JSON.stringify({a:tone}),''));
  const sample=svg=>{
    const images=[...svg.matchAll(/<image\b([^>]+)>/g)].map(m=>({attrs:m[1],data:decodeGray(Buffer.from(m[1].match(/base64,([^"]+)/)[1],'base64'))}));
    const frame=images.find(i=>i.attrs.includes('data-band-frame')),band=images.find(i=>!i.attrs.includes('data-band-frame')&&!i.attrs.includes('data-foreign-mask'));
    assert.equal(frame.data.length,1);assert.equal(frame.data[0],band.data[0]);return frame.data[0];
  };
  assert.equal(sample(result.pages[0]),editor);
  for(let i=0;i<result.pages.length;i++)f.session.print_task(result.job_id,'quality',i);
  const full=JSON.parse(new TextDecoder().decode(f.session.print_task(result.job_id,'full',0)));
  const svg=JSON.parse(paper_output(JSON.stringify(full.pages),JSON.stringify({enabled:true,gamma:1.25})))[0];
  assert.equal(sample(svg),Math.round(255*(editor/255)**(1/1.25)));
});

test('browser Arrange review: actual group resize changes 1-2-5 scale-bar labels',async t=>{
  const f=browserEngine(t),{app}=setup();app.grains=f.grains;
  const model=createEditor(app,f.initial.plan,f.render);model.arrange=true;
  model.edit({op:'arrange'});await model.settled();
  model.edit({op:'transform',pieces:[{...placement(model.result.plan.strips[0]),scale:3/8}]});await model.settled();
  const bars=()=>[...model.result.pages[0].matchAll(/data-scale-um="([^"]+)"/g)].map(m=>Number(m[1]));
  const before=bars();assert.equal(before.length,2);
  model.edit({op:'transform',pieces:groupScale(model.result.plan.strips.filter(s=>s.sheet===0),.35)});await model.settled();
  assert.equal(model.refused.length,0,model.message);assert.equal(bars().length,2);assert.notDeepEqual(bars(),before);
});

test('lazy editor transactions request the destination frame, including restored blank pages and undo/redo',async t=>{
  const f=engineFixture();t.after(()=>f.session.free());
  const calls=[];
  const render=async(incoming,input,grains,tone,page)=>{
    calls.push(page);
    return JSON.parse(f.session.print_plan_lazy(JSON.stringify(incoming),JSON.stringify(input),JSON.stringify(f.gs),'{}',page));
  };
  const {app}=setup();app.grains=f.gs;
  const model=createEditor(app,f.base,render,true),at=f.base.sheet_bodies.length;
  model.edit({op:'add_sheet',at},at);await model.settled();
  assert.equal(app.error,'');assert.equal(calls.at(-1),at);assert.equal(model.page,at);
  assert.ok(!model.result.pages[model.page].includes('data-print-deferred-sheet'));
  model.undo();await model.settled();
  assert.equal(app.error,'');assert.equal(Math.min(calls.at(-1),model.result.pages.length-1),f.base.sheet_bodies.length-1);assert.equal(model.page,f.base.sheet_bodies.length-1);
  assert.ok(!model.result.pages[model.page].includes('data-print-deferred-sheet'));
  model.redo();await model.settled();
  assert.equal(app.error,'');assert.equal(calls.at(-1),at);assert.equal(model.page,at);
  assert.ok(!model.result.pages[model.page].includes('data-print-deferred-sheet'));
  model.edit({op:'move_sheet',from:at,to:0},0);await model.settled();
  assert.equal(calls.at(-1),0);assert.equal(model.page,0);
  model.undo();await model.settled();assert.equal(calls.at(-1),at);assert.equal(model.page,at);
  assert.ok(!model.result.pages[model.page].includes('data-print-deferred-sheet'));
  model.redo();await model.settled();assert.equal(calls.at(-1),0);assert.equal(model.page,0);
});


test('real wasm candidates: refusal, every Arrange operation, rapid edits, undo/redo and screen return preserve the displayed job',async t=>{
 const f=browserEngine(t,8),{app}=setup();app.grains=f.grains;
 const render=async(plan,input,_grains,_tone,page=0)=>JSON.parse(f.session.print_plan_lazy(JSON.stringify(plan),JSON.stringify(input),JSON.stringify(f.grains),'{}',page));
 render.printTask=(id,action,page=0)=>f.session.print_task(id,action,page);
 let model=createEditor(app,f.initial.plan,render,true);model.arrange=true;
 model.edit({op:'arrange'});await model.settled();
 const registered=JSON.stringify({grains:app.grains,spots:app.spots,labels:app.labels});
 const live=()=>{assert.equal(app.error,'');assert.ok(model.result.job_id);return f.session.print_task(model.result.job_id,'screen',model.page);};
 const before=live(),accepted=model.result.job_id,recipe=JSON.stringify(app.project.print_sheets);
 model.edit({op:'transform',pieces:[{...placement(model.result.plan.strips[0]),scale:100000}]});await model.settled();
 assert.equal(model.message,'Page 1 does not fit the selected pieces below its header. Make them smaller or move one to another page.');assert.equal(model.result.job_id,accepted);
 assert.deepEqual(live(),before);assert.equal(JSON.stringify(app.project.print_sheets),recipe);
 const change=fn=>model.edit(()=>fn(model.result.plan.strips[0]));
 // Fit width, Reset size, both rotations, Auto-arrange and both position fields.
 for(const fn of [s=>({op:'transform',pieces:groupScale([s],(model.result.plan.sheet_bodies[s.sheet].body_rect_mm[2]-model.result.plan.sheet_bodies[s.sheet].body_rect_mm[0])/(s.size_mm[0]*(s.transform?.scale??1)))}),
  s=>({op:'transform',pieces:[{...placement(s),scale:1}]}),
  ...[-90,90].map(angle=>s=>({op:'transform',pieces:[{...placement(s),rotation_deg:angle}]})),
  s=>({op:'auto_arrange',strips:[s.key]}),
  s=>({op:'transform',pieces:[{...placement(s),origin_mm:[20,25]}]})]) {
   change(fn);await model.settled();live();
 }
 for(const factor of [.9,.95,.98])change(s=>({op:'transform',pieces:groupScale([s],factor)}));
 await model.settled();live();
 model.undo();await model.settled();live();model.redo();await model.settled();live();
 const saved=JSON.stringify(app.project.print_sheets);model.dispose();
 model=createEditor(app,f.initial.plan,render,true);model.arrange=true;await model.restore('Returned');live();
 assert.equal(JSON.stringify(app.project.print_sheets),saved);
 assert.equal(JSON.stringify({grains:app.grains,spots:app.spots,labels:app.labels}),registered);
});

test('ARR1: the real Arrange transaction keeps untouched automatic pages and saves a replayable local recipe',async t=>{
 const {printSpeedMount}=await import('./print-speed-mount.ts'),{defaultPrintSheet}=await import('./print-defaults.ts');
 const {default_params}=await import('./core/pkg/grainatlas.js');
 const project=printSpeedMount(JSON.parse(default_params())),ui=project.grainatlas_ui,session=new Session('Invented first Arrange edit');t.after(()=>session.free());
 session.load_project(JSON.stringify(project));
 const grains=JSON.stringify(ui.grains),tones=JSON.stringify(ui.tone),base=JSON.parse(session.print_sheets_lazy(JSON.stringify({...defaultPrintSheet(project),printed:'fixed'}),grains,tones,'',0)).plan;
 const {app}=setup();app.loadingProject=true;app.project=project;app.adopt(project);app.clearHistory();app.viewMode=false;app.grains=ui.grains;app.spots=ui.spots;app.tone=ui.tone;
 const render=async(plan,input)=>JSON.parse(session.print_plan_lazy(JSON.stringify(plan),JSON.stringify(input),grains,tones,0));
 render.printTask=(id,action,page=0)=>session.print_task(id,action,page);
 const model=createEditor(app,base,render,true);model.arrange=true;
 const s=base.strips[0];
 model.edit({op:'transform',pieces:[{...placement(s),scale:.5}]});await model.settled();
 assert.deepEqual(model.refused,[]);assert.equal(app.error,'');
 assert.equal(model.edits.length,1,'a first-piece edit must not insert a whole-mount Arrange');
 for(let page=1;page<33;page++) {
  assert.deepEqual(model.result.plan.sheet_bodies[page],base.sheet_bodies[page]);
  assert.deepEqual(model.result.plan.strips.filter(s=>s.sheet===page),base.strips.filter(s=>s.sheet===page));
 }
 const moved=copy(model.result.plan),saved=copy(app.project.print_sheets);
 assert.equal(saved.version,2);assert.equal(saved.edits[0].op,'transform_page');
 model.undo();await model.settled();assert.deepEqual(model.result.plan,base);
 model.redo();await model.settled();assert.deepEqual(model.result.plan,moved);
 const reopened=await render(base,saved);assert.deepEqual(reopened.plan,moved);
});
