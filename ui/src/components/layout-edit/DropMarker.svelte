<!-- Presentational drop target marker for a band slot, row gap, or sheet thumbnail. -->
<script lang="ts">
  let {
    kind,
    refused,
  }: {
    kind: 'band' | 'row' | 'sheet';
    refused?: string;
  } = $props();

  const isRefused = $derived(Boolean(refused && refused.trim().length > 0));
</script>

<div
  class="drop-marker"
  class:band={kind === 'band'}
  class:row={kind === 'row'}
  class:sheet={kind === 'sheet'}
  class:refused={isRefused}
  aria-hidden={isRefused ? undefined : 'true'}
  role={isRefused ? 'status' : undefined}
  aria-live={isRefused ? 'polite' : undefined}
  aria-atomic={isRefused ? 'true' : undefined}
>
  {#if isRefused}
    <span class="reason">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M5.7 5.7 18.3 18.3" />
      </svg>
      <span>{refused}</span>
    </span>
  {:else if kind === 'band' || kind === 'row'}
    <span class="bar" aria-hidden="true"></span>
  {/if}
</div>

<style>
  .drop-marker {
    position: relative;
    pointer-events: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: opacity var(--motion), border-color var(--motion), background var(--motion);
  }

  /* Between bands inside a row: vertical 2.5px insertion line + subtle tinted slot. */
  .drop-marker.band {
    width: 100%;
    height: 100%;
    min-width: 10px;
    min-height: 24px;
    border-radius: 4px;
    background: var(--accent-soft);
    border: 1.5px dashed var(--accent);
  }

  .drop-marker.band .bar {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 2.5px;
    border-radius: 2px;
    background: var(--accent);
  }

  /* Between rows on a sheet: full-width 2.5px horizontal insertion bar. */
  .drop-marker.row {
    width: 100%;
    height: 10px;
    padding: 0 2px;
  }

  .drop-marker.row .bar {
    width: 100%;
    height: 2.5px;
    border-radius: 2px;
    background: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }

  /* On a sheet thumbnail or sheet surface: 2px accent ring. */
  .drop-marker.sheet {
    position: absolute;
    inset: 0;
    border-radius: var(--radius-sm);
    border: 2px solid var(--accent);
    background: var(--accent-soft);
    z-index: 4;
  }

  /* Refused state: dashed danger outline + high-contrast reason badge. */
  .drop-marker.refused {
    background: color-mix(in srgb, var(--danger) 10%, transparent);
    border: 1.5px dashed var(--danger);
    border-radius: var(--radius-sm);
    cursor: not-allowed;
  }

  .drop-marker.row.refused {
    height: auto;
    min-height: 24px;
    padding: 2px 6px;
  }

  .drop-marker.sheet.refused {
    padding: 4px;
    text-align: center;
  }

  .reason {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 100%;
    padding: 2px 7px;
    border-radius: calc(var(--radius-sm) - 2px);
    background: var(--glass-on-image);
    border: 1px solid color-mix(in srgb, var(--danger) 45%, transparent);
    box-shadow: var(--glass-shadow);
    color: var(--danger);
    font-size: 11.5px;
    font-weight: 560;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  .reason svg {
    width: 13px;
    height: 13px;
    flex: none;
    display: block;
  }

  @media (prefers-reduced-motion: reduce) {
    .drop-marker {
      transition: none;
    }
  }
</style>
