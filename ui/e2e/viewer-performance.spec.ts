// Default-suite smoke coverage. PERF=1 uses longer traces and a 4 ms handler target.
// Frame budgets stay engine-specific; WebKit timings do not depend on CDP.
import { test, expect } from './mock-session';
import { mockImageServer, projectURL, saveImageProject } from './support/image-edit';
import { generateViewerTiles, viewerFixture } from './support/viewer-perf';
import { distribution, report } from './support/perf';
import { viewerRenderDiagnostics } from './support/viewer-render-diagnostics';
import { viewerLaunchOptions, viewerRenderer, requireHardwareRenderer } from './support/viewer-renderer';
import type { Page } from '@playwright/test';
import type { Grain } from '../src/lib/core/types';

test.beforeAll(generateViewerTiles);
// Correctness suites use reduced motion; this trace must exercise real animation.
test.use({
  reducedMotion: 'no-preference',
  // Playwright 1.64 defaults to chromium-headless-shell. The chromium channel
  // selects full Chromium's new headless mode, which can use the macOS GPU.
  // Scope this to this file; WebKit and all other specs retain their options.
  launchOptions: async ({ browserName, launchOptions }, use) => {
    await use(viewerLaunchOptions(launchOptions, browserName, process.platform));
  },
});
const overlayMode = process.env.PERF_OVERLAY ?? 'composited';
if (!['composited', 'live'].includes(overlayMode)) throw new Error('PERF_OVERLAY must be composited or live');
test.beforeEach(async ({ page }) => {
  await page.addInitScript(live => { (window as any).__GRAINATLAS_LIVE_OVERLAY__ = live; }, overlayMode === 'live');
});
const manual = !!process.env.PERF;
const samples = manual ? 180 : 24;
const frameBudgets = { chromium: { p95: 17, max: 34 }, webkit: { p95: 20, max: 34 } };
function frameBudget(engine: string) {
  if (!(engine in frameBudgets)) throw new Error(`No performance budget for ${engine}`);
  return frameBudgets[engine as keyof typeof frameBudgets];
}
const warmup = 8;
type Gesture = 'drag' | 'trackpad' | 'wheel' | 'pinch' | 'webkit-pinch' | 'keyboard' | 'hover';
const renderDiagnostics = new WeakMap<Page, NonNullable<Awaited<ReturnType<typeof viewerRenderDiagnostics>>>>();
test.afterEach(async ({ page }) => {
  const diagnostics = renderDiagnostics.get(page);
  renderDiagnostics.delete(page);
  await diagnostics?.finish();
});

async function openViewer(page: Page) {
  const fixture = await viewerFixture();
  const tileRequests: { path: string; durationMs: number }[] = [];
  page.on('requestfinished', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.includes('/pyramid/')) tileRequests.push({ path: pathname, durationMs: request.timing().responseEnd });
  });
  const unexpected = await mockImageServer(page, { saved: JSON.stringify(fixture.project), bundle: fixture.bundle, syncOnSave: false });
  await page.goto(projectURL);
  await page.getByTestId('edit-copy').click();
  await expect(page.getByTestId('spot')).toHaveCount(350);
  await expect(page.getByTestId('busy')).toHaveCount(0);
  await expect(page.getByTestId('overlay-layer')).toHaveAttribute('data-renderer', overlayMode === 'live' ? 'live-svg' : 'composited-svg');
  for (const dismiss of await page.getByRole('button', { name: 'Dismiss', exact: true }).all()) await dismiss.click();
  await page.waitForLoadState('networkidle');
  return { ...fixture, unexpected, tileRequests };
}

// Recompute after every tool/panel/selection action: scrollIntoView can move
// the whole page after placement. A previously valid screen point is stale.
async function currentTargets(page: Page, grains: Grain[], box = false) {
  return page.getByTestId('canvas-um-space').evaluate((space, { grains, box }) => {
    const m = (space as SVGGraphicsElement).getScreenCTM()!, host = space.closest('[data-view]')!;
    const rect = host.getBoundingClientRect();
    const unobstructed = (x: number, y: number) => x > Math.max(0,rect.left)+3 && y > Math.max(0,rect.top)+3
      && x < Math.min(innerWidth,rect.right)-3 && y < Math.min(innerHeight,rect.bottom)-3
      && !!document.elementFromPoint(x,y)?.closest('[data-view]');
    const spots = [...host.querySelectorAll('.spot > circle:not(.dot):not(.contrast-halo)')].map(node => {
      const circle = node as SVGCircleElement, axes = circle.getScreenCTM()!;
      const p = new DOMPoint(circle.cx.baseVal.value,circle.cy.baseVal.value).matrixTransform(axes);
      return { x:p.x, y:p.y, r:circle.r.baseVal.value*Math.hypot(axes.a,axes.b)+8 };
    });
    return grains.flatMap(grain => {
      const p = new DOMPoint(...grain.centroid_um).matrixTransform(m);
      if (!unobstructed(p.x,p.y)) return [];
      const points = grain.polygon_um.map(([x,y]) => new DOMPoint(x,y).matrixTransform(m));
      const start = { x:Math.min(...points.map(p=>p.x))-3, y:Math.min(...points.map(p=>p.y))-3 };
      const end = { x:Math.max(...points.map(p=>p.x))+3, y:Math.max(...points.map(p=>p.y))+3 };
      if (box && (!points.every(p=>unobstructed(p.x,p.y)) || ![0,.25,.5,.75,1].every(t =>
        unobstructed(start.x+(end.x-start.x)*t,start.y+(end.y-start.y)*t))
        || spots.some(s=>Math.hypot(s.x-start.x,s.y-start.y)<s.r))) return [];
      return [{ x:p.x, y:p.y, grain, start, end }];
    });
  }, { grains, box });
}

async function waitForSettledOverlay(page: Page) {
  await expect(page.getByRole('application', { name: 'Mosaic canvas' })).toHaveAttribute('data-zoom-animating','false');
  await expect(page.getByTestId('overlay-layer')).toHaveAttribute('data-moving','false');
}

async function trace(page: Page, gesture: Gesture) {
  const traceSamples = gesture === 'keyboard' ? Math.max(72, samples) : samples;
  const host = page.getByRole('application', { name: 'Mosaic canvas' });
  await waitForSettledOverlay(page);
  if (gesture === 'drag') {
    await host.evaluate(host => host.addEventListener('pointerdown', e => { (host as HTMLElement).dataset.perfPointer = String((e as PointerEvent).pointerId); }, { once: true }));
    const box = (await host.boundingBox())!;
    await page.mouse.move(box.x+box.width*.38, box.y+box.height*.45);
    await page.mouse.down({ button: 'middle' });
  }
  try {
    return await host.evaluate(async (host, { gesture, samples, warmup }) => {
      const nextFrame = () => new Promise<number>(resolve => requestAnimationFrame(resolve));
      if (gesture === 'keyboard' && matchMedia('(prefers-reduced-motion: reduce)').matches)
        throw new Error('Keyboard performance must exercise animated zoom');
      for (let i=0; i<6; i++) await nextFrame();
      const rect = host.getBoundingClientRect();
      const x = rect.left+rect.width*.38, y = rect.top+rect.height*.45;
      const webkitGesture = (type: string, scale: number) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(event, { scale, rotation: 0, clientX: x, clientY: y });
        host.dispatchEvent(event);
      };
      const dispatch = (i: number) => {
        const sign = i%2 ? -1 : 1;
        if (gesture === 'drag' || gesture === 'hover') host.dispatchEvent(new PointerEvent('pointermove', {
          bubbles: true, clientX: x+Math.sin(i*.3)*75, clientY: y+Math.cos(i*.4)*60,
          pointerId: gesture === 'drag' ? Number((host as HTMLElement).dataset.perfPointer) : 1,
          pointerType: 'mouse', buttons: gesture === 'drag' ? 4 : 0,
        }));
        else if (gesture === 'keyboard') host.dispatchEvent(new KeyboardEvent('keydown', { key: sign > 0 ? '+' : '-', bubbles: true, cancelable: true }));
        else if (gesture === 'webkit-pinch') webkitGesture('gesturechange', sign > 0 ? 1.04 : 1);
        else host.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: x, clientY: y,
          deltaX: gesture === 'trackpad' ? 3.1*sign : 0,
          deltaY: gesture === 'trackpad' ? 2.3*sign : gesture === 'pinch' ? 2*sign : 40*sign,
          ctrlKey: gesture === 'pinch', deltaMode: 0 }));
      };
      if (gesture === 'webkit-pinch') webkitGesture('gesturestart', 1);
      // Warm the actual input path and compositor, rather than idle rAFs only.
      // Keep its continuous camera/pointer state; exclude the warm-up frames.
      const warmupFrames = gesture === 'keyboard' ? 18 : warmup;
      for (let i=0; i<warmupFrames; i++) {
        if (gesture !== 'keyboard' || i%9 === 0) dispatch(gesture === 'keyboard' ? i/9 : i);
        await nextFrame();
      }
      await nextFrame(); await nextFrame();
      (window as any).__GRAINATLAS_PERF__ = true;
      performance.clearMeasures();
      const polygons = [...host.querySelectorAll('polygon.grain')], points = polygons.map(p => p.getAttribute('points'));
      const labels = [...host.querySelectorAll('.gnum')], styles = labels.map(p => p.getAttribute('style'));
      let labelMutations = 0, geometryMutations = 0, overlayMutations = 0, decorationMutations = 0;
      const mutations = new MutationObserver(records => {
        for (const r of records) {
          overlayMutations++;
          if (r.target instanceof Element && r.target.matches('.gnum')) labelMutations++;
          if (r.attributeName === 'points' && r.target instanceof Element && r.target.matches('polygon.grain')) geometryMutations++;
        }
      });
      for (const surface of host.querySelectorAll('[data-testid=overlay-layer] svg.overlay')) mutations.observe(surface, { attributes: true, childList: true, characterData: true, subtree: true });
      // Track live HTML readouts separately from the frozen SVG decorations.
      const decorations = new MutationObserver(records => { decorationMutations += records.length; });
      const decorationNodes = host.parentElement!.querySelectorAll('[data-testid=zoom-percentage], .status .muted, .status .bar');
      for (const node of decorationNodes)
        decorations.observe(node, { attributes: true, childList: true, characterData: true, subtree: true });
      const longTaskSupported = typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes.includes('longtask');
      const longTasks: number[] = [];
      const observer = longTaskSupported ? new PerformanceObserver(list => { longTasks.push(...list.getEntries().map(e => e.duration)); }) : null;
      observer?.observe({ type: 'longtask' });
      const handlerMs: number[] = [], frameMs: number[] = [], inputDispatchAt: number[] = [], rafAt: number[] = [], rafObservedAt: number[] = [];
      let frame = 0, previous: number | null = null;
      const sample = (time: number) => {
        rafAt.push(time); rafObservedAt.push(performance.now());
        if (previous !== null) frameMs.push(time-previous);
        previous=time; frame=requestAnimationFrame(sample);
      };
      performance.mark(`viewer:${gesture}:start`);
      frame=requestAnimationFrame(sample);
      try {
        for (let i=0; i<samples; i++) {
          await nextFrame();
          // Give each 120 ms command its actual rAF trajectory. A new key every
          // nine frames keeps the overlay frozen between successive steps.
          if (gesture === 'keyboard' && i%9 !== 0) continue;
          const start = performance.now();
          inputDispatchAt.push(start);
          dispatch(warmup + (gesture === 'keyboard' ? i/9 : i));
          handlerMs.push(performance.now()-start);
        }
        if (gesture === 'webkit-pinch') webkitGesture('gestureend', 1);
        await nextFrame(); await nextFrame();
        if (observer) longTasks.push(...observer.takeRecords().map(e => e.duration));
        performance.mark(`viewer:${gesture}:end`);
        const spans = (name: string) => performance.getEntriesByName(`grainatlas:${name}`, 'measure').map(e => e.duration);
        const inputDispatchMs = inputDispatchAt.slice(1).map((t,i) => t-inputDispatchAt[i]);
        return { gesture, samples, handlerMs, frameMs, inputDispatchAt, inputDispatchMs, rafAt, rafObservedAt, longTasks, longTaskSupported,
          rafDelayMs: rafObservedAt.map((time, i) => time - rafAt[i]),
          renderStages: { reactiveWallMs: spans('camera.reactive'), contrastMs: spans('pointer-contrast'), readbackMs: spans('contrast.readback') },
          phaseSpans: (window as any).__GRAINATLAS_RENDER_DIAGNOSTICS__ ? performance.getEntriesByType('measure')
            .filter(e => e.name.startsWith('grainatlas:')).map(e => ({ name: e.name, startTime: e.startTime, duration: e.duration })) : undefined,
          keyboardStages: gesture === 'keyboard' ? { cameraFrameMs: spans('camera.frame'), overlayStartMs: spans('camera.overlay-start'), settleMs: spans('camera.settle') } : undefined,
          hoverMs: spans('pointer-hover'), drawMs: spans('drag.image-draw'), tileCoreWallMs: spans('tile-core'), bitmapWallMs: spans('tile-bitmap'),
          geometryBuilds: spans('drag.outline-points').length, screenTransformReads: spans('tool.screen-transform').length,
          geometryMutations, labelMutations, overlayMutations, decorationMutations, decorationNodes: decorationNodes.length,
          sameGeometry: polygons.every((p,i) => p.isConnected && p.getAttribute('points') === points[i]),
          sameLabelStyles: labels.every((p,i) => p.isConnected && p.getAttribute('style') === styles[i]),
          renderer: (host.querySelector('[data-testid="overlay-layer"]') as HTMLElement).dataset.renderer,
          dpr: devicePixelRatio, userAgent: navigator.userAgent };
      } finally {
        observer?.disconnect(); mutations.disconnect(); decorations.disconnect(); cancelAnimationFrame(frame);
        (window as any).__GRAINATLAS_PERF__ = false;
        performance.clearMarks(`viewer:${gesture}:start`); performance.clearMarks(`viewer:${gesture}:end`);
      }
    }, { gesture, samples: traceSamples, warmup });
  } finally {
    if (gesture === 'drag') await page.mouse.up({ button: 'middle' });
  }
}

test('large mosaic: drag, trackpad, wheel, both pinch paths, keyboard, Fit and 1:1', async ({ page, browserName }, info) => {
  const diagnostics = await viewerRenderDiagnostics(page, browserName, info, process.env.PERF_RENDER_DIAGNOSTICS === '1');
  if (diagnostics) renderDiagnostics.set(page, diagnostics);
  const fixture = await openViewer(page);
  const bitmap = await viewerRenderer(page, browserName);
  await info.attach('viewer-renderer', { body: JSON.stringify(bitmap, null, 2), contentType: 'application/json' });
  await page.getByTestId('tool-select').click();
  const before = JSON.parse(await saveImageProject(page)).grainatlas_ui;
  const host = page.getByRole('application', { name: 'Mosaic canvas' });
  await host.focus();
  const traces = [];
  for (const gesture of ['drag','trackpad','wheel','pinch','webkit-pinch','keyboard','hover'] as const) {
    traces.push(await (diagnostics ? diagnostics.gesture(gesture, () => trace(page, gesture)) : trace(page, gesture)));
  }
  const commands: { command: string; elapsedMs: number }[] = [];
  // Measure the real command handlers through the next two frames, excluding
  // Playwright transport, rather than timing a locator click in Node.
  for (const command of ['Fit','1:1']) {
    const elapsedMs = await page.getByRole('button', { name: command, exact: true }).evaluate(async button => {
      const start=performance.now(); (button as HTMLButtonElement).click();
      await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
      return performance.now()-start;
    });
    commands.push({ command, elapsedMs });
  }
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  // CSS-shared label axes must cancel scale and rotation just as the original
  // per-label inverse SVG matrices did. Check outside the timed gesture.
  await waitForSettledOverlay(page);
  const labelError = await host.evaluate(host => Math.max(0, ...[...host.querySelectorAll('.gnum, .spot text, .gbar text')].slice(0,80).map(node => {
    const m = (node as SVGGraphicsElement).getScreenCTM()!;
    return Math.max(Math.abs(m.a-1), Math.abs(m.d-1), Math.abs(m.b), Math.abs(m.c));
  })));
  const after = JSON.parse(await saveImageProject(page)).grainatlas_ui;
  const result = { overlayMode, engine: browserName, browserVersion: page.context().browser()?.version(), bitmap, viewport: page.viewportSize(),
    mosaic: [fixture.width,fixture.height], pyramidLevels: fixture.bundle.atlas.areas[0].levels.length,
    grains: 1050, spots: 350, samples, warmup, frameBudget: frameBudget(browserName), mode: manual ? 'benchmark' : 'smoke', commands, labelError, tileRequests: fixture.tileRequests,
    traces: traces.map(t => ({ ...t, handler: distribution(t.handlerMs), frames: distribution(t.frameMs), inputDispatch: distribution(t.inputDispatchMs), draw: distribution(t.drawMs) })),
    method: 'Browser DOM dispatch and continuous rAF intervals, portable to WebKit. Middle-drag starts with a real captured pointer. Optional longtask observer; frame gaps also cover WebKit stalls. Worker spans are wall time. Repeated synthetic texture excludes image entropy/network throughput. No OS-input latency measurement.' };
  await report(`viewer-gestures-${browserName}`, result);
  await info.attach('viewer-performance', { body: JSON.stringify(result,null,2), contentType: 'application/json' });
  requireHardwareRenderer(browserName, bitmap);
  expect(after.grains).toEqual(before.grains); expect(after.spots).toEqual(before.spots); expect(fixture.unexpected).toEqual([]);
  expect(labelError).toBeLessThan(1e-5);
  for (const t of result.traces) {
    expect(t.decorationNodes, `${t.gesture}: zoom, rotation and scale readouts observed`).toBe(3);
    expect(t.screenTransformReads, `${t.gesture}: navigation and hover never read the SVG CTM`).toBe(0);
    expect(t.sameGeometry, t.gesture).toBe(true); expect(t.geometryBuilds).toBe(0); expect(t.geometryMutations).toBe(0);
    if (t.gesture === 'drag' || t.gesture === 'trackpad') { expect(t.labelMutations).toBe(0); expect(t.sameLabelStyles).toBe(true); }
    if (overlayMode === 'composited') {
      expect(t.overlayMutations, `${t.gesture}: frozen SVG attributes`).toBe(0);
    }
    if (t.gesture === 'keyboard') expect(t.decorationMutations, 'HTML readouts follow keyboard zoom').toBeGreaterThan(0);
    expect(t.handler.p95!, t.gesture).toBeLessThan(manual ? 4 : 8);
    if (t.gesture === 'keyboard') {
      expect(t.frameMs.length).toBeGreaterThanOrEqual(60);
      expect(t.keyboardStages!.cameraFrameMs.length, 'keyboard zoom publishes animation frames').toBeGreaterThan(40);
      if (overlayMode === 'composited') expect(t.keyboardStages!.settleMs).toEqual([]);
    }
    expect(t.frames.p95!, t.gesture).toBeLessThanOrEqual(browserName === 'webkit' && t.gesture === 'keyboard' ? 18 : frameBudget(browserName).p95);
    expect(t.frames.max!, t.gesture).toBeLessThanOrEqual(frameBudget(browserName).max);
    expect(t.longTasks, t.gesture).toEqual([]);
  }
  await info.attach('viewer-fit', { body: await host.screenshot(), contentType: 'image/png' });
});

test('large mosaic: Spot hover and placement retain geometry and registered records', async ({ page, browserName }, info) => {
  const fixture = await openViewer(page);
  const bitmap = await viewerRenderer(page, browserName);
  await info.attach('viewer-renderer', { body: JSON.stringify(bitmap, null, 2), contentType: 'application/json' });
  const before = JSON.parse(await saveImageProject(page)).grainatlas_ui;
  await page.getByTestId('tool-spot').click();
  const hover = await trace(page, 'hover');
  // Reproject a free centroid for each placement after native pointer/tool
  // actions and any selection-driven page scroll, rather than reuse old CTMs.
  const host = page.getByRole('application', { name: 'Mosaic canvas' });
  const placements = [], targets = [];
  const unused = fixture.grains.filter((_, i) => i%3 !== 0);
  for (let index=0; index<(manual ? 60 : 12); index++) {
    const candidates = await currentTargets(page, unused);
    expect(candidates.length).toBeGreaterThanOrEqual((manual ? 60 : 12)-index);
    const target = candidates[0]; targets.push(target);
    unused.splice(unused.findIndex(g=>g.id===target.grain.id),1);
    await page.mouse.move(target.x,target.y);
    const ghost = page.getByTestId('spot-ghost');
    await expect(ghost).toHaveCount(1);
    await expect.poll(() => ghost.evaluate((node,target) => {
      const circle=node as SVGCircleElement, p=new DOMPoint(circle.cx.baseVal.value,circle.cy.baseVal.value).matrixTransform(circle.getScreenCTM()!);
      return Math.hypot(p.x-target.x,p.y-target.y);
    },target)).toBeLessThan(.1);
    const preview = await ghost.evaluate(node => {
      const circle = node as SVGCircleElement, point = new DOMPoint(circle.cx.baseVal.value,circle.cy.baseVal.value).matrixTransform(circle.getScreenCTM()!);
      return { x: point.x, y: point.y, radius: circle.r.baseVal.value };
    });
    expect(Math.hypot(preview.x-target.x, preview.y-target.y)).toBeLessThan(.1);
    // Observe the genuine pointerup -> tool placement -> Svelte flush path. A
    // native press is required for capture in WebKit; the release is dispatched
    // inside the page so handler timing excludes automation transport.
    await host.evaluate(host => host.addEventListener('pointerdown', e => { (host as HTMLElement).dataset.perfPointer = String((e as PointerEvent).pointerId); }, { once: true }));
    await page.mouse.down();
    const placement = await host.evaluate(async (host, target) => {
      const originals = [...host.querySelectorAll('[data-testid="spot"], polygon.grain')];
      const points = [...host.querySelectorAll('polygon.grain')].map(p => p.getAttribute('points'));
      (window as any).__GRAINATLAS_PERF__ = true; performance.clearMeasures();
      try {
        const start=performance.now();
        host.dispatchEvent(new PointerEvent('pointerup', { bubbles:true, clientX:target.x, clientY:target.y, pointerId:Number((host as HTMLElement).dataset.perfPointer), pointerType:'mouse', button:0 }));
        const handlerMs=performance.now()-start;
        await new Promise(requestAnimationFrame);
        const spot = host.querySelectorAll('[data-testid="spot"]')[350+target.index];
        const circle = spot?.querySelector('circle:not(.contrast-halo)') as SVGCircleElement | null;
        const p = circle ? new DOMPoint(circle.cx.baseVal.value,circle.cy.baseVal.value).matrixTransform(circle.getScreenCTM()!) : null;
        return { handlerMs, nextFrameMs:performance.now()-start, nextFrameCount:host.querySelectorAll('[data-testid="spot"]').length,
          retained: originals.every(p => p.isConnected), samePoints: [...host.querySelectorAll('polygon.grain')].every((p,i) => p.getAttribute('points') === points[i]),
          x:p?.x, y:p?.y, radius:circle?.r.baseVal.value,
          placeMs:performance.getEntriesByName('grainatlas:pointer-place','measure').map(e => e.duration),
          geometryBuilds:performance.getEntriesByName('grainatlas:drag.outline-points','measure').length };
      } finally { (window as any).__GRAINATLAS_PERF__ = false; }
    }, { ...target, index });
    await page.mouse.up();
    placements.push(placement);
    expect(placement.nextFrameCount).toBe(351+index); expect(placement.retained).toBe(true); expect(placement.samePoints).toBe(true); expect(placement.geometryBuilds).toBe(0);
    expect(Math.hypot(placement.x!-preview.x,placement.y!-preview.y)).toBeLessThan(.1);
    expect(placement.radius).toBe(preview.radius);
    const close = page.getByRole('button', { name:'Close', exact:true });
    if (await close.count()) await close.click();
  }
  const after = JSON.parse(await saveImageProject(page)).grainatlas_ui;
  const result = { overlayMode, engine:browserName, browserVersion:page.context().browser()?.version(), bitmap, mosaic:[fixture.width,fixture.height], grains:1050, spots:350,
    hover:{ ...hover, handler:distribution(hover.handlerMs), cpu:distribution(hover.hoverMs), frames:distribution(hover.frameMs) }, placements,
    placementHandler:distribution(placements.map(p => p.handlerMs)), placementCpu:distribution(placements.flatMap(p => p.placeMs)),
    tileRequests:fixture.tileRequests,
    note:'12 smoke or 60 benchmark placements through genuine captured presses and in-page releases. DOM visible at next rAF is not a physical display latency measurement.' };
  await report(`viewer-placement-${browserName}`, result);
  await info.attach('viewer-placement', { body:JSON.stringify(result,null,2), contentType:'application/json' });
  requireHardwareRenderer(browserName, bitmap);
  expect(result.placementHandler.p95!).toBeLessThan(manual ? 4 : 8);
  expect(result.placementCpu.p95!).toBeLessThan(manual ? 4 : 8);
  expect(after.grains).toEqual(before.grains); expect(after.spots.slice(0,350)).toEqual(before.spots);
  for (const [index,target] of targets.slice(0,placements.length).entries()) {
    expect(after.spots[350+index]).toMatchObject({ grain_id:target.grain.id, grain_number:target.grain.number, x_um:target.grain.centroid_um[0], y_um:target.grain.centroid_um[1] });
  }
  expect(fixture.unexpected).toEqual([]);
  expect(result.hover.handler.p95!).toBeLessThan(manual ? 4 : 8); expect(result.hover.cpu.p95!).toBeLessThan(manual ? 4 : 8);
  expect(result.hover.frames.p95!).toBeLessThanOrEqual(frameBudget(browserName).p95);
  expect(result.hover.frames.max!).toBeLessThanOrEqual(frameBudget(browserName).max);
  expect(hover.overlayMutations).toBe(0); expect(hover.longTasks).toEqual([]);
  await info.attach('viewer-placement', { body:await host.screenshot(), contentType:'image/png' });
});

test('large mosaic: same-object hover keeps the info card and side panel stable', async ({page}) => {
  const fixture=await openViewer(page);
  for (const tool of ['select','spot']) {
    await page.getByTestId(`tool-${tool}`).click();
    const [target]=await currentTargets(page,fixture.grains.filter((_,i)=>i%3!==0));
    expect(target).toBeDefined();
    await page.mouse.move(target.x,target.y);
    await expect(page.locator('.floating')).toBeVisible();
    await page.waitForTimeout(300); // Outside timing: complete the 250 ms object-identity dwell.
    const changes=await page.getByRole('application',{name:'Mosaic canvas'}).evaluate(async (host,point)=>{
      const nextFrame=()=>new Promise(requestAnimationFrame);
      // Allow the delayed identity change, panel layout and contrast sample to finish.
      for(let i=0;i<4;i++) await nextFrame();
      const counts={overlay:0,side:0,card:0};
      const observers=Object.entries({overlay:host.querySelector('[data-testid=overlay-layer]'),side:document.querySelector('.side'),card:document.querySelector('.floating')})
        .map(([key,node])=>{
          if(!node) throw new Error(`Missing ${key}`);
          const observer=new MutationObserver(records=>{counts[key as keyof typeof counts]+=records.length;});
          observer.observe(node,{attributes:true,childList:true,characterData:true,subtree:true});return observer;
        });
      try {
        for(let i=0;i<24;i++) {
          host.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:1,pointerType:'mouse',clientX:point.x+(i%2)*.25,clientY:point.y+(i%2)*.25}));
          await nextFrame();
        }
        await nextFrame();return counts;
      } finally {observers.forEach(observer=>observer.disconnect());}
    },target);
    expect(changes).toEqual({overlay:0,side:0,card:0});
  }
  expect(fixture.unexpected).toEqual([]);
});

test('large mosaic: Select box, outline drag/cancel/Undo and Add grain preview survive navigation', async ({ page }, info) => {
  const fixture = await openViewer(page);
  const before = JSON.parse(await saveImageProject(page)).grainatlas_ui;
  const host = page.getByRole('application', { name:'Mosaic canvas' });
  await page.getByTestId('tool-select').click();
  await waitForSettledOverlay(page);
  const candidates = await currentTargets(page, fixture.grains.filter((_, i) => i%3 !== 0), true);
  expect(candidates.length).toBeGreaterThan(0);
  const target = candidates[0];
  await page.mouse.move(target.start.x,target.start.y); await page.mouse.down();
  await page.mouse.move(target.end.x,target.end.y,{steps:6});
  await expect(page.locator('.selection-rectangle')).toBeVisible();
  await page.mouse.up(); await expect(page.locator('.selection-rectangle')).toHaveCount(0);
  // Assert the real selection, not just the transient rectangle's existence.
  await expect.poll(() => page.locator('polygon.grain.sel').evaluateAll((nodes, polygon) => nodes.some(node =>
    node.getAttribute('points') === polygon.map(p=>p.join(',')).join(' ')), target.grain.polygon_um)).toBe(true);
  await page.keyboard.press('Escape');
  const [selected] = await currentTargets(page, [target.grain], true);
  expect(selected).toBeDefined();
  await page.mouse.click(selected.x,selected.y);
  await expect(page.getByTestId('tool-edit-outline')).toBeEnabled();
  const close=page.getByRole('button',{name:'Close',exact:true}); if(await close.count()) await close.click();
  await page.getByTestId('tool-edit-outline').click();
  await expect(page.getByTestId('outline-vertex')).toHaveCount(target.grain.polygon_um.length);
  // Edit outline expands canvas-entry with a second control row. Recheck the
  // first corner after that layout change and retain the obstruction as evidence.
  const readHandles = () => page.getByTestId('outline-vertex').evaluateAll(nodes => nodes.map((node, index) => {
    const c=node as SVGCircleElement,p=new DOMPoint(c.cx.baseVal.value,c.cy.baseVal.value).matrixTransform(c.getScreenCTM()!);
    const element=document.elementFromPoint(p.x,p.y);
    return {index,x:p.x,y:p.y,local:[c.cx.baseVal.value,c.cy.baseVal.value],
      coveredBy: element?.closest('[data-ui]')?.outerHTML.slice(0,400) ?? null,
      coverBounds: element?.closest('[data-ui]')?.getBoundingClientRect().toJSON() ?? null,
      clear: [0,1,2,3,4].every(d=>!!document.elementFromPoint(p.x+d,p.y+d)?.closest('[data-view]'))};
  }));
  let handles=await readHandles();
  await info.attach('outline-first-corner-after-tool-change', {body:JSON.stringify(handles[0],null,2),contentType:'application/json'});
  // Put the selected grain's first corner in a measured clear region. A fixed
  // 120 px pan can leave every corner under the expanded tool-options row.
  const positionCorner=()=>host.evaluate(async host=>{
    const rect=host.getBoundingClientRect(), padding=48;
    const ui=[...document.querySelectorAll<HTMLElement>('[data-ui]')].map(node=>node.getBoundingClientRect())
      .filter(r=>r.width>0 && r.height>0);
    const destinations: {x:number;y:number}[]=[];
    for(let y=Math.max(0,rect.top)+padding;y<Math.min(innerHeight,rect.bottom)-padding;y+=24) {
      for(let x=Math.max(0,rect.left)+padding;x<Math.min(innerWidth,rect.right)-padding;x+=24) {
        if(ui.some(r=>x+padding>r.left && x-padding<r.right && y+padding>r.top && y-padding<r.bottom)) continue;
        const hit=document.elementFromPoint(x,y);
        if(hit && host.contains(hit) && !hit.closest('[data-ui]')) destinations.push({x,y});
      }
    }
    destinations.sort((a,b)=>Math.hypot(a.x-(rect.left+rect.width/2),a.y-(rect.top+rect.height/2))
      -Math.hypot(b.x-(rect.left+rect.width/2),b.y-(rect.top+rect.height/2)));
    const destination=destinations[0];
    if(!destination) throw new Error('Canvas layout leaves no clear 96 × 96 px region for outline dragging');
    const corner=host.querySelector<SVGCircleElement>('[data-testid="outline-vertex"]')!;
    const source=new DOMPoint(corner.cx.baseVal.value,corner.cy.baseVal.value).matrixTransform(corner.getScreenCTM()!);
    host.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:destination.x,clientY:destination.y,
      deltaX:source.x-destination.x || .01,deltaY:source.y-destination.y,deltaMode:0}));
    await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);
    return {source:{x:source.x,y:source.y},destination,clearRegions:destinations.length};
  });
  const positioning=await positionCorner();
  await waitForSettledOverlay(page);
  handles=await readHandles();
  await info.attach('outline-positioned-corner', {body:JSON.stringify({positioning,handles},null,2),contentType:'application/json'});
  const point=handles.find(point=>point.index===0 && point.clear);
  expect(point, 'an outline corner and its drag path must be exposed').toBeDefined();
  expect(point!.x).toBeCloseTo(positioning.destination.x,1);
  expect(point!.y).toBeCloseTo(positioning.destination.y,1);
  const vertex=page.getByTestId('outline-vertex').nth(point!.index);
  await page.mouse.move(point!.x,point!.y);
  await host.evaluate(host => host.addEventListener('pointerdown', e => { (host as HTMLElement).dataset.perfPointer=String((e as PointerEvent).pointerId); }, {once:true}));
  await page.mouse.down(); await page.mouse.move(point!.x+4,point!.y+4,{steps:4});
  await expect.poll(() => vertex.evaluate(node => [(node as SVGCircleElement).cx.baseVal.value,(node as SVGCircleElement).cy.baseVal.value])).not.toEqual(point!.local);
  await host.evaluate(host => host.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:Number((host as HTMLElement).dataset.perfPointer)})));
  await page.mouse.up();
  await expect.poll(() => vertex.evaluate(node => [(node as SVGCircleElement).cx.baseVal.value,(node as SVGCircleElement).cy.baseVal.value])).toEqual(point!.local);
  // Each in-page press needs a genuine active pointer for native capture.
  // Release it before Save/Undo so those real controls keep normal input.
  for (const kind of ['pan','zoom'] as const) for (const outcome of ['cancel','commit'] as const) {
    // Save and Undo can scroll the page; choose a clear destination afresh.
    const placed=await positionCorner();
    await waitForSettledOverlay(page);
    const original=await page.getByTestId('outline-vertex').evaluateAll(nodes=>nodes.map(node=>[(node as SVGCircleElement).cx.baseVal.value,(node as SVGCircleElement).cy.baseVal.value]));
    const heldAt=await vertex.evaluate(node=>{
      const c=node as SVGCircleElement,p=new DOMPoint(c.cx.baseVal.value,c.cy.baseVal.value).matrixTransform(c.getScreenCTM()!);
      return {x:p.x,y:p.y};
    });
    expect(heldAt.x).toBeCloseTo(placed.destination.x,1);
    expect(heldAt.y).toBeCloseTo(placed.destination.y,1);
    await page.mouse.move(heldAt.x,heldAt.y);
    await page.mouse.down();
    await host.evaluate(host=>host.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:Number((host as HTMLElement).dataset.perfPointer)})));
    let evidence;
    try {
      evidence=await host.evaluate(async (host, {kind,index,outcome}) => {
        const nextFrame=()=>new Promise(requestAnimationFrame), rect=host.getBoundingClientRect();
        host.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2,
          deltaX:kind==='pan'?-12.5:0,deltaY:kind==='pan'?-7.5:2,ctrlKey:kind==='zoom',deltaMode:0}));
        await nextFrame();
        // The input queue published in the same rAF; let Svelte update the layer transform.
        await Promise.resolve();
        const moving=host.querySelector('[data-testid="overlay-layer"]')!.getAttribute('data-moving');
        const c=host.querySelectorAll<SVGCircleElement>('[data-testid="outline-vertex"]')[index];
        const p=new DOMPoint(c.cx.baseVal.value,c.cy.baseVal.value).matrixTransform(c.getScreenCTM()!);
        const expectedPoint=new DOMPoint(p.x+4,p.y+4).matrixTransform(c.getScreenCTM()!.inverse());
        const expected=[expectedPoint.x,expectedPoint.y];
        const clear=[0,1,2,3,4].every(d=>!!document.elementFromPoint(p.x+d,p.y+d)?.closest('[data-view]'));
        const pointerId=Number((host as HTMLElement).dataset.perfPointer), local=[c.cx.baseVal.value,c.cy.baseVal.value];
        if (!clear) throw new Error('Post-navigation corner is covered by UI');
        host.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerId,pointerType:'mouse',button:0,buttons:1,clientX:p.x,clientY:p.y}));
        host.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId,pointerType:'mouse',buttons:1,clientX:p.x+4,clientY:p.y+4}));
        await nextFrame(); await Promise.resolve();
        const changed=[c.cx.baseVal.value,c.cy.baseVal.value];
        host.dispatchEvent(new PointerEvent(outcome==='cancel'?'pointercancel':'pointerup',{bubbles:true,pointerId,pointerType:'mouse',button:0,buttons:0,clientX:p.x+4,clientY:p.y+4}));
        await nextFrame();
        const finished=host.querySelectorAll<SVGCircleElement>('[data-testid="outline-vertex"]')[index];
        return {kind,outcome,moving,local,changed,expected,finished:[finished.cx.baseVal.value,finished.cy.baseVal.value]};
      }, {kind,index:point!.index,outcome});
    } finally { await page.mouse.up(); }
    await info.attach(`outline-immediate-${kind}-${outcome}`, {body:JSON.stringify(evidence,null,2),contentType:'application/json'});
    expect(evidence.moving).toBe('true');
    expect(evidence.changed).not.toEqual(evidence.local);
    expect(evidence.changed[0]).toBeCloseTo(evidence.expected[0],2);
    expect(evidence.changed[1]).toBeCloseTo(evidence.expected[1],2);
    if(outcome==='cancel') expect(evidence.finished).toEqual(evidence.local);
    else {
      expect(evidence.finished).not.toEqual(evidence.local);
      const edited=JSON.parse(await saveImageProject(page)).grainatlas_ui;
      expect(edited.grains.a.find((grain: Grain)=>grain.id===target.grain.id).polygon_um).not.toEqual(target.grain.polygon_um);
      expect(edited.grains.a.filter((grain: Grain)=>grain.id!==target.grain.id)).toEqual(before.grains.a.filter((grain: Grain)=>grain.id!==target.grain.id));
      expect(edited.spots).toEqual(before.spots);
      const undo=page.getByRole('button',{name:'Undo',exact:true});
      await expect(undo).toBeEnabled();
      await undo.click();
    }
    await expect.poll(()=>page.getByTestId('outline-vertex').evaluateAll(nodes=>nodes.map(node=>[(node as SVGCircleElement).cx.baseVal.value,(node as SVGCircleElement).cy.baseVal.value]))).toEqual(original);
    const restored=JSON.parse(await saveImageProject(page)).grainatlas_ui;
    expect(restored.grains).toEqual(before.grains); expect(restored.spots).toEqual(before.spots);
  }
  await page.getByTestId('tool-add-grain').click();
  await page.getByTestId('add-mode-draw').click();
  const [drawTarget] = await currentTargets(page, fixture.grains.filter((_, i) => i%3 !== 0), true);
  expect(drawTarget).toBeDefined();
  for(const [dx,dy] of [[-8,-8],[8,-8],[8,8],[-8,8]]) await page.mouse.click(drawTarget.x+dx,drawTarget.y+dy);
  await page.keyboard.press('Enter');
  const preview=page.getByTestId('add-grain-preview'); await expect(preview).toHaveCount(1);
  const points=await preview.getAttribute('points');
  await host.focus(); await page.keyboard.press('+'); await page.keyboard.press('-');
  await trace(page,'drag');
  expect(await preview.getAttribute('points')).toBe(points);
  await page.keyboard.press('Escape'); await expect(preview).toHaveCount(0);
  const after=JSON.parse(await saveImageProject(page)).grainatlas_ui;
  expect(after.grains).toEqual(before.grains); expect(after.spots).toEqual(before.spots); expect(fixture.unexpected).toEqual([]);
});
