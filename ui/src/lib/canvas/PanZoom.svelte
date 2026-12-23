<script lang="ts">
  // Pan and zoom for any content of a known size (the layout page preview),
  // with the same gestures and feel as the mosaic views (./gestures.ts). No
  // rotation; the content is fitted on mount and whenever `fitKey` changes.
  import { flushSync, onMount, untrack, type Snippet } from 'svelte';
  import { attachGestures, type GestureOptions } from './gestures';
  import { type View, fit, matrix } from './view';
  import { animatedView } from './animated-view';
  import { registerZoomView } from '../zoom';
  import {SharpPrintView} from '../print-zoom';
  import {composeAffine,inverseAffine} from '../image-edits';

  let { w, h, fitKey = '', layoutKey = '', onfit = (_key: string) => {}, label = 'Preview', children, gestures = {} }: { w: number; h: number; fitKey?: string; layoutKey?: string; onfit?: (key: string) => void; label?: string; children: Snippet; gestures?: Partial<Pick<GestureOptions, 'onpress' | 'ondrag' | 'onrelease' | 'oncancel' | 'ondblclick' | 'canNudge'>> } = $props();

  let host = $state<HTMLDivElement>();
  let size = $state({ w: 0, h: 0 });
  let view = $state<View>(fit(1, 1, 1, 1));
  let zoomAnimating = $state(false);
  const sharpView=new SharpPrintView(()=>untrack(()=>view),next=>{view=next;},()=>Math.max(w,h)*devicePixelRatio,
    request=>host?.dispatchEvent(new CustomEvent('print-before-zoom',{detail:request})),
    waiting=>host?.dispatchEvent(new Event(waiting?'print-zoom-delayed':'print-zoom-ready')));
  const navigation = animatedView(() => untrack(() => sharpView.get()), next => sharpView.set(next),
    { onanimating: active => { zoomAnimating = active; } });
  const m = $derived(matrix(view));
  $effect(()=>{void m;window.dispatchEvent(new Event('print-viewport'));});

  let fitted = $state('');
  const fitIdentity = $derived(JSON.stringify([fitKey, layoutKey, w, h]));
  const fitReady = $derived(fitted === fitIdentity);

  function fitAll() {
    if (!host) return;
    // Read the actual mounted workspace, including its toolbar and page rail.
    // No default viewport, observer or animation frame supplies the first fit.
    const r = host.getBoundingClientRect();
    size = { w: Math.max(1, r.width), h: Math.max(1, r.height) };
    if (fitted) gestures.oncancel?.();
    sharpView.clear();
    navigation.clear();
    view = fit(size.w, size.h, w, h);
    fitted = fitIdentity;
    onfit(layoutKey);
  }

  $effect(() => {
    const node = host;
    void fitIdentity;
    if (node) untrack(fitAll);
  });

  onMount(() => {
    const node = host!;
    const unregisterZoom = registerZoomView(node, { zoomBy, fit: fitAll });
    const ro = new ResizeObserver(entries => {
      const r = entries[0]?.contentRect;
      if (!r || (r.width === size.w && r.height === size.h)) return;
      // ResizeObserver runs before paint. Commit the camera in this delivery,
      // including after window/side-panel changes, rather than in a later frame.
      flushSync(fitAll);
    });
    ro.observe(node);
    const detach = attachGestures({ host: node, navigation, getView: () => sharpView.get(), setView: (v) => sharpView.set(v), fit: fitAll, rotate: false,
      contentTransform:r=>composeAffine(inverseAffine(matrix(untrack(()=>view))),[1,0,0,1,-r.left,-r.top]),
      onpress: p => {sharpView.clear();navigation.clear();return !fitReady || (gestures.onpress?.(p) ?? false);}, ondrag: p => gestures.ondrag?.(p), onrelease: p => gestures.onrelease?.(p),
      oncancel: () => gestures.oncancel?.(), ondblclick: p => fitReady && gestures.ondblclick?.(p), canNudge: () => gestures.canNudge?.() ?? true });
    return () => {
      unregisterZoom();
      ro.disconnect();
      detach();
      sharpView.clear();
      navigation.dispose();
    };
  });

  export function zoomBy(f: number) {
    navigation.zoomBy(f, size.w / 2, size.h / 2);
  }
  export { fitAll };
</script>

<div class="panzoom" bind:this={host} role="application" aria-label={label} data-view inert={!fitReady} aria-busy={!fitReady} data-print-fit-ready={fitReady} data-zoom-animating={zoomAnimating}>
  <div class="content" style:width="{w}px" style:height="{h}px" style:transform="matrix({m.join(',')})">
    {@render children()}
  </div>
</div>

<style>
  .panzoom {
    position: absolute;
    inset: 0;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    cursor: grab;
  }
  .panzoom:active {
    cursor: grabbing;
  }
  .content {
    position: absolute;
    left: 0;
    top: 0;
    transform-origin: 0 0;
  }
  .content :global(img) {
    -webkit-user-drag: none;
    pointer-events: none;
  }
</style>
