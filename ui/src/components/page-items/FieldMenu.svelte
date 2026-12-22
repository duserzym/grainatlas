<!-- Grouped popover menu of live print fields with each field's current resolved value. -->
<script lang="ts">
  import { tick } from 'svelte';
  import './look.css';
  import type { FieldMenuProps, FieldOption } from './props';

  let { fields, open, anchor, placement = 'above', oninsert, onclose }: FieldMenuProps = $props();

  type GroupId = 'page' | 'details' | 'scale' | 'mount' | 'other';

  interface FieldGroup {
    id: GroupId;
    label: string;
    items: FieldOption[];
  }

  const GROUP_ORDER: readonly { id: GroupId; label: string }[] = [
    { id: 'page', label: 'Page and sample' },
    { id: 'details', label: 'Sample details' },
    { id: 'scale', label: 'Scale and print' },
    { id: 'mount', label: 'Mount and scan' },
    { id: 'other', label: 'Other fields' },
  ];

  function classifyField(field: FieldOption): GroupId {
    if (field.group && ['page','details','scale','mount','other'].includes(field.group)) return field.group as GroupId;
    const key = field.id.toLowerCase();
    if (
      key.startsWith('details') ||
      key.startsWith('detail.') ||
      key.startsWith('meta.') ||
      key === 'sample_details' ||
      key === 'sampledetails' ||
      /(^|[._-])(lab_no|mineral|rock|rock_type|age|location|collector|organisation|organization|batch|comment|notes?)($|[._-])/.test(key)
    ) {
      return 'details';
    }
    if (
      /(^|[._-])(scale|um_per_mm|mag|magnification|median|median_size|median_grain|printed|print_date|tone|paper|dpi|spot|spots)($|[._-])/.test(key)
    ) {
      return 'scale';
    }
    if (
      /(^|[._-])(sheet|sheets|sheet_number|sheet_count|page|pages|page_number|sample|sample_name|area|area_name|grains|grain_count|bands)($|[._-])/.test(key)
    ) {
      return 'page';
    }
    if (
      /(^|[._-])(mount|title|package|project|lab|operator|instrument|detector|beam|scan|tiles|imaged|total|registration|source|file)($|[._-])/.test(key)
    ) {
      return 'mount';
    }
    return field.sheetDependent ? 'page' : 'other';
  }

  const groups = $derived.by<FieldGroup[]>(() => {
    const buckets: Record<GroupId, FieldOption[]> = {
      page: [],
      details: [],
      scale: [],
      mount: [],
      other: [],
    };
    for (const field of fields) {
      buckets[classifyField(field)].push(field);
    }
    return GROUP_ORDER.map((g) => ({ id: g.id, label: g.label, items: buckets[g.id] })).filter(
      (g) => g.items.length > 0,
    );
  });

  const baseId = $props.id();
  let menuEl = $state<HTMLDivElement>();
  let ignoreOutside = false;
  let position = $state({left:8, top:8, height:320});
  function positionMenu() {
    if (!anchor || !menuEl) return;
    const rect = anchor.getBoundingClientRect();
    const aboveRoom = rect.top - 16, belowRoom = window.innerHeight - rect.bottom - 16;
    const above = placement === 'above' ? aboveRoom >= 160 || aboveRoom >= belowRoom : belowRoom < 160 && aboveRoom > belowRoom;
    const height = Math.max(80, Math.min(320, above ? aboveRoom : belowRoom));
    const menuHeight = Math.min(menuEl.scrollHeight, height);
    position = {left:Math.max(8,Math.min(rect.left,window.innerWidth-menuEl.getBoundingClientRect().width-8)),
      top:above ? Math.max(8,rect.top-menuHeight-8) : rect.bottom+8,height};
  }
  $effect(() => {
    if (!open || !anchor) return;
    void placement;
    let frame = 0;
    const reposition = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(positionMenu); };
    void tick().then(reposition);
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('pointermove', reposition);
    window.addEventListener('wheel', reposition, {passive:true});
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('pointermove', reposition);
      window.removeEventListener('wheel', reposition);
    };
  });

  function menuButtons(): HTMLButtonElement[] {
    if (!menuEl) return [];
    return [...menuEl.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)')];
  }

  $effect(() => {
    if (!open) return;
    ignoreOutside = true;
    const frame = requestAnimationFrame(() => {
      ignoreOutside = false;
    });
    void tick().then(() => {
      if (!open) return;
      const first = menuButtons()[0];
      if (first) first.focus();
      else menuEl?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      ignoreOutside = false;
    };
  });

  function onMenuKeydown(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onclose();
      return;
    }
    if (event.key === 'Tab') {
      onclose();
      return;
    }
    const items = menuButtons();
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % items.length;
    else if (event.key === 'ArrowUp') next = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    items[next]?.focus();
  }

  function onWindowPointerDown(event: PointerEvent) {
    if (!open || ignoreOutside || !menuEl) return;
    if (!menuEl.contains(event.target as Node)) {
      onclose();
    }
  }

  function choose(fieldId: string) {
    oninsert(fieldId);
    onclose();
  }

  function displayValue(value: string | undefined): string {
    const trimmed = value?.trim();
    return trimmed ? trimmed : '—';
  }
</script>

<svelte:window onpointerdown={onWindowPointerDown} onresize={positionMenu} onscroll={positionMenu} />

{#if open}
  <div
    bind:this={menuEl}
    class="pi-ui pi-field-menu pi-popover"
    role="menu"
    tabindex="-1"
    aria-label="Insert live field"
    data-testid="field-menu"
    style:position={anchor ? 'fixed' : 'absolute'}
    style:left={`${position.left}px`}
    style:top={`${position.top}px`}
    style:max-height={`${position.height}px`}
    onkeydown={onMenuKeydown}
  >
    <div class="pi-fm-head">
      <span class="pi-fm-title">Insert live field</span>
      <button
        type="button"
        class="pi-icon-btn pi-fm-close"
        aria-label="Close live field menu"
        title="Close"
        onclick={onclose}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>

    <div class="pi-fm-body">
      {#if groups.length === 0}
        <p class="pi-note pi-fm-empty">No live fields available for this item.</p>
      {:else}
        {#each groups as group (group.id)}
          {@const headingId = `${baseId}-${group.id}`}
          <div class="pi-fm-group" role="group" aria-labelledby={headingId}>
            <div id={headingId} class="pi-fm-group-label">{group.label}</div>
            {#each group.items as field (field.id)}
              {@const shown = displayValue(field.value)}
              {@const hasVal = Boolean(field.value && field.value.trim().length > 0)}
              <button
                type="button"
                class="pi-fm-item"
                role="menuitem"
                data-field={field.id}
                aria-label={`${field.label}: ${hasVal ? field.value : 'empty'}${field.sheetDependent ? ', varies per sheet' : ''}`}
                title={hasVal ? `${field.label}: ${field.value}` : `${field.label} (no current value)`}
                onclick={() => choose(field.id)}
              >
                <span class="pi-fm-name">
                  <span class="pi-fm-label">{field.label}</span>
                  {#if field.sheetDependent}
                    <span class="pi-fm-tag" title="Changes from sheet to sheet">Per sheet</span>
                  {/if}
                </span>
                <span class="pi-fm-val num" class:empty={!hasVal}>{shown}</span>
              </button>
            {/each}
          </div>
        {/each}
      {/if}
    </div>

    <p class="pi-note pi-fm-foot">Live fields update automatically when data or pages change.</p>
  </div>
{/if}

<style>
  .pi-field-menu.pi-popover {
    position: absolute;
    z-index: 45;
    display: flex;
    flex-direction: column;
    width: min(304px, calc(100vw - 24px));
    max-width: 100%;
    padding: 0;
    overflow: hidden;
  }

  .pi-fm-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 6px 6px 10px;
    border-bottom: 1px solid var(--hairline, rgba(23, 32, 46, 0.1));
    flex: none;
  }

  .pi-fm-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--text, #17202e);
  }

  .pi-field-menu button.pi-fm-close {
    width: 22px;
    min-width: 22px;
    height: 22px;
    color: var(--text-muted, #556172);
  }

  .pi-field-menu button.pi-fm-close svg {
    width: 13px;
    height: 13px;
  }

  .pi-fm-body {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 6px;
    max-height: min(300px, 48vh);
    overflow-y: auto;
    overflow-x: hidden;
  }

  .pi-fm-group {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .pi-fm-group + .pi-fm-group {
    padding-top: 5px;
    border-top: 1px solid var(--hairline, rgba(23, 32, 46, 0.1));
  }

  .pi-fm-group-label {
    padding: 2px 6px 3px;
    font-size: 10.5px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--text-muted, #556172);
    user-select: none;
  }

  .pi-field-menu button.pi-fm-item {
    display: grid;
    grid-template-columns: minmax(0, auto) minmax(0, 1fr);
    align-items: baseline;
    gap: 10px;
    width: 100%;
    min-width: 0;
    padding: 5px 6px;
    border: 1px solid transparent;
    border-radius: calc(var(--radius-sm, 8px) - 3px);
    background: transparent;
    color: var(--text, #17202e);
    font: inherit;
    font-size: 12px;
    text-align: left;
    cursor: pointer;
    transition: none;
  }

  .pi-field-menu button.pi-fm-item:hover,
  .pi-field-menu button.pi-fm-item:focus-visible {
    background: var(--row-hover, rgba(47, 111, 222, 0.07));
    border-color: color-mix(in srgb, var(--accent, #2f6fde) 35%, transparent);
  }

  .pi-field-menu button.pi-fm-item:active {
    background: var(--accent-soft, rgba(47, 111, 222, 0.12));
  }

  .pi-fm-name {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    white-space: nowrap;
  }

  .pi-fm-label {
    font-weight: 500;
    color: var(--text, #17202e);
  }

  .pi-fm-tag {
    display: inline-block;
    padding: 0 4px;
    border-radius: 3px;
    border: 1px solid var(--hairline, rgba(23, 32, 46, 0.1));
    background: var(--glass, rgba(255, 255, 255, 0.55));
    color: var(--text-muted, #556172);
    font-size: 10px;
    line-height: 1.45;
  }

  .pi-fm-val {
    min-width: 0;
    text-align: right;
    color: var(--text-muted, #556172);
    font-size: 11.5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .pi-fm-val.empty {
    color: var(--text-faint, #7d8899);
  }

  .pi-fm-empty {
    padding: 10px 6px;
    text-align: center;
  }

  .pi-fm-foot {
    padding: 5px 10px 6px;
    border-top: 1px solid var(--hairline, rgba(23, 32, 46, 0.1));
    font-size: 11px;
    background: color-mix(in srgb, var(--text, #17202e) 2%, transparent);
    flex: none;
  }
</style>
