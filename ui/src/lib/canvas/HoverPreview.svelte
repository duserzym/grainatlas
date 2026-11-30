<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { View } from './view';
  import { previewWindow } from './preview-window';
  let { view, bounds, umPerPx, children }: {
    view: View; bounds: readonly number[]; umPerPx: number; children: Snippet;
  } = $props();
  const window = $derived(previewWindow(view, bounds, umPerPx));
</script>

{#if window.width && window.height}
  <svg class="hover-preview" data-testid="hover-preview-window" aria-hidden="true"
    width={window.width} height={window.height}
    style:transform="translate3d({window.left}px, {window.top}px, 0)">
    <g transform="matrix({window.axes.join(' ')})">{@render children()}</g>
  </svg>
{/if}

<style>
  .hover-preview { position: absolute; left: 0; top: 0; pointer-events: none; contain: strict; }
  .hover-preview :global(*) { vector-effect: non-scaling-stroke; }
</style>
