<script lang="ts">
  import { untrack } from 'svelte';
  import { toneWork } from '../lib/tone-work';
  import { midpoint, midpointGamma, remapBins, clipping, identityLut } from '../lib/tone-controls';
  let { bins, black = $bindable(0), white = $bindable(1), gamma = $bindable(1), lut = identityLut(), onchange, onstart, onend, onclipping }: {
    bins: Uint32Array | null;
    black?: number;
    white?: number;
    gamma?: number;
    lut?: Uint8Array;
    onchange?: () => void;
    onstart?: () => void;
    onend?: () => void;
    onclipping?: (v: boolean) => void;
  } = $props();
  const W = 280, H = 72, RAIL_H = 17;
  let el: SVGSVGElement;
  type Handle = 'black' | 'gamma' | 'white';
  let drag = $state<Handle | null>(null);
  let focused = $state<Handle | null>(null);
  let origin = 0, start = 0;
  const mid = $derived(midpoint(black, white, gamma));
  let settled = $state.raw(untrack(() => ({ bins, lut })));
  const histogramWork = {};
  $effect(() => {
    const next = { bins, lut };
    toneWork.defer(histogramWork, () => { settled = next; });
    return () => toneWork.cancel(histogramWork);
  });
  const clips = $derived(clipping(settled.bins, settled.lut));
  function path(b: ArrayLike<number> | null) {
    if (!b)
      return '';
    const logs = Array.from(b, Math.log1p), max = Math.max(...logs, 1);
    return logs.map((n, i) => `${i ? 'L' : 'M'}${i / 255 * W} ${H - 1 - n / max * (H - 6)}`).join(' ');
  }
  function hitBox(x: number) {
    const cx = x * W;
    const left = Math.max(-4, cx - 11);
    const right = Math.min(W + 4, cx + 11);
    return { x: left, width: right - left };
  }
  const origPath = $derived(path(settled.bins));
  const adjusted = $derived(remapBins(settled.bins, settled.lut));
  const adjPath = $derived(settled.bins ? path(adjusted) : '');
  function position(e: PointerEvent) {
    const r = el.getBoundingClientRect();
    return (e.clientX - r.left) / r.width;
  }
  function set(h: Handle, x: number) {
    if (h === 'black')
      black = Math.max(0, Math.min(white - .0001, x));
    else if (h === 'white')
      white = Math.min(1, Math.max(black + .0001, x));
    else
      gamma = midpointGamma(x, black, white);
    onchange?.();
  }
  function down(e: PointerEvent, h: Handle) {
    e.preventDefault();
    onstart?.();
    drag = h;
    origin = position(e);
    start = h === 'black' ? black : h === 'white' ? white : mid;
    // Keep clicks on the handle so its double-click reset receives them.
    (e.currentTarget as SVGGElement).setPointerCapture(e.pointerId);
    onclipping?.(e.altKey);
  }
  function move(e: PointerEvent) {
    if (drag) {
      set(drag, start + (position(e) - origin) * (e.shiftKey ? .1 : 1));
      onclipping?.(e.altKey);
    }
  }
  function end() {
    if (!drag)
      return;
    drag = null;
    onclipping?.(false);
    onend?.();
  }
  function reset(h: Handle) {
    onstart?.();
    if (h === 'gamma')
      gamma = 1;
    else
      set(h, h === 'black' ? 0 : 1);
    onchange?.();
    onend?.();
  }
  function key(e: KeyboardEvent, h: Handle) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home'].includes(e.key))
      return;
    e.preventDefault();
    if (e.key === 'Home') {
      reset(h);
      return;
    }
    onstart?.();
    const d = (e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 1) * (e.shiftKey ? 10 : 1) / 255;
    set(h, (h === 'black' ? black : h === 'white' ? white : mid) + d);
    onend?.();
  }
</script>
<div class="hist-wrap">
  <div class="surface-opaque hist-frame">
    <svg class="hist" viewBox="0 0 {W} {H}" preserveAspectRatio="none" aria-hidden="true">
      <line x1={W * 0.25} x2={W * 0.25} y1="0" y2={H} stroke="var(--plot-grid)" stroke-width="1" vector-effect="non-scaling-stroke" />
      <line x1={W * 0.5} x2={W * 0.5} y1="0" y2={H} stroke="var(--plot-grid)" stroke-width="1" vector-effect="non-scaling-stroke" />
      <line x1={W * 0.75} x2={W * 0.75} y1="0" y2={H} stroke="var(--plot-grid)" stroke-width="1" vector-effect="non-scaling-stroke" />
      {#if black > 0}<rect x="0" y="0" width={black * W} height={H} fill="var(--plot-axis)" opacity="0.08" />{/if}
      {#if white < 1}<rect x={white * W} y="0" width={(1 - white) * W} height={H} fill="var(--plot-axis)" opacity="0.08" />{/if}
      {#if origPath}<path d="M0 {H} {origPath.replace(/^M/,'L')} L{W} {H} Z" fill="var(--plot-axis)" opacity="0.24" />{/if}
      {#if adjPath}<path d={adjPath} fill="none" stroke="var(--accent)" stroke-width="1.35" stroke-linejoin="round" vector-effect="non-scaling-stroke" />{/if}
      {#each ['black','gamma','white'] as h}
        {@const handle = h as Handle}
        {@const x = handle === 'black' ? black : handle === 'white' ? white : mid}
        {@const active = drag === handle || focused === handle}
        <line x1={x * W} x2={x * W} y1="0" y2={H}
          stroke={active ? 'var(--accent)' : 'var(--plot-axis)'}
          stroke-width={active ? 1.25 : 1}
          opacity={active ? 0.85 : h === 'gamma' ? 0.2 : 0.28}
          vector-effect="non-scaling-stroke" />
      {/each}
    </svg>
    <div class="tone-ramp" aria-hidden="true"></div>
  </div>
  <svg bind:this={el} class="levels-rail" viewBox="0 0 {W} {RAIL_H}" preserveAspectRatio="none" role="group" aria-label="Levels histogram" onpointermove={move} onpointerup={end} onpointercancel={end} onlostpointercapture={end}>
    {#each ['black','gamma','white'] as h}
      {@const handle = h as Handle}
      {@const x = handle === 'black' ? black : handle === 'white' ? white : mid}
      {@const hit = hitBox(x)}
      <g class="handle" class:handle-black={handle === 'black'} class:handle-gamma={handle === 'gamma'} class:handle-white={handle === 'white'} class:active={drag === handle} role="slider" tabindex="0" aria-label="{h} level" aria-valuemin={h==='gamma'?.1:0} aria-valuemax={h==='gamma'?5:1} aria-valuenow={h==='gamma'?gamma:x} data-testid="levels-{h}" onpointerdown={e=>down(e,handle)} onkeydown={e=>key(e,handle)} ondblclick={()=>reset(handle)} onfocus={()=>focused=handle} onblur={()=>{if(focused===handle)focused=null;}}>
        <rect x={hit.x} y="0" width={hit.width} height={RAIL_H} fill="transparent" />
        <rect class="focus-ring" x={Math.max(-5, Math.min(W - 8, x * W - 6.5))} y="0.5" width="13" height="12" rx="2.5" vector-effect="non-scaling-stroke" />
        <path class="tri" d="M{x*W} 1.5 L{x*W+4.8} 10.5 L{x*W-4.8} 10.5 Z" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
      </g>
    {/each}
  </svg>
  <div class="faint small clipping" data-testid="tone-clipping-readout">
    <span class:warn={clips.black > 0.5}>{clips.black.toFixed(2)}% black</span>
    <span class="drag-val">{drag ? `${drag} ${drag==='gamma'?gamma.toFixed(2):Math.round((drag==='black'?black:white)*255)}` : ''}</span>
    <span class:warn={clips.white > 0.5}>{clips.white.toFixed(2)}% white</span>
  </div>
</div>
<style>
  .hist-wrap {
    display: grid;
    gap: 0;
    min-width: 0;
  }
  .hist-frame {
    overflow: hidden;
    border-radius: calc(var(--radius-sm) - 2px);
  }
  .hist {
    width: 100%;
    height: 72px;
    display: block;
  }
  .tone-ramp {
    height: 2px;
    background: linear-gradient(to right, var(--image-bg), var(--ov-spot-selected));
    opacity: 0.35;
  }
  .levels-rail {
    width: calc(100% - 2px);
    margin-inline: 1px;
    height: 17px;
    display: block;
    touch-action: none;
    overflow: visible;
  }
  .handle {
    cursor: ew-resize;
    outline: none;
  }
  .handle:focus-visible {
    outline: none;
  }
  .focus-ring {
    fill: none;
    stroke: var(--accent);
    stroke-width: 1.6;
    opacity: 0;
    pointer-events: none;
  }
  .handle:focus-visible .focus-ring {
    opacity: 1;
  }
  .handle-black .tri {
    fill: var(--image-bg);
    stroke: var(--text-muted);
    stroke-width: 1.1;
  }
  .handle-gamma .tri {
    fill: var(--text-faint);
    stroke: var(--text-muted);
    stroke-width: 1.1;
  }
  .handle-white .tri {
    fill: var(--ov-spot-selected);
    stroke: var(--text-muted);
    stroke-width: 1.2;
  }
  .handle:hover .tri,
  .handle.active .tri,
  .handle:focus-visible .tri {
    stroke: var(--accent);
    stroke-width: 1.6;
  }
  .clipping {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--space-1);
    font-size: 0.7rem;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
  }
  .clipping .drag-val {
    color: var(--accent);
    font-weight: 500;
  }
  .clipping .warn {
    color: var(--warning);
    font-weight: 600;
  }
</style>
