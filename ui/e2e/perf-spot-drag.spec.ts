// Generate separately: cargo run -p grainatlas-core --example print_edit_bundle
// Both baseline and modified builds use this identical harness and invented fixture.
import type { Page } from '@playwright/test';
import { test, expect } from './mock-session';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { generated, mockImageServer, projectURL, saveImageProject } from './support/image-edit';
import { grainAt } from '../src/lib/spots';
import { denseSpots } from './support/dense-spots';
import { report } from './support/perf';
import type { Grain, Spot } from '../src/lib/core/types';

const bounded = process.env.PERF_REQUIRE_BOUNDED === '1';
const dist = (values: number[]) => {
  const a = values.toSorted((a,b) => a-b), p = (v: number) => a.length ? a[Math.ceil(v*a.length)-1] : null;
  return { n: a.length, p50: p(.5), p95: p(.95), max: a.at(-1) ?? null };
};
const frames = (page: Page) => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

async function setup(page: Page, oriented = false) {
  const project = JSON.parse(await readFile(path.join(generated, 'project.json'), 'utf8'));
  const old: Grain[] = project.grainatlas_ui.grains.a;
  const bounds: [number, number, number, number] = [Math.min(...old.map(g=>g.bbox_um[0])), Math.min(...old.map(g=>g.bbox_um[1])),
    Math.max(...old.map(g=>g.bbox_um[2])), Math.max(...old.map(g=>g.bbox_um[3]))];
  const fixture = denseSpots(old[0], bounds);
  project.grainatlas_ui.grains.a = fixture.grains;
  project.grainatlas_ui.spots = fixture.spots;
  if (oriented) project.image_edits = { version: 1, areas: { a: { rotate_deg: 90, flip_h: true, flip_v: false, masks: [] } } };
  const sync = { delayMs: 0, bodies: [] as string[] };
  const tileRequests: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.includes('/pyramid/')) tileRequests.push(request.url()); });
  const unexpected = await mockImageServer(page, { saved: JSON.stringify(project), syncOnSave: false, sync });
  await page.addInitScript(() => {
    (window as any).__GRAINATLAS_PERF__ = true;
    const state = (window as any).__dragPerf = { active: false, pointerId: 1, handlers: [] as number[], frames: [] as number[],
      inputToTwoRaf: [] as number[], readbacks: 0, draws: 0, side: 0, geometry: 0, spot: 0, inputs: 0, previewUpdates: 0, lastInput: 0, handlerStart: 0,
      release: 0, releaseToFirstRafMs: null as number | null, releaseToTwoRafMs: null as number | null,
      releaseHandlerMs: null as number | null, releaseReactiveMicrotaskMs: null as number | null,
      pressPoint: { x: 0, y: 0 }, movePoint: { x: 0, y: 0 }, releasePoint: { x: 0, y: 0 } };
    const draw = CanvasRenderingContext2D.prototype.drawImage, read = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.drawImage = function(this: CanvasRenderingContext2D, ...args: any[]) { if (state.active) state.draws++; return (draw as any).apply(this, args); } as typeof draw;
    CanvasRenderingContext2D.prototype.getImageData = function(this: CanvasRenderingContext2D, ...args: any[]) { if (state.active) state.readbacks++; return (read as any).apply(this, args); } as typeof read;
    document.addEventListener('pointerdown', event => {
      state.pointerId = event.pointerId;
      state.pressPoint = { x: event.clientX, y: event.clientY };
    }, true);
    document.addEventListener('pointermove', event => {
      if (!state.active) return;
      state.movePoint = { x: event.clientX, y: event.clientY };
      state.lastInput = performance.now();
      state.handlerStart = state.lastInput;
      state.inputs++;
    }, true);
    document.addEventListener('pointerup', event => {
      if (!state.active) return;
      state.release = performance.now();
      state.releasePoint = { x: event.clientX, y: event.clientY };
      requestAnimationFrame(() => {
        state.releaseToFirstRafMs = performance.now() - state.release;
        requestAnimationFrame(() => { state.releaseToTwoRafMs = performance.now() - state.release; });
      });
    }, true);
  });
  await page.goto(projectURL);
  await page.getByTestId('edit-copy').click();
  await expect(page.getByTestId('spot')).toHaveCount(500);
  await expect(page.getByTestId('busy')).toHaveCount(0);
  for (const dismiss of await page.getByRole('button', { name: 'Dismiss', exact: true }).all()) await dismiss.click();
  // Keep the side table and automatic contrast enabled. Disable info so it cannot cover input.
  await page.locator('details.layers').evaluate((d: HTMLDetailsElement) => { d.open = true; });
  await page.getByLabel('info panel', { exact: true }).uncheck();
  await page.locator('details.layers').evaluate((d: HTMLDetailsElement) => { d.open = false; });
  await page.getByTestId('tool-select').click();
  await page.waitForLoadState('networkidle');
  await frames(page);
  // Last host listener measures the capture-to-end-of-host dispatch proxy. It
  // includes propagation and synchronous app handlers, excludes Svelte microtasks.
  await page.getByRole('application', { name:'Mosaic canvas' }).evaluate(host => {
    host.addEventListener('pointermove', () => {
      const s=(window as any).__dragPerf;
      if(s.active) s.handlers.push(performance.now()-s.handlerStart);
    });
    host.addEventListener('pointerup', () => {
      const s=(window as any).__dragPerf;
      if (!s.active) return;
      s.releaseHandlerMs = performance.now()-s.release;
      queueMicrotask(() => { s.releaseReactiveMicrotaskMs = performance.now()-s.release; });
    });
  });
  // Pick a middle visible spot, clear of overlaid toolbar/minimap/status.
  const target = await page.getByTestId('canvas-um-space').evaluate((g: SVGGElement, spots: Spot[]) => {
    const m = g.getScreenCTM()!, r = g.closest('[data-view]')!.getBoundingClientRect();
    const choices = spots.map(s => ({ s, p: new DOMPoint(s.x_um, s.y_um).matrixTransform(m) }))
      .filter(({p}) => p.x > r.left+120 && p.x < r.right-140 && p.y > r.top+170 && p.y < r.bottom-140
        && document.elementFromPoint(p.x,p.y)?.closest('[data-view]'));
    choices.sort((a,b) => Math.hypot(a.p.x-r.left-r.width/2,a.p.y-r.top-r.height/2)-Math.hypot(b.p.x-r.left-r.width/2,b.p.y-r.top-r.height/2));
    if (!choices.length) throw new Error('No unobstructed synthetic spot');
    return { spot: choices[0].s, x: choices[0].p.x, y: choices[0].p.y };
  }, fixture.spots);
  return { ...fixture, target, unexpected, sync, tileRequests };
}
async function mountPoint(page: Page, x: number, y: number) {
  return page.getByTestId('canvas-um-space').evaluate((g: SVGGElement, p) => {
    const point = new DOMPoint(p.x,p.y).matrixTransform(g.getScreenCTM()!.inverse()); return { x: point.x, y: point.y };
  }, { x, y });
}
async function savedSpots(page: Page): Promise<Spot[]> { return JSON.parse(await saveImageProject(page)).grainatlas_ui.spots; }
function moved(before: Spot, after: Spot, x: number, y: number) {
  // Browser SVG matrices use float precision. Half a nanometre covers their rounding.
  expect(after.x_um).toBeCloseTo(x, 3); expect(after.y_um).toBeCloseTo(y, 3);
  const { x_um, y_um, x2_um, y2_um, grain_id, grain_number, ...metadata } = before;
  expect(after).toMatchObject(metadata);
  if (before.x2_um !== null) expect(after.x2_um).toBeCloseTo(before.x2_um + x-before.x_um, 3);
  if (before.y2_um !== null) expect(after.y2_um).toBeCloseTo(before.y2_um + y-before.y_um, 3);
}

for (const oriented of [false, true]) test(`existing spot drag: dense ${oriented ? 'rotated flipped' : 'calibrated'} view`, async ({page}, info) => {
  test.setTimeout(240_000);
  const mock = await setup(page, oriented), before = await savedSpots(page), t = mock.target;
  const target = before.find(s => s.id === t.spot.id)!;
  await page.keyboard.down('Alt'); // Exact free motion, no snap ambiguity in timings.
  await page.mouse.move(t.x,t.y); await page.mouse.down();
  await frames(page); // exclude selection/initial preview from sustained movement work
  const tileStart = mock.tileRequests.length;
  await page.evaluate(() => {
    const s = (window as any).__dragPerf;
    performance.clearMeasures(); s.active = true;
    s.grainNodes = [...document.querySelectorAll('polygon.grain, .gnum, .gbar')];
    s.grainAttributes = s.grainNodes.map((node:Element) => node.outerHTML);
    let previous = 0;
    const frame = (now: number) => { if (!s.active) return; if (previous) s.frames.push(now-previous); previous=now; requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
    const observer = new MutationObserver(records => {
      if (!s.active) return;
      let changed = false;
      for (const r of records) {
        const e = r.target instanceof Element ? r.target : r.target.parentElement;
        if (e?.closest('.side')) s.side++;
        if (e?.matches('polygon.grain, .gnum, .gbar') || e?.closest('.gbar')) s.geometry++;
        if (e?.closest('[data-testid=move-preview], [data-testid=spot]')) { changed=true; s.spot++; }
      }
      if (changed && s.lastInput) {
        s.previewUpdates++;
        const input = s.lastInput;
        requestAnimationFrame(() => requestAnimationFrame(() => { if (s.active) s.inputToTwoRaf.push(performance.now()-input); }));
      }
    });
    observer.observe(document.body, { attributes: true, characterData: true, childList: true, subtree: true });
    s.observer = observer;
  });
  // Replay trusted input with a 16 ms minimum interval. Some drivers otherwise
  // deliver all 120 events in a handful of frames, unlike an interactive drag.
  for (let i = 1; i <= 120; i++) {
    await Promise.all([
      new Promise(resolve => setTimeout(resolve, 16)),
      page.mouse.move(t.x + Math.sin(i / 15) * 45 + i / 6, t.y + Math.sin(i / 11) * 25),
    ]);
  }
  const input = await page.evaluate(() => {
    const state = (window as any).__dragPerf;
    return { press: state.pressPoint, move: state.movePoint };
  });
  await frames(page);
  // Read the visible preview in screen coordinates; baseline has no separate moving layer.
  const rowIndex = before.findIndex(s => s.id === target.id);
  const visual = await page.evaluate(({ id, rowIndex }) => {
    const group = document.querySelector(`[data-testid="moving-spot"][data-spot-id="${id}"]`)
      ?? document.querySelectorAll('[data-testid="spot"]')[rowIndex];
    const circle = group?.querySelector('circle');
    if (!circle) throw new Error('Existing spot preview is missing');
    const point = new DOMPoint(circle.cx.baseVal.value,circle.cy.baseVal.value).matrixTransform(circle.getScreenCTM()!);
    return { x:point.x,y:point.y };
  }, { id:target.id,rowIndex });
  // Some engines round driver inputs to integral CSS pixels. Compare against
  // the delivered events and retain the actual off-centre grab offset.
  expect(visual.x).toBeCloseTo(t.x + input.move.x - input.press.x, 2);
  expect(visual.y).toBeCloseTo(t.y + input.move.y - input.press.y, 2);
  const previewTiles = mock.tileRequests.length - tileStart;
  const preview = await page.evaluate(() => {
    const s = (window as any).__dragPerf;
    const measures = performance.getEntriesByType('measure').map(e => ({ name:e.name, duration:e.duration }));
    return { ...s, observer: undefined, grainNodes: undefined, grainAttributes: undefined, measures };
  });
  await page.mouse.up();
  await page.waitForFunction(() => (window as any).__dragPerf.releaseToTwoRafMs !== null);
  const dropped = await page.evaluate(() => {
    const s = (window as any).__dragPerf; s.active=false; s.observer.disconnect();
    const grains = [...document.querySelectorAll('polygon.grain, .gnum, .gbar')];
    return { releaseToFirstRafMs: s.releaseToFirstRafMs, releaseToTwoRafMs: s.releaseToTwoRafMs,
      releaseHandlerMs: s.releaseHandlerMs, releaseReactiveMicrotaskMs: s.releaseReactiveMicrotaskMs,
      releasePoint: s.releasePoint, geometry: s.geometry, readbacks: s.readbacks, draws: s.draws,
      sameGrainNodes: grains.length === s.grainNodes.length && grains.every((node,i)=>node === s.grainNodes[i]),
      sameGrainAttributes: grains.every((node,i)=>node.outerHTML === s.grainAttributes[i]),
      separatePaintRoots: !!document.querySelector('[data-testid=grain-paint-surface]')
        && !!document.querySelector('[data-testid=spot-paint-surface]'),
      measures: performance.getEntriesByType('measure').map(e => ({ name:e.name,duration:e.duration })) };
  });
  // Retain a separate 250 ms tail before an explicit Save flush. A faster drop
  // must not merely move image/persistence work beyond the two-rAF proxy.
  const persistenceTail = await page.evaluate(async () => {
    const intervals: number[] = [], start=performance.now(); let previous=start, frame=0;
    const sample=(now:number)=>{intervals.push(now-previous);previous=now;frame=requestAnimationFrame(sample);};
    frame=requestAnimationFrame(sample);
    await new Promise(resolve=>setTimeout(resolve,250)); cancelAnimationFrame(frame);
    return { wallMs:performance.now()-start, intervals,
      measures:performance.getEntriesByType('measure').map(e=>({name:e.name,duration:e.duration})) };
  });
  await page.keyboard.up('Alt');
  const saveStart = Date.now(), after = await savedSpots(page), saveSettleMs = Date.now()-saveStart;
  const settledMeasures = await page.evaluate(() => performance.getEntriesByType('measure').map(e => ({ name:e.name,duration:e.duration })));
  const result = after.find(s=>s.id===target.id)!;
  const start = await mountPoint(page, input.press.x, input.press.y);
  const end = await mountPoint(page, dropped.releasePoint.x, dropped.releasePoint.y);
  moved(target, result, target.x_um + end.x - start.x, target.y_um + end.y - start.y);
  const grain = grainAt(mock.grains, result.x_um, result.y_um);
  expect(result.grain_id).toBe(grain?.id ?? null); expect(result.grain_number).toBe(grain?.number ?? null);
  expect(after.filter(s=>s.id!==target.id)).toEqual(before.filter(s=>s.id!==target.id));
  await page.getByRole('application',{name:'Mosaic canvas'}).focus();
  await page.keyboard.press('ControlOrMeta+z'); expect(await savedSpots(page)).toEqual(before);
  await page.getByRole('application',{name:'Mosaic canvas'}).focus();
  await page.keyboard.press('ControlOrMeta+Shift+z'); expect(await savedSpots(page)).toEqual(after);
  await report(`spot-drag-${info.project.name}-${oriented ? 'oriented' : 'plain'}`, {
    browser: info.project.name, platform: process.platform, grains:1200, spots:500, moves:120,
    tileRequestsDuringPreview:previewTiles, tileRequestsThroughDrop:mock.tileRequests.length-tileStart,
    previewFunctionMs:dist(preview.measures.filter((m: {name:string})=>m.name==='grainatlas:drag.preview').map((m: {duration:number})=>m.duration)),
    handlerMs:dist(preview.handlers), rafIntervalMs:dist(preview.frames), inputToMutationTwoRafMs:dist(preview.inputToTwoRaf),
    drop:dropped, persistenceTail, saveDownloadWallMs:saveSettleMs, settledMeasures, preview,
    method:'Trusted mouse down/moves/up through app gestures and pointer capture, with a 16 ms minimum interval between driver moves. Capture-to-end-of-host dispatch elapsed includes event propagation and synchronous handlers, excludes reactive work. Input to mutation + two rAF and release + two rAF are scheduling proxies, not measured presentation/paint latency. Save/download wall time includes validation/serialization/driver overhead. page.route disables HTTP cache in both engines. WebGL probe is capability metadata only; the drag renderer does not use it.',
    capabilities:await page.evaluate(() => ({ userAgent:navigator.userAgent, platform:navigator.platform,
      observers:PerformanceObserver.supportedEntryTypes, paintContainment:CSS.supports('contain','strict'), css3D:CSS.supports('transform','translateZ(0)'), webgl:!!document.createElement('canvas').getContext('webgl') })),
  });
  if (bounded) {
    expect(preview.geometry).toBe(0); expect(preview.side).toBe(0); expect(preview.draws).toBe(0); expect(previewTiles).toBe(0);
    expect(preview.measures.filter((m: {name:string})=>/drag\.(spot-index|grain-index|snap-index|outline-points|image-draw)|register\.track/.test(m.name))).toEqual([]);
    expect(preview.inputs).toBeGreaterThanOrEqual(120); expect(preview.previewUpdates).toBeGreaterThan(10);
    expect(dropped.measures.filter(m=>m.name==='grainatlas:drag.commit')).toHaveLength(1);
    expect(dropped.geometry).toBe(0);
    expect(dropped.sameGrainNodes).toBe(true); expect(dropped.sameGrainAttributes).toBe(true);
    expect(dropped.separatePaintRoots).toBe(true);
    expect(dropped.measures.filter(m=>/drag\.(grain-index|snap-index|outline-points|image-draw)/.test(m.name))).toEqual([]);
  }
  expect(mock.sync.bodies).toEqual([]); expect(mock.unexpected).toEqual([]);
});

for (const interruption of ['Escape','pointercancel','lostpointercapture','blur','tool','undo'] as const) test(`existing spot interruption: ${interruption}`,async({page})=>{
  const mock = await setup(page), before=await savedSpots(page),t=mock.target;
  await page.keyboard.down('Alt'); await page.mouse.move(t.x,t.y); await page.mouse.down();
  await page.mouse.move(t.x+50,t.y+25); await frames(page);
  if (interruption==='Escape') await page.keyboard.press('Escape');
  else if (interruption==='tool') { await page.keyboard.up('Alt'); await page.keyboard.press('s'); await expect(page.getByTestId('tool-spot')).toHaveAttribute('aria-checked','true'); }
  else if (interruption==='undo') await page.keyboard.press('ControlOrMeta+z');
  else await page.getByRole('application',{name:'Mosaic canvas'}).evaluate((host,kind)=>{
    const id=(window as any).__dragPerf.pointerId;
    if(kind==='blur') window.dispatchEvent(new Event('blur'));
    else if(kind==='lostpointercapture') host.releasePointerCapture(id);
    else host.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:id}));
  },interruption);
  await page.mouse.up(); await page.keyboard.up('Alt'); await frames(page);
  expect(await savedSpots(page)).toEqual(before);
  expect(mock.sync.bodies).toEqual([]); expect(mock.unexpected).toEqual([]);
});

test('release without a final move uses release coordinates before a queued frame; click remains a click',async({page})=>{
  const mock=await setup(page),before=await savedSpots(page),t=mock.target;
  await page.mouse.move(t.x,t.y); await page.mouse.down();
  const press = await page.evaluate(() => (window as any).__dragPerf.pressPoint);
  const end = { x: press.x + 51, y: press.y + 23 };
  const a = await mountPoint(page, press.x, press.y), b = await mountPoint(page, end.x, end.y);
  // Native down established capture. Same-task DOM moves/up deliberately pre-empt rAF.
  await page.getByRole('application',{name:'Mosaic canvas'}).evaluate((host,p)=>{
    const id=(window as any).__dragPerf.pointerId;
    for(const [type,x,y] of [['pointermove',p.x-20,p.y-10],['pointerup',p.x,p.y]] as const)
      host.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:id,clientX:x,clientY:y,button:0,buttons:type==='pointerup'?0:1,altKey:true}));
  },end);
  await page.mouse.up(); await frames(page);
  const after=await savedSpots(page),old=before.find(s=>s.id===t.spot.id)!,next=after.find(s=>s.id===t.spot.id)!;
  moved(old,next,old.x_um+b.x-a.x,old.y_um+b.y-a.y);
  await page.getByRole('application',{name:'Mosaic canvas'}).focus();await page.keyboard.press('ControlOrMeta+z');
  expect(await savedSpots(page)).toEqual(before);
  await page.mouse.click(t.x,t.y); expect(await savedSpots(page)).toEqual(before);
});

test('high-rate captured bursts ingest the latest point each frame and commit one move',async({page})=>{
  const mock=await setup(page),before=await savedSpots(page),t=mock.target;
  await page.mouse.move(t.x,t.y);await page.mouse.down();await frames(page);
  const expected=await page.getByRole('application',{name:'Mosaic canvas'}).evaluate(async(host,start)=>{
    const { pointerId: id, pressPoint } = (window as any).__dragPerf;
    performance.clearMeasures();
    let end={x:start.x,y:start.y};
    for(let burst=0;burst<12;burst++){
      await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
      for(let raw=0;raw<16;raw++){
        const i=burst*16+raw;
        end = { x: Math.round(start.x + Math.sin(i / 25) * 32 + 25), y: Math.round(start.y + Math.cos(i / 19) * 20) };
        host.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:id,clientX:end.x,clientY:end.y,buttons:1,altKey:true}));
      }
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
      const group=host.querySelector('[data-testid=moving-spot]')??host.querySelectorAll('[data-testid=spot]')[start.index];
      const circle=group?.querySelector('circle');if(!circle)throw new Error('Missing captured preview');
      const p=new DOMPoint(circle.cx.baseVal.value,circle.cy.baseVal.value).matrixTransform(circle.getScreenCTM()!);
      const x = start.x + end.x - pressPoint.x, y = start.y + end.y - pressPoint.y;
      if (Math.hypot(p.x - x, p.y - y) > .02) throw new Error('Preview did not ingest the latest burst input');
    }
    const matrix=host.querySelector<SVGGElement>('[data-testid=canvas-um-space]')!.getScreenCTM()!.inverse();
    const a = new DOMPoint(pressPoint.x, pressPoint.y).matrixTransform(matrix), b = new DOMPoint(end.x, end.y).matrixTransform(matrix);
    host.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:id,clientX:end.x,clientY:end.y,button:0,altKey:true}));
    return {dx:b.x-a.x,dy:b.y-a.y,previews:performance.getEntriesByName('grainatlas:drag.preview').length};
  },{x:t.x,y:t.y,index:before.findIndex(s=>s.id===t.spot.id)});
  await page.mouse.up();const after=await savedSpots(page),old=before.find(s=>s.id===t.spot.id)!;
  moved(old,after.find(s=>s.id===old.id)!,old.x_um+expected.dx,old.y_um+expected.dy);
  if(bounded){expect(expected.previews).toBeGreaterThanOrEqual(12);expect(expected.previews).toBeLessThanOrEqual(13);}
  await page.getByRole('application',{name:'Mosaic canvas'}).focus();await page.keyboard.press('ControlOrMeta+z');
  expect(await savedSpots(page)).toEqual(before);expect(mock.unexpected).toEqual([]);expect(mock.sync.bodies).toEqual([]);
});

test('Spot tool drags an existing spot with snapping and no placement ghost', async ({ page }) => {
  const mock = await setup(page);
  const before = await savedSpots(page);
  const { target } = mock;
  await page.getByTestId('tool-spot').click();
  await page.mouse.move(target.x, target.y);
  await page.mouse.down();
  const press = await page.evaluate(() => (window as any).__dragPerf.pressPoint);
  const destination = await page.getByTestId('canvas-um-space').evaluate((g: SVGGElement, { grains, target, press }) => {
    const matrix = g.getScreenCTM()!;
    const choices = grains.map(grain => {
      const point = new DOMPoint(...grain.centroid_um).matrixTransform(matrix);
      const x = point.x + press.x - target.x, y = point.y + press.y - target.y;
      return {
        grain, x: Math.round(x), y: Math.round(y),
        distance: Math.hypot(point.x - target.x, point.y - target.y),
        rounding: Math.hypot(x - Math.round(x), y - Math.round(y)),
      };
    }).filter(point => point.distance > 24 && point.distance < 75);
    // Pick an integer pointer position nearest a centroid so engines cannot
    // round it differently and legitimately snap to a nearby long-axis tip.
    const destination = choices.sort((a, b) => a.rounding - b.rounding)[0];
    if (!destination) throw new Error('No nearby synthetic snap target');
    return destination;
  }, { grains: mock.grains, target, press });
  await page.mouse.move(destination.x, destination.y);
  await expect(page.getByTestId('moving-spot')).toHaveCount(1);
  await expect(page.getByTestId('spot-ghost')).toHaveCount(0);
  await page.mouse.up();
  const after = await savedSpots(page);
  const result = after.find(spot => spot.id === target.spot.id)!;
  moved(target.spot, result, ...destination.grain.centroid_um);
  expect(result.grain_id).toBe(destination.grain.id);
  expect(after.filter(spot => spot.id !== result.id)).toEqual(before.filter(spot => spot.id !== result.id));
  expect(mock.sync.bodies).toEqual([]);
});

test('hover, middle pan, zoom and new placement keep existing registered rows exact',async({page})=>{
  const mock=await setup(page),before=await savedSpots(page),t=mock.target;
  await page.mouse.move(t.x+25,t.y+30);await frames(page);
  await page.mouse.down({button:'middle'});await page.mouse.move(t.x+45,t.y+40,{steps:6});await page.mouse.up({button:'middle'});
  await page.getByRole('application',{name:'Mosaic canvas'}).focus();await page.keyboard.press('+');await frames(page);
  expect(await savedSpots(page)).toEqual(before);
  await page.getByTestId('tool-spot').click();
  const occupied=new Set(before.map(s=>s.grain_id));
  const free=mock.grains.filter(g=>!occupied.has(g.id));
  const target = await page.getByTestId('canvas-um-space').evaluate((g: SVGGElement, { free, spots }) => {
    const matrix = g.getScreenCTM()!;
    const rect = g.closest('[data-view]')!.getBoundingClientRect();
    const scale = Math.hypot(matrix.a, matrix.b);
    const centres = spots.map(spot => ({
      point: new DOMPoint(spot.x_um, spot.y_um).matrixTransform(matrix),
      radius: (spot.diameter_um ?? 0) * scale / 2,
    }));
    for (const grain of free) {
      const point = new DOMPoint(...grain.centroid_um).matrixTransform(matrix);
      if (point.x <= rect.left + 100 || point.x >= rect.right - 100
        || point.y <= rect.top + 160 || point.y >= rect.bottom - 100) continue;
      if (!document.elementFromPoint(point.x, point.y)?.closest('[data-view]')) continue;
      // Leave room for the spot hit-test slack and browser pointer rounding.
      if (centres.some(({ point: centre, radius }) => Math.hypot(point.x - centre.x, point.y - centre.y) <= radius + 9)) continue;
      return { grain, x: point.x, y: point.y };
    }
    throw new Error('No unobstructed empty synthetic grain outside existing spot hit areas');
  }, { free, spots: before });
  await page.mouse.click(target.x,target.y);await expect(page.getByTestId('spot')).toHaveCount(501);
  const after=await savedSpots(page),ids=new Set(before.map(s=>s.id)),added=after.find(s=>!ids.has(s.id))!;
  expect(after.filter(s=>ids.has(s.id))).toEqual(before);
  expect(added.grain_id).toBe(target.grain.id);expect(added.x_um).toBeCloseTo(target.grain.centroid_um[0],6);expect(added.y_um).toBeCloseTo(target.grain.centroid_um[1],6);
  await page.getByRole('application',{name:'Mosaic canvas'}).focus();await page.keyboard.press('ControlOrMeta+z');
  expect(await savedSpots(page)).toEqual(before);expect(mock.sync.bodies).toEqual([]);expect(mock.unexpected).toEqual([]);
});
