<script lang="ts">
  import SpotPreview from './SpotPreview.svelte';
  import { matrix, toScreen, type View } from './view.ts';
  import type { SnapTarget } from '../spots';
  let { position, snap, diameter, k, colour, halo, contrast, view, umPerPx }: {
    position: [number, number] | null; snap: SnapTarget | null; diameter: number; k: number;
    colour: string; halo: string; contrast: string; view: View; umPerPx: number;
  } = $props();
  const centre = $derived(snap ? [snap.x, snap.y] : position);
  const screen = $derived(centre ? toScreen(view, centre[0] / umPerPx, centre[1] / umPerPx) : null);
  // Include non-scaling strokes and the snap cross. The SVG moves independently
  // of the large static SVG; only this cursor-sized surface needs repainting.
  const radius = $derived(Math.ceil(Math.max(diameter / (2 * k), snap ? 10 : 0) + 4));
  const axes = $derived(matrix(view).slice(0, 4));
  // A large spot at high zoom must not allocate a surface larger than the view.
  const left = $derived(Math.max(0, (screen?.[0] ?? 0) - radius));
  const top = $derived(Math.max(0, (screen?.[1] ?? 0) - radius));
  const width = $derived(Math.max(0, Math.min(view.w, (screen?.[0] ?? 0) + radius) - left));
  const height = $derived(Math.max(0, Math.min(view.h, (screen?.[1] ?? 0) + radius) - top));
</script>

{#if screen && width && height}
  <svg class="pointer-preview" data-testid="pointer-preview-window" aria-hidden="true"
    width={width} height={height}
    style:transform="translate3d({left}px, {top}px, 0)">
    <g transform="matrix({axes.join(' ')} {screen[0] - left} {screen[1] - top})">
      <g transform="scale({1 / umPerPx})">
        <SpotPreview position={[0, 0]} snap={snap ? { ...snap, x: 0, y: 0 } : null} {diameter} {k} {colour} {halo} {contrast} />
      </g>
    </g>
  </svg>
{/if}

<style>
  .pointer-preview { position: absolute; left: 0; top: 0; pointer-events: none; contain: strict; }
  .pointer-preview :global(*) { vector-effect: non-scaling-stroke; }
</style>
