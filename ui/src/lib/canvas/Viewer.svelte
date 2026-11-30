<script lang="ts">
  // The infinite canvas: a 2D canvas drawing the pyramid level closest to the
  // current zoom (or a live preview of the whole mosaic while a photometric
  // control moves), plus an SVG overlay in mosaic-pixel coordinates. Without a
  // mosaic (an area not stitched yet) only the overlay is drawn, over `extent`.
  // Gestures come from ./gestures.ts, shared with every image view: mouse wheel
  // zooms about the cursor, two-finger scroll pans, pinch zooms (ctrl+wheel in
  // Chromium, gesture events in WebKit), drag pans, double-click fits, arrows
  // nudge; a click without movement goes to the active tool.
  import { flushSync, onMount, untrack, type Snippet } from 'svelte';
  import { registerZoomView } from '../zoom';
  import type { Core, RawImage } from '../core/core';
  import { imageTransform, identity, applyAffine, pointBounds } from '../image-edits';
  import ImageEditOverlay from '../../components/ImageEditOverlay.svelte';
  import type { AreaImageEdits } from '../core/types';
  import type { MosaicJson } from '../core/types';
  import { TileCache, type Tile } from './tiles';
  import { type View, fit, matrix, rotateAt, toMosaic, zoomAt } from './view';
  import { attachGestures, type ViewPoint } from './gestures';
  import { timed } from '../sync-perf';
  import { ringLuminance, RingPixels } from './contrast';
  import { framePaint } from './frame-paint';
  import { overlayCamera, overlayDelta, OVERLAY_MARGIN } from './overlay-camera';
  import { screenTransform } from './screen-transform';
  import { animatedView } from './animated-view';

  /** A point on the canvas: `x`, `y` in mosaic pixels, `sx`, `sy` on screen. */
  export type CanvasPoint = ViewPoint;

  let {
    core,
    areaId,
    mosaic,
    extent,
    lut,
    version = 0,
    preview = null,
    onlevel,
    ondraw,
    view = $bindable(),
    overlayView = $bindable(),
    cameraMoving = $bindable(false),
    cursor = 'default',
    overlay,
    grainOverlay,
    imageControls,
    screenOverlay,
    movingOverlay,
    pointerOverlay,
    onpress,
    ondrag,
    onrelease,
    oncancel,
    onclick,
    ondblclick,
    onhover,
    canNudge,
    rotate = true,
    imageEdits,
    umPerPx = 1,
  }: {
    /** Where pyramid tiles come from: the core, or a published bundle on a server. */
    core: Pick<Core, 'pyramidTile'>;
    areaId: string;
    mosaic: MosaicJson | null;
    /** Size in mosaic pixels when there is no mosaic. */
    extent?: { w: number; h: number };
    lut: Uint8Array;
    version?: number;
    /** Live preview: the whole mosaic at pyramid `level`; drawn instead of the tiles while `over === version`. */
    preview?: { level: number; img: RawImage; over: number } | null;
    /** The pyramid level drawn (on change). */
    onlevel?: (level: number) => void;
    /** The displayed pixels changed, including asynchronously loaded tiles. */
    ondraw?: () => void;
    view?: View;
    /** Frozen rendering camera; the tool/hit-testing camera remains live. */
    overlayView?: View;
    cameraMoving?: boolean;
    cursor?: string;
    overlay?: Snippet<[View]>;
    /** Dense grain geometry has an independent paint root from committed spots. */
    grainOverlay?: Snippet<[View]>;
    /** Crop handles and brush cursor stay above image shading. */
    imageControls?: Snippet<[View]>;
    screenOverlay?: Snippet<[View]>;
    /** Transient geometry, painted independently of the static outlines and image. */
    movingOverlay?: Snippet<[View]>;
    /** Small independent HTML/SVG surface for a moving tool cursor. */
    pointerOverlay?: Snippet<[View]>;
    onpress?: (p: CanvasPoint) => boolean;
    ondrag?: (p: CanvasPoint) => void;
    onrelease?: (p: CanvasPoint) => void;
    oncancel?: () => void;
    onclick?: (p: CanvasPoint) => void;
    /** Return true when handled; otherwise a double-click fits the view. */
    ondblclick?: (p: CanvasPoint) => boolean | void;
    onhover?: (p: CanvasPoint | null) => void;
    /** Arrow keys pan unless this returns false. */
    canNudge?: () => boolean;
    /** Rotation gestures (default on). */
    rotate?: boolean;
    imageEdits?: AreaImageEdits;
    umPerPx?: number;
  } = $props();

  let host: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let overlayRoot: SVGGElement;
  let cache: TileCache | null = null;
  let size = $state({ w: 800, h: 600 });
  let tileScene = 0;
  const ringPixels = new RingPixels();
  let composite = $state(true);

  const ext = $derived(mosaic ? { w: mosaic.w, h: mosaic.h } : (extent ?? { w: 1, h: 1 }));
  const orientation = $derived(imageEdits ? imageTransform(imageEdits, [ext.w, ext.h], umPerPx) : identity);
  const v = $derived<View>({ ...(view ?? fittedView()), image: orientation });
  $effect(() => {
    const m=orientation;
    if (view && JSON.stringify(view.image) !== JSON.stringify(m)) {
      const old=view.image??identity;
      // Moving crop handles changes the pivot, not the image under the pointer.
      const sameAxes=old.slice(0,4).every((n,i)=>Math.abs(n-m[i])<1e-12);
      view={...view,cx:view.cx+(sameAxes?m[4]-old[4]:0),cy:view.cy+(sameAxes?m[5]-old[5]:0),image:m};
    }
  });
  let previewBmp: ImageBitmap | null = null;
  let previewFor: unknown = null;
  let lastLevel = -1;

  // The preview as a bitmap through the display LUT (rebuilt when either changes).
  $effect(() => {
    const p = preview, l = lut;
    if (!p) {
      previewBmp?.close();
      previewBmp = null;
      previewFor = null;
      schedule();
      return;
    }
    const tag = {};
    previewFor = tag;
    const rgba = new Uint8ClampedArray(p.img.w * p.img.h * 4);
    const d = p.img.data;
    for (let i = 0, j = 0; i < d.length; i++, j += 4) {
      const g = l[d[i]];
      rgba[j] = rgba[j + 1] = rgba[j + 2] = g;
      rgba[j + 3] = 255;
    }
    createImageBitmap(new ImageData(rgba, p.img.w, p.img.h)).then((b) => {
      if (previewFor !== tag) {
        b.close();
        return;
      }
      previewBmp?.close();
      previewBmp = b;
      schedule();
    });
  });
  const rendered = $derived(overlayView ?? v);
  // Keep tile detail with the frozen paint, then select final detail at settle.
  const lodZoom = $derived(composite ? rendered.zoom : v.zoom);
  const m = $derived(matrix(rendered));
  const delta = $derived(overlayDelta(v, rendered));
  const toolTransform = screenTransform(() => {
    // Flush/read only when a camera or the host bounds changed, never for each
    // vertex/path sample. Retain the rendered origin and browser precision.
    return timed('tool.screen-transform', () => {
      flushSync();
      const inverse = overlayRoot?.getScreenCTM()?.inverse();
      if (!inverse) return null;
      const transform: [number, number, number, number, number, number] =
        [inverse.a, inverse.b, inverse.c, inverse.d, inverse.e, inverse.f];
      return transform.every(Number.isFinite) ? transform : null;
    });
  });
  const camera = overlayCamera({
    read: () => untrack(() => v),
    publish: (next) => { view = next; },
    render: (next, moving) => timed(moving ? 'camera.overlay-start' : 'camera.settle', () => { overlayView = next; cameraMoving = moving; }),
  });
  $effect(() => { if (!cameraMoving) overlayView = v; });

  function setView(nv: View) {
    if (composite) camera.move(nv); else camera.immediate(nv);
  }

  let zoomAnimating = $state(false);
  let gestureActive = false;
  const navigation = animatedView(() => untrack(() => v), next => {
    setView(next);
    imageFrame.flush();
  }, { onanimating: active => {
    zoomAnimating = active;
    camera.hold(active || gestureActive);
  } });

  const imageFrame = framePaint(
    () => [v, lodZoom, cache, tileScene, size, lut, mosaic, previewBmp, preview, version, areaId], draw);
  function schedule() { imageFrame.schedule(); }

  function draw() {
    if (!canvas || !cache) return;
    try {
      timed('drag.image-draw', () => drawImage(cache!));
    } finally {
      ringPixels.clear();
      ondraw?.();
    }
  }

  function drawImage(cache: TileCache) {
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(size.w * dpr), H = Math.round(size.h * dpr);
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = getComputedStyle(host).getPropertyValue('--image-bg').trim() || '#05070b';
    ctx.fillRect(0, 0, W, H);
    if (!mosaic) return;
    const levels = mosaic.levels;
    if (!levels.length) return;
    const vv = v;
    const maxL = levels.length - 1;
    const L = Math.max(0, Math.min(maxL, Math.floor(Math.log2(1 / (lodZoom * dpr)))));
    if (L !== lastLevel) {
      lastLevel = L;
      onlevel?.(L);
    }
    ctx.setTransform(...matrix(vv, dpr));
    ctx.imageSmoothingEnabled = vv.zoom * dpr < 1;
    ctx.imageSmoothingQuality = 'high';
    // Live preview: alone while it is newer than the tiles, else as a backdrop while they load.
    const drawPreview = () => {
      if (!previewBmp || !preview) return;
      const f = 1 << preview.level;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(previewBmp, 0, 0, previewBmp.width * f, previewBmp.height * f);
      ctx.imageSmoothingEnabled = vv.zoom * dpr < 1;
    };
    if (previewBmp && preview && preview.over === version) {
      drawPreview();
      return;
    }
    // Visible mosaic bounds.
    const corners = [toMosaic(vv, 0, 0), toMosaic(vv, size.w, 0), toMosaic(vv, 0, size.h), toMosaic(vv, size.w, size.h)];
    const x0 = Math.max(0, Math.min(...corners.map((c) => c[0])));
    const y0 = Math.max(0, Math.min(...corners.map((c) => c[1])));
    const x1 = Math.min(mosaic.w, Math.max(...corners.map((c) => c[0])));
    const y1 = Math.min(mosaic.h, Math.max(...corners.map((c) => c[1])));
    if (x1 <= x0 || y1 <= y0) { cache.viewport([]); return; }
    const T = mosaic.tile_size;
    const span = T * (1 << L);
    const info = levels[L];
    const eps = 0.5 / (vv.zoom * dpr); // hide hairline gaps between tiles
    const r0 = Math.floor(y0 / span), r1 = Math.min(info.rows - 1, Math.floor(y1 / span));
    const c0 = Math.floor(x0 / span), c1 = Math.min(info.cols - 1, Math.floor(x1 / span));
    const visible: Tile[] = [];
    for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) visible.push({ area: areaId, level: L, col, row });
    const midCol = (x0 + x1) / 2 / span - .5, midRow = (y0 + y1) / 2 / span - .5;
    visible.sort((a, b) => (a.col-midCol)**2 + (a.row-midRow)**2 - (b.col-midCol)**2 - (b.row-midRow)**2);
    // Warm the overview as well as visible detail. A full pyramid's last level
    // fits one tile; nonstandard multi-tile last levels still use visible bounds.
    const coarse: Tile[] = [];
    if (L !== maxL) {
      const coarseSpan = T * 2 ** maxL, last = levels[maxL];
      for (let row = Math.floor(y0/coarseSpan); row <= Math.min(last.rows-1, Math.floor(y1/coarseSpan)); row++)
        for (let col = Math.floor(x0/coarseSpan); col <= Math.min(last.cols-1, Math.floor(x1/coarseSpan)); col++)
          coarse.push({ area: areaId, level: maxL, col, row });
    }
    cache.viewport([...coarse, ...visible]);
    for (const t of coarse) cache.get(t.area, t.level, t.col, t.row);
    const got = new Map<string, ImageBitmap | null>();
    for (const t of visible) got.set(`${t.col}/${t.row}`, cache.get(t.area, t.level, t.col, t.row));
    // The backdrop only while some visible tile is still loading.
    if ([...got.values()].some((b) => !b)) drawPreview();
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const b = got.get(`${c}/${r}`);
        if (b) {
          ctx.drawImage(b, c * span, r * span, b.width * (1 << L) + eps, b.height * (1 << L) + eps);
        } else {
          // Fallback: the nearest coarser level already loaded.
          for (let k = L + 1; k <= maxL; k++) {
            const f = 1 << (k - L);
            const pc = Math.floor(c / f), pr = Math.floor(r / f);
            const pb = cache.peek(areaId, k, pc, pr);
            if (!pb) continue;
            const sub = T / f;
            const sx = (c % f) * sub, sy = (r % f) * sub;
            const sw = Math.min(sub, pb.width - sx), sh = Math.min(sub, pb.height - sy);
            if (sw > 0 && sh > 0) ctx.drawImage(pb, sx, sy, sw, sh, c * span, r * span, sw * (1 << k) + eps, sh * (1 << k) + eps);
            break;
          }
        }
      }
    }
  }

  $effect(() => {
    core;
    cache?.clear();
    cache = new TileCache(core);
    cache.onLoad = () => { tileScene++; schedule(); };
    cache.setLut(untrack(() => lut));
    schedule();
  });
  $effect(() => {
    cache?.setLut(lut);
    schedule();
  });
  let seen = '';
  $effect(() => {
    const key = `${version}/${areaId}`;
    if (key !== seen) {
      if (seen) cache?.clear();
      seen = key;
    }
    schedule();
  });
  $effect(() => {
    v;
    lodZoom;
    schedule();
  });

  onMount(() => {
    // A keyed area replacement must not inherit the previous area's frozen camera.
    overlayView = v;
    cameraMoving = false;
    // Diagnostic A/B path for the browser harness, never a user GPU setting.
    composite = !(window as Window & { __GRAINATLAS_LIVE_OVERLAY__?: boolean }).__GRAINATLAS_LIVE_OVERLAY__;
    const unregisterZoom = registerZoomView(host, { zoomBy, fit: fitAll });
    const ro = new ResizeObserver(() => {
      const r = host.getBoundingClientRect();
      const old = size;
      size = { w: Math.max(1, r.width), h: Math.max(1, r.height) };
      navigation.clear();
      camera.immediate(view ? { ...view, w: size.w, h: size.h } : fittedView());
      if (old.w !== size.w || old.h !== size.h) schedule();
    });
    ro.observe(host);
    const detach = attachGestures({
      host,
      navigation,
      getView: () => v,
      setView,
      onviewframe: () => imageFrame.flush(),
      fit: () => fitAll(),
      rotate,
      oncameraactive: (active) => { gestureActive = active; camera.hold(active || zoomAnimating); },
      beforepress: () => flushSync(() => camera.settle()),
      contentTransform: bounds => toolTransform(v, rendered, bounds),
      onpress: (p) => onpress?.(p) ?? false,
      ondrag: (p) => ondrag?.(p),
      onrelease: (p) => onrelease?.(p),
      oncancel: () => oncancel?.(),
      onclick: (p) => onclick?.(p),
      ondblclick: (p) => ondblclick?.(p),
      onhover: (p) => onhover?.(p),
      canNudge: () => canNudge?.() ?? true,
    });
    return () => {
      unregisterZoom();
      ro.disconnect();
      detach();
      navigation.dispose();
      camera.dispose();
      imageFrame.dispose();
      ringPixels.clear();
      cache?.clear();
      previewFor = null;
      previewBmp?.close();
    };
  });

  // Public helpers for toolbars.
  /** Screen CSS pixels relative to the Viewer, sampling the displayed ring. */
  export function luminanceAt(sx: number, sy: number, r: number): number | null {
    return canvas ? ringLuminance(canvas, sx, sy, r, window.devicePixelRatio || 1, ringPixels) : null;
  }
  export function settleOverlay() {
    navigation.cancelZoom();
    navigation.frame.flush();
    camera.settle();
  }
  export function zoomBy(f: number) {
    navigation.zoomBy(f, size.w / 2, size.h / 2);
  }
  export function rotateBy(rad: number) {
    navigation.cancelZoom();
    navigation.frame.flush();
    setView(rotateAt(v, size.w / 2, size.h / 2, rad));
  }
  function fittedView(): View {
    const b=pointBounds([[0,0],[ext.w,0],[0,ext.h],[ext.w,ext.h]].map(p => applyAffine(orientation,p as [number,number])));
    return {...fit(size.w,size.h,b[2]-b[0],b[3]-b[1]),cx:(b[0]+b[2])/2,cy:(b[1]+b[3])/2,image:orientation};
  }
  export function fitAll() {
    navigation.clear();
    camera.immediate(fittedView());
  }
  export function centerOn(x: number, y: number, zoom?: number) {
    navigation.clear();
    const p=applyAffine(orientation,[x,y]);
    camera.immediate({ ...v, cx: p[0], cy: p[1], zoom: zoom ?? v.zoom });
  }
  export function oneToOne() {
    navigation.cancelZoom();
    const current = navigation.frame.get();
    navigation.clear();
    camera.immediate(zoomAt(current, size.w / 2, size.h / 2, 1 / (current.zoom * (window.devicePixelRatio || 1))));
  }
</script>

<div
  class="viewer"
  bind:this={host}
  style:cursor
  role="application"
  aria-label="Mosaic canvas"
  tabindex="-1"
  data-view
  data-zoom-animating={zoomAnimating}
>
  <canvas bind:this={canvas} style:width="{size.w}px" style:height="{size.h}px"></canvas>
  <div class="overlay-layer" class:composited={composite} data-testid="overlay-layer" data-moving={cameraMoving} data-renderer={composite ? 'composited-svg' : 'live-svg'}
    style:--overlay-margin="{OVERLAY_MARGIN}px"
    style:transform="matrix3d({delta[0]}, {delta[1]}, 0, 0, {delta[2]}, {delta[3]}, 0, 0, 0, 0, 1, 0, {delta[4]}, {delta[5]}, 0, 1)">
    {#if grainOverlay}
      <div class="paint-surface" data-testid="grain-paint-surface">
        <svg class="overlay" width={size.w} height={size.h}>
          <g transform="matrix({m.join(' ')})">{@render grainOverlay(rendered)}</g>
        </svg>
      </div>
    {/if}
    <div class:paint-surface={!!grainOverlay} data-testid="spot-paint-surface">
      <svg class="overlay" width={size.w} height={size.h}>
        <g bind:this={overlayRoot} transform="matrix({m.join(' ')})">
          {@render overlay?.(rendered)}
          {#if imageEdits}<g transform="scale({1/umPerPx})"><ImageEditOverlay edits={imageEdits} width={ext.w*umPerPx} height={ext.h*umPerPx} /></g>{/if}
          {@render imageControls?.(rendered)}
        </g>
      </svg>
    </div>
  </div>
  {#if screenOverlay}<svg class="screen-overlay" width={size.w} height={size.h}>{@render screenOverlay(v)}</svg>{/if}
  {@render pointerOverlay?.(v)}
  {#if movingOverlay}
    <svg class="overlay moving-overlay" width={size.w} height={size.h} aria-hidden="true">
      <g transform="matrix({matrix(v).join(' ')})">{@render movingOverlay(v)}</g>
    </svg>
  {/if}
</div>

<style>
  .viewer {
    position: absolute;
    inset: 0;
    overflow: hidden;
    touch-action: none;
    background: var(--image-bg);
  }
  canvas {
    position: absolute;
    inset: 0;
    display: block;
  }
  .overlay-layer {
    position: absolute;
    inset: calc(-1 * var(--overlay-margin));
    transform-origin: var(--overlay-margin) var(--overlay-margin);
    contain: paint;
  }
  .composited { will-change: transform; }
  .overlay-layer .overlay { inset: var(--overlay-margin); }
  .paint-surface {
    position: absolute;
    inset: 0;
    contain: paint;
    transform: translateZ(0);
  }
  .screen-overlay { pointer-events: none; }
  .overlay, .screen-overlay {
    position: absolute;
    inset: 0;
    overflow: visible;
  }
  .moving-overlay {
    pointer-events: none;
    contain: strict;
    /* Isolate transient SVG paint from the dense static SVG and tile canvas.
       Chromium/WebKit may composite this surface; no WebGL requirement. */
    transform: translateZ(0);
  }
  .overlay :global(*) {
    vector-effect: non-scaling-stroke;
  }
  .viewer, .viewer :global(*) {
    user-select: none;
    -webkit-user-select: none;
    -webkit-user-drag: none;
  }
</style>
