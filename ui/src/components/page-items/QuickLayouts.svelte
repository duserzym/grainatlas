<!-- Five print-sheet quick layout presets as theme-aware inline SVG thumbnails with radio-group semantics. -->
<script lang="ts">
  import './look.css';
  import type { QuickLayoutsProps, TemplateId } from './props';

  let {
    value,
    compact = false,
    disabled = false,
    onchange,
    ondefault,
    oncleardefault,
    hasDefault = false,
    defaultTemplate,
  }: QuickLayoutsProps = $props();

  let expanded = $state(false);

  interface LayoutMeta {
    id: TemplateId;
    name: string;
    summary: string;
  }

  const LAYOUTS: readonly LayoutMeta[] = [
    {
      id: 'strip',
      name: 'Slim strip',
      summary: 'Thin strip across the top with facts, spot key and mount map; full-width grain bands below.',
    },
    {
      id: 'header',
      name: 'Tightened header',
      summary: 'Three-part top header with facts left, sample and spot key centred, mount map right.',
    },
    {
      id: 'side',
      name: 'Side panel',
      summary: 'Full-height column on the left for title, map, spot key and facts; grain bands fill the right.',
    },
    {
      id: 'corner',
      name: 'Corner block',
      summary: 'Single top title line with map, spot key and facts tucked at top right beside the upper band.',
    },
    {
      id: 'bottom',
      name: 'Details at the bottom',
      summary: 'Single top title line, full-width grain bands in the middle, facts and mount map along the bottom.',
    },
  ];

  const helpId = $props.id();
  let buttons: (HTMLButtonElement | null)[] = [];

  const activeIndex = $derived.by(() => {
    const idx = LAYOUTS.findIndex((item) => item.id === value);
    return idx >= 0 ? idx : 0;
  });

  function select(id: TemplateId) {
    if (disabled) return;
    onchange(id);
  }

  function onRadioKeydown(event: KeyboardEvent, index: number) {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    let next: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      next = (index + 1) % LAYOUTS.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      next = (index + LAYOUTS.length - 1) % LAYOUTS.length;
    } else if (event.key === 'Home') {
      next = 0;
    } else if (event.key === 'End') {
      next = LAYOUTS.length - 1;
    }
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    const chosen = LAYOUTS[next];
    if (chosen && chosen.id !== value) onchange(chosen.id);
    buttons[next]?.focus();
  }
</script>

{#snippet bandGrains(x: number, y: number, w: number, h: number, cols: number)}
  {@const stepX = (w - 4) / cols}
  {@const r1 = y + h * 0.31}
  {@const r2 = y + h * 0.71}
  {@const rx = Math.max(1.3, Math.min(2.6, stepX * 0.28))}
  {@const ry = Math.max(1.6, Math.min(3.4, h * 0.19))}
  {#each Array.from({ length: cols }, (_, i) => i) as i}
    <ellipse
      class={i % 2 === 0 ? 'pi-ql-grain' : 'pi-ql-grain-alt'}
      cx={x + 2.5 + stepX * (i + 0.45)}
      cy={r1 + (i % 2 === 0 ? -0.3 : 0.4)}
      {rx}
      {ry}
    />
    {#if i < cols - 1 || cols <= 5}
      <ellipse
        class={i % 2 === 1 ? 'pi-ql-grain' : 'pi-ql-grain-alt'}
        cx={x + 2.5 + stepX * (i + 0.52)}
        cy={r2 + (i % 2 === 0 ? 0.3 : -0.4)}
        rx={rx * 0.94}
        ry={ry * 0.96}
      />
    {/if}
  {/each}
  <line
    class="pi-ql-scale"
    x1={x + w - 5.2}
    y1={y + h - 1.7}
    x2={x + w - 2.4}
    y2={y + h - 1.7}
  />
  <circle class="pi-ql-scale-dot" cx={x + w - 1.3} cy={y + h - 1.7} r="0.6" />
{/snippet}

{#snippet mountMap(x: number, y: number, w: number, h: number)}
  <rect class="pi-ql-map-box" {x} {y} width={w} height={h} rx="0.7" />
  {@const pad = 1.1}
  {@const rw = Math.max(2, w - pad * 2)}
  {@const rowH = Math.max(0.8, (h - pad * 2 - 2.1) / 4)}
  {#each [0, 1, 2, 3] as row}
    <rect
      class={row === 1 ? 'pi-ql-strong' : 'pi-ql-line'}
      x={x + pad}
      y={y + pad + row * (rowH + 0.7)}
      width={rw * (row === 1 ? 0.92 : 0.74)}
      height={rowH}
      rx="0.3"
    />
  {/each}
{/snippet}

{#snippet spotKey(x: number, y: number)}
  <circle class="pi-ql-spot" cx={x} cy={y} r="0.7" />
  <circle class="pi-ql-spot" cx={x + 2.4} cy={y} r="0.95" />
  <circle class="pi-ql-spot" cx={x + 5.2} cy={y} r="1.2" />
  <circle class="pi-ql-spot" cx={x + 8.5} cy={y} r="1.5" />
{/snippet}

<section class="pi-ui pi-quick" aria-label="Quick page layouts">
  {#if compact}<div class="pi-ql-head"><span class="small">Page layout: {LAYOUTS.find(l=>l.id===value)?.name}</span><button class="pi-btn" aria-expanded={expanded} onclick={()=>expanded=!expanded}>{expanded?'Done':'Change'}</button></div>{/if}
  <div hidden={compact&&!expanded}>
  {#if ondefault || (hasDefault && oncleardefault)}
    <div class="pi-ql-head">
      {#if !compact}<span class="pi-ql-title">Page layout</span>{/if}
      <div class="pi-ql-defaults">
        {#if hasDefault && !defaultTemplate}
          <span class="pi-ql-default-chip">Default saved</span>
        {/if}
        {#if ondefault}
          <button
            type="button"
            class="pi-btn pi-link"
            title="Use the selected layout for new print sheets"
            disabled={disabled || defaultTemplate === value} onclick={ondefault}
          >
            Set as default
          </button>
        {/if}
        {#if hasDefault && oncleardefault}
          <button
            type="button"
            class="pi-btn pi-link"
            {disabled}
            title="Return to the built-in default layout"
            onclick={oncleardefault}
          >
            Clear default
          </button>
        {/if}
      </div>
    </div>
  {/if}

  <div
    class="pi-ql-grid"
    role="radiogroup"
    aria-label="Quick page layouts"
    aria-describedby={helpId}
    aria-disabled={disabled ? 'true' : undefined}
  >
    {#each LAYOUTS as layout, index (layout.id)}
      {@const selected = value === layout.id}
      <button
        type="button"
        class="pi-ql-card"
        class:selected
        role="radio"
        aria-checked={selected}
        aria-label={`${layout.name}. ${layout.summary}`}
        title={layout.summary}
        tabindex={!disabled && index === activeIndex ? 0 : -1}
        {disabled}
        data-template={layout.id}
        data-testid={`quick-layout-${layout.id}`}
        bind:this={buttons[index]}
        onclick={() => select(layout.id)}
        onkeydown={(event) => onRadioKeydown(event, index)}
      >
        <span class="pi-ql-thumb" aria-hidden="true">
          {#if defaultTemplate === layout.id}<small class="pi-ql-default-badge">Default</small>{/if}
          <svg viewBox="0 0 88 58" focusable="false">
            <rect class="pi-ql-paper" x="0.5" y="0.5" width="87" height="57" rx="2" />

            <!-- Corner registration marks -->
            <path
              class="pi-ql-reg"
              d="M2.2 1.8v1.6M1.4 2.6h1.6 M85.8 1.8v1.6M85 2.6h1.6 M2.2 54.6v1.6M1.4 55.4h1.6 M85.8 54.6v1.6M85 55.4h1.6"
            />

            {#if layout.id === 'strip'}
              <rect class="pi-ql-zone" x="4" y="4" width="80" height="9" rx="1" />
              <rect class="pi-ql-strong" x="5.8" y="5.4" width="14.5" height="1.7" rx="0.4" />
              <rect class="pi-ql-strong" x="5.8" y="8" width="11" height="1.4" rx="0.4" />
              <rect class="pi-ql-line" x="5.8" y="10.4" width="13.5" height="1" rx="0.3" />
              <line class="pi-ql-div" x1="22.8" y1="5.2" x2="22.8" y2="11.8" />
              <rect class="pi-ql-line" x="25" y="5.6" width="11.5" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="25" y="7.8" width="12.5" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="25" y="10" width="10" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="40" y="5.6" width="11.5" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="40" y="7.8" width="12" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="40" y="10" width="9.5" height="1" rx="0.3" />
              <line class="pi-ql-div" x1="54.2" y1="5.2" x2="54.2" y2="11.8" />
              {@render spotKey(57, 8.6)}
              {@render mountMap(69.5, 5.1, 13.2, 6.8)}
              <rect class="pi-ql-line" x="4" y="14.4" width="40" height="1.2" rx="0.3" />
              <rect class="pi-ql-band" x="4" y="17" width="80" height="16.2" rx="1" />
              {@render bandGrains(4, 17, 80, 16.2, 7)}
              <rect class="pi-ql-band" x="4" y="35.8" width="80" height="16.2" rx="1" />
              {@render bandGrains(4, 35.8, 80, 16.2, 7)}
            {:else if layout.id === 'header'}
              <rect class="pi-ql-zone" x="4" y="4" width="80" height="13.8" rx="1" />
              <rect class="pi-ql-strong" x="6" y="5.5" width="19" height="1.9" rx="0.4" />
              <rect class="pi-ql-line" x="6" y="8.8" width="16" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="6" y="11" width="18" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="6" y="13.2" width="15" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="6" y="15.4" width="17" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="39" y="5.8" width="9.5" height="0.9" rx="0.3" />
              <rect class="pi-ql-strong" x="36.5" y="7.8" width="14.5" height="2" rx="0.4" />
              <rect class="pi-ql-line" x="38.5" y="10.7" width="10.5" height="0.9" rx="0.3" />
              {@render spotKey(39.4, 14.3)}
              {@render mountMap(64.8, 5.4, 17.6, 11)}
              <rect class="pi-ql-strong" x="4" y="19.3" width="2" height="2" rx="0.3" />
              <rect class="pi-ql-strong" x="7" y="19.5" width="13.5" height="1.6" rx="0.3" />
              <rect class="pi-ql-line" x="22.5" y="19.8" width="29" height="1.1" rx="0.3" />
              <rect class="pi-ql-band" x="4" y="22.8" width="80" height="13.5" rx="1" />
              {@render bandGrains(4, 22.8, 80, 13.5, 7)}
              <rect class="pi-ql-band" x="4" y="38.5" width="80" height="13.5" rx="1" />
              {@render bandGrains(4, 38.5, 80, 13.5, 7)}
            {:else if layout.id === 'side'}
              <rect class="pi-ql-zone" x="4" y="4" width="17.5" height="48" rx="1" />
              <rect class="pi-ql-strong" x="5.6" y="5.6" width="12.5" height="1.8" rx="0.4" />
              <rect class="pi-ql-line" x="5.6" y="8.4" width="9.5" height="1.1" rx="0.3" />
              <rect class="pi-ql-strong" x="5.6" y="10.8" width="11.5" height="1.5" rx="0.3" />
              {@render mountMap(5.6, 14.2, 14.3, 10)}
              {@render spotKey(8, 27.4)}
              <rect class="pi-ql-line" x="5.6" y="31.2" width="13.5" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="5.6" y="34" width="12" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="5.6" y="36.8" width="14" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="5.6" y="39.6" width="11" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="5.6" y="42.4" width="13" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="5.6" y="45.2" width="12.5" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="5.6" y="48" width="10" height="1" rx="0.3" />
              <rect class="pi-ql-band" x="23.8" y="4" width="60.2" height="22.4" rx="1" />
              {@render bandGrains(23.8, 4, 60.2, 22.4, 5)}
              <rect class="pi-ql-band" x="23.8" y="29.6" width="60.2" height="22.4" rx="1" />
              {@render bandGrains(23.8, 29.6, 60.2, 22.4, 5)}
            {:else if layout.id === 'corner'}
              <rect class="pi-ql-zone" x="4" y="4" width="80" height="4.4" rx="0.8" />
              <rect class="pi-ql-strong" x="5.5" y="5.3" width="15" height="1.8" rx="0.3" />
              <rect class="pi-ql-strong" x="22.8" y="5.3" width="1.8" height="1.8" rx="0.3" />
              <rect class="pi-ql-strong" x="25.6" y="5.4" width="11.5" height="1.6" rx="0.3" />
              <rect class="pi-ql-line" x="39.5" y="5.7" width="24" height="1.1" rx="0.3" />
              <rect class="pi-ql-zone" x="61.5" y="10.2" width="22.5" height="22.4" rx="1" />
              {@render mountMap(63.1, 11.6, 19.3, 8.6)}
              {@render spotKey(67.2, 22.8)}
              <rect class="pi-ql-line" x="63.1" y="26" width="17.5" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="63.1" y="28.1" width="18.5" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="63.1" y="30.2" width="15" height="1" rx="0.3" />
              <rect class="pi-ql-band" x="4" y="10.2" width="55.3" height="22.4" rx="1" />
              {@render bandGrains(4, 10.2, 55.3, 22.4, 5)}
              <rect class="pi-ql-band" x="4" y="35" width="80" height="17" rx="1" />
              {@render bandGrains(4, 35, 80, 17, 7)}
            {:else}
              <rect class="pi-ql-zone" x="4" y="4" width="80" height="4.4" rx="0.8" />
              <rect class="pi-ql-strong" x="5.5" y="5.3" width="15" height="1.8" rx="0.3" />
              <rect class="pi-ql-strong" x="22.8" y="5.3" width="1.8" height="1.8" rx="0.3" />
              <rect class="pi-ql-strong" x="25.6" y="5.4" width="11.5" height="1.6" rx="0.3" />
              <rect class="pi-ql-line" x="39.5" y="5.7" width="24" height="1.1" rx="0.3" />
              <rect class="pi-ql-band" x="4" y="10.2" width="80" height="14.4" rx="1" />
              {@render bandGrains(4, 10.2, 80, 14.4, 7)}
              <rect class="pi-ql-band" x="4" y="26.6" width="80" height="14.4" rx="1" />
              {@render bandGrains(4, 26.6, 80, 14.4, 7)}
              <rect class="pi-ql-zone" x="4" y="43" width="80" height="9" rx="1" />
              <rect class="pi-ql-line" x="6" y="44.6" width="15" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="6" y="46.8" width="17" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="6" y="49" width="14" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="26.5" y="44.6" width="16" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="26.5" y="46.8" width="15" height="1" rx="0.3" />
              <rect class="pi-ql-line" x="26.5" y="49" width="17" height="1" rx="0.3" />
              <line class="pi-ql-div" x1="46.5" y1="44.2" x2="46.5" y2="50.8" />
              {@render spotKey(51.8, 47.6)}
              {@render mountMap(67.5, 44.1, 15.2, 6.8)}
            {/if}

            <!-- Footer bar -->
            <rect class="pi-ql-footer" x="4" y="54.6" width="20" height="0.9" rx="0.3" />
            <rect class="pi-ql-footer" x="72" y="54.6" width="12" height="0.9" rx="0.3" />
          </svg>

          {#if selected}
            <span class="pi-ql-check">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3.5 8.5 6.5 11.5 12.5 4.8" />
              </svg>
            </span>
          {/if}
        </span>

        <span class="pi-ql-name">{layout.name}</span>
      </button>
    {/each}
  </div>

  <p id={helpId} class="pi-note pi-ql-help">
    Pick a page design. Text and style edits carry over when you switch.
  </p>
  </div>
</section>

<style>
  .pi-quick {
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    width: 100%;
  }

  .pi-ql-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 8px;
    min-width: 0;
  }

  .pi-ql-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted, #556172);
  }

  .pi-ql-defaults {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    margin-left: auto;
  }

  .pi-ql-default-chip {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: 4px;
    border: 1px solid var(--hairline, rgba(23, 32, 46, 0.1));
    background: var(--glass, rgba(255, 255, 255, 0.55));
    color: var(--text-muted, #556172);
    font-size: 11px;
    line-height: 1.4;
  }

  .pi-ql-default-badge {
    position: absolute;
    top: 3px;
    left: 3px;
    z-index: 1;
    padding: 1px 4px;
    border-radius: 4px;
    background: var(--bg);
    border: 1px solid var(--hairline);
    color: var(--text-muted);
    font-size: 10px;
    line-height: 1.4;
  }

  .pi-ql-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
    min-width: 0;
    width: 100%;
  }

  @container (max-width: 230px) {
    .pi-ql-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @container (min-width: 440px) {
    .pi-ql-grid {
      grid-template-columns: repeat(5, minmax(0, 1fr));
    }
  }

  .pi-quick button.pi-ql-card {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 5px;
    min-width: 0;
    width: 100%;
    padding: 5px;
    border: 1px solid var(--hairline, rgba(23, 32, 46, 0.1));
    border-radius: var(--radius-sm, 8px);
    background: var(--glass-strong, rgba(255, 255, 255, 0.72));
    color: var(--text, #17202e);
    text-align: center;
    cursor: pointer;
    transition: none;
  }

  .pi-quick button.pi-ql-card:hover:not(:disabled) {
    background: var(--row-hover, rgba(47, 111, 222, 0.07));
    border-color: color-mix(in srgb, var(--accent, #2f6fde) 45%, var(--hairline, rgba(23, 32, 46, 0.1)));
  }

  .pi-quick button.pi-ql-card.selected {
    background: var(--accent-soft, rgba(47, 111, 222, 0.12));
    border-color: var(--accent, #2f6fde);
    box-shadow: inset 0 0 0 1px var(--accent, #2f6fde);
    color: var(--accent, #2f6fde);
  }

  .pi-quick button.pi-ql-card:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .pi-ql-thumb {
    position: relative;
    display: block;
    width: 100%;
    border-radius: 4px;
    overflow: hidden;
  }

  .pi-ql-thumb > svg {
    display: block;
    width: 100%;
    height: auto;
  }

  .pi-ql-check {
    position: absolute;
    top: 3px;
    right: 3px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    border-radius: 50%;
    background: var(--accent, #2f6fde);
    color: var(--accent-contrast, #ffffff);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  }

  .pi-ql-check svg {
    width: 10px;
    height: 10px;
    display: block;
  }

  .pi-ql-name {
    display: block;
    font-size: 11px;
    font-weight: 550;
    line-height: 1.22;
    color: inherit;
    overflow-wrap: break-word;
  }

  .pi-ql-help {
    font-size: 11.5px;
    line-height: 1.3;
  }

  /* SVG diagram colours — strictly theme-aware via tokens from look.css */
  .pi-ql-paper {
    fill: var(--pi-thumb-paper);
    stroke: var(--pi-thumb-paper-edge);
    stroke-width: 1;
  }

  .pi-ql-card.selected .pi-ql-paper {
    stroke: color-mix(in srgb, var(--accent, #2f6fde) 52%, transparent);
  }

  .pi-ql-reg {
    fill: none;
    stroke: var(--pi-thumb-muted);
    stroke-width: 0.55;
    stroke-linecap: round;
  }

  .pi-ql-zone {
    fill: var(--pi-thumb-zone);
    stroke: var(--pi-thumb-zone-edge);
    stroke-width: 0.5;
  }

  .pi-ql-card.selected .pi-ql-zone {
    fill: color-mix(in srgb, var(--accent, #2f6fde) 22%, transparent);
    stroke: color-mix(in srgb, var(--accent, #2f6fde) 48%, transparent);
  }

  .pi-ql-strong {
    fill: var(--pi-thumb-zone-strong);
  }

  .pi-ql-card.selected .pi-ql-strong {
    fill: var(--accent, #2f6fde);
  }

  .pi-ql-line {
    fill: var(--pi-thumb-zone-line);
  }

  .pi-ql-div {
    stroke: var(--pi-thumb-zone-edge);
    stroke-width: 0.6;
  }

  .pi-ql-map-box {
    fill: var(--pi-thumb-paper);
    stroke: var(--pi-thumb-zone-edge);
    stroke-width: 0.6;
  }

  .pi-ql-spot {
    fill: none;
    stroke: var(--pi-thumb-zone-strong);
    stroke-width: 0.65;
  }

  .pi-ql-band {
    fill: var(--pi-thumb-band);
    stroke: var(--pi-thumb-band-edge);
    stroke-width: 0.5;
  }

  .pi-ql-grain {
    fill: var(--pi-thumb-grain);
  }

  .pi-ql-grain-alt {
    fill: var(--pi-thumb-grain-alt);
  }

  .pi-ql-scale {
    stroke: var(--pi-thumb-scale);
    stroke-width: 0.7;
    stroke-linecap: round;
  }

  .pi-ql-scale-dot {
    fill: var(--pi-thumb-scale);
  }

  .pi-ql-footer {
    fill: var(--pi-thumb-muted);
    opacity: 0.6;
  }
</style>
