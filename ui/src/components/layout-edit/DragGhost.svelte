<!-- Presentational floating drag preview positioned at viewport coordinates (x, y). -->
<script lang="ts">
  let {
    label,
    x,
    y,
  }: {
    label: string;
    x: number;
    y: number;
  } = $props();

  const tx = $derived(Number.isFinite(x) ? Math.round(x + 12) : 0);
  const ty = $derived(Number.isFinite(y) ? Math.round(y + 12) : 0);
</script>

<div
  class="drag-ghost"
  style:transform={`translate3d(${tx}px, ${ty}px, 0)`}
  aria-hidden="true"
>
  <span class="dot"></span>
  <span class="label">{label}</span>
</div>

<style>
  .drag-ghost {
    position: fixed;
    left: 0;
    top: 0;
    z-index: 60;
    pointer-events: none;
    user-select: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: min(280px, calc(100vw - 24px));
    padding: 5px 10px;
    border-radius: var(--radius-sm);
    border: 1.5px solid var(--accent);
    background: var(--glass-on-image);
    -webkit-backdrop-filter: blur(var(--blur));
    backdrop-filter: blur(var(--blur));
    color: var(--text);
    box-shadow: var(--glass-shadow);
    opacity: 0.94;
    font-family: var(--font-sans);
    font-size: 12px;
    font-weight: 560;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
    will-change: transform;
  }

  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
    flex: none;
  }

  .label {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  @media (prefers-reduced-motion: reduce) {
    .drag-ghost {
      will-change: auto;
    }
  }
</style>
