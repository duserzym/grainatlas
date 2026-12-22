<!-- Presentational compact page strip with per-page thumbnail slot, add before/after, remove, lock, drag and Alt+Up/Down reorder. -->
<script module lang="ts">
  export interface PageStripItem {
    index: number;
    label: string;
    empty: boolean;
    locked: boolean;
  }
</script>

<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import Icon from '../../lib/ui/Icon.svelte';
  import LockButton from './LockButton.svelte';

  let {
    pages,
    current,
    onselect,
    onadd,
    onremove,
    onmove,
    onlock,
    thumbnail,
    children,
  }: {
    pages: PageStripItem[];
    current: number;
    onselect: (index: number) => void;
    onadd: (at: number) => void;
    onremove: (i: number) => void;
    onmove: (from: number, to: number) => void;
    onlock: (i: number, locked: boolean) => void;
    thumbnail?: Snippet<[PageStripItem, number]>;
    children?: Snippet<[PageStripItem, number]>;
  } = $props();

  const helpId = $props.id();

  let selectBtns: (HTMLButtonElement | null)[] = [];
  let dragPos = $state<number | null>(null);
  let dropSlot = $state<number | null>(null);
  let announcement = $state('');

  const canReorder = $derived(pages.length > 1);
  const countLabel = $derived(`${pages.length} ${pages.length === 1 ? 'page' : 'pages'}`);

  const markerSlot = $derived.by(() => {
    if (dragPos === null || dropSlot === null) return null;
    if (dropSlot === dragPos || dropSlot === dragPos + 1) return null;
    return dropSlot;
  });

  function slotToTargetPos(from: number, slot: number): number {
    return slot > from ? slot - 1 : slot;
  }

  function pageAriaLabel(page: PageStripItem, pos: number): string {
    const parts = [page.label];
    if (page.empty) parts.push('empty');
    if (page.locked) parts.push('locked');
    parts.push(`position ${pos + 1} of ${pages.length}`);
    return parts.join(', ');
  }

  function removeTitle(page: PageStripItem): string {
    if (page.locked) return `Unlock ${page.label} to remove it`;
    if (pages.length <= 1) return 'Cannot remove the only page';
    return page.empty ? `Remove empty ${page.label}` : `Remove ${page.label}`;
  }

  function toggleLock(page: PageStripItem, locked: boolean) {
    onlock(page.index, locked);
    announcement = `${page.label} ${locked ? 'locked' : 'unlocked'}.`;
  }

  async function commitMove(fromPos: number, toPos: number, restoreFocus: boolean) {
    if (fromPos < 0 || fromPos >= pages.length) return;
    const clamped = Math.max(0, Math.min(pages.length - 1, toPos));
    if (clamped === fromPos) return;
    const moved = pages[fromPos];
    const target = pages[clamped];
    onmove(moved.index, target.index);
    announcement = `Moved ${moved.label} to position ${clamped + 1} of ${pages.length}.`;
    if (restoreFocus) {
      await tick();
      selectBtns[clamped]?.focus();
    }
  }

  async function onPageKeydown(event: KeyboardEvent, pos: number) {
    const page = pages[pos];
    if (!page) return;

    if (event.altKey && !event.ctrlKey && !event.metaKey) {
      if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
        event.preventDefault();
        event.stopPropagation();
        if (pos > 0) await commitMove(pos, pos - 1, true);
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
        event.preventDefault();
        event.stopPropagation();
        if (pos < pages.length - 1) await commitMove(pos, pos + 1, true);
        return;
      }
      return;
    }

    if (event.altKey || event.ctrlKey || event.metaKey) return;

    if (event.key === 'l' || event.key === 'L') {
      event.preventDefault();
      event.stopPropagation();
      toggleLock(page, !page.locked);
      return;
    }

    if (event.key === 'ArrowUp' && pos > 0) {
      event.preventDefault();
      selectBtns[pos - 1]?.focus();
    } else if (event.key === 'ArrowDown' && pos < pages.length - 1) {
      event.preventDefault();
      selectBtns[pos + 1]?.focus();
    } else if (event.key === 'Home' && pages.length > 0) {
      event.preventDefault();
      selectBtns[0]?.focus();
    } else if (event.key === 'End' && pages.length > 0) {
      event.preventDefault();
      selectBtns[pages.length - 1]?.focus();
    }
  }

  function onDragStart(event: DragEvent, pos: number) {
    if (!canReorder) {
      event.preventDefault();
      return;
    }
    if (event.target instanceof Element && event.target.closest('.card-actions')) {
      event.preventDefault();
      return;
    }
    dragPos = pos;
    dropSlot = pos;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', pages[pos].label);
    }
  }

  function onDragOver(event: DragEvent, pos: number) {
    if (dragPos === null) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const after = event.clientY >= rect.top + rect.height / 2;
    dropSlot = after ? pos + 1 : pos;
  }

  function onListDragOver(event: DragEvent) {
    if (dragPos === null) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
  }

  function onDrop(event: DragEvent) {
    if (dragPos === null || dropSlot === null) return;
    event.preventDefault();
    const from = dragPos;
    const target = slotToTargetPos(from, dropSlot);
    dragPos = null;
    dropSlot = null;
    if (target !== from) {
      void commitMove(from, target, false);
    }
  }

  function onDragEnd() {
    dragPos = null;
    dropSlot = null;
  }
</script>

<nav class="page-strip" aria-label="Print pages" data-layout-keyboard data-ui>
  <span id={helpId} class="sr-only">
    Press Enter or Space to select a page, Up or Down arrow to move between pages, Alt with Up or Down arrow to reorder pages, or L to lock or unlock.
  </span>

  <div class="strip-header">
    <span class="strip-count num">{countLabel}</span>
    <button
      type="button"
      class="strip-btn add-end"
      aria-label="Add page at end"
      title="Add page at end"
      onclick={() => onadd(pages.length)}
    >
      <Icon kind="plus" />
    </button>
  </div>

  {#if pages.length === 0}
    <div class="empty-state">
      <p class="faint small">No pages</p>
      <button type="button" class="add-first" onclick={() => onadd(0)}>Add page</button>
    </div>
  {:else}
    <ol class="list" aria-label="Page list" data-layout-keyboard ondragover={onListDragOver} ondrop={onDrop}>
      {#each pages as page, pos (page.index)}
        {@const isCurrent = page.index === current}
        {@const removeDisabled = pages.length <= 1 || page.locked}
        <li
          class="card"
          class:current={isCurrent}
          class:empty={page.empty}
          class:locked={page.locked}
          class:dragging={dragPos === pos}
          class:drop-before={markerSlot === pos}
          class:drop-after={markerSlot === pages.length && pos === pages.length - 1}
          data-sheet={page.index}
          data-locked={page.locked}
          draggable={canReorder}
          ondragstart={(e) => onDragStart(e, pos)}
          ondragover={(e) => onDragOver(e, pos)}
          ondrop={onDrop}
          ondragend={onDragEnd}
        >
          <button
            type="button"
            class="page-btn"
            class:reorderable={canReorder}
            data-testid="page-thumb"
            data-sheet={page.index}
            data-locked={page.locked}
            aria-label={pageAriaLabel(page, pos)}
            aria-current={isCurrent ? 'page' : undefined}
            aria-describedby={helpId}
            bind:this={selectBtns[pos]}
            onclick={() => onselect(page.index)}
            onkeydown={(e) => onPageKeydown(e, pos)}
          >
            <span class="card-head">
              {#if canReorder}
                <span class="grip" aria-hidden="true">⋮⋮</span>
              {/if}
              <span class="page-label num" title={page.label}>{page.label}</span>
              {#if page.empty}
                <span class="empty-badge">Empty</span>
              {/if}
            </span>

            <span class="thumb-frame" class:empty={page.empty}>
              {#if thumbnail}
                {@render thumbnail(page, pos)}
              {:else if children}
                {@render children(page, pos)}
              {:else}
                <span class="thumb-fallback" aria-hidden="true">
                  {#if page.empty}
                    <span class="fallback-empty">Blank</span>
                  {:else}
                    <span class="fallback-num num">{page.index + 1}</span>
                  {/if}
                </span>
              {/if}
            </span>
          </button>

          <div class="card-actions" role="group" aria-label={`Actions for ${page.label}`}>
            <span class="lock-slot">
              <LockButton
                locked={page.locked}
                label={`${page.locked ? 'Unlock' : 'Lock'} ${page.label}`}
                onchange={(locked) => toggleLock(page, locked)}
              />
            </span>

            <button
              type="button"
              class="strip-btn"
              aria-label={`Add page before ${page.label}`}
              title={`Add page before ${page.label}`}
              onclick={() => onadd(page.index)}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M12 4v6M9 7h6" />
                <rect x="5" y="13" width="14" height="7" rx="1.5" />
              </svg>
            </button>

            <button
              type="button"
              class="strip-btn"
              aria-label={`Add page after ${page.label}`}
              title={`Add page after ${page.label}`}
              onclick={() => onadd(page.index + 1)}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <rect x="5" y="4" width="14" height="7" rx="1.5" />
                <path d="M12 14v6M9 17h6" />
              </svg>
            </button>

            <button
              type="button"
              class="strip-btn danger"
              aria-label={`Remove ${page.label}`}
              title={removeTitle(page)}
              disabled={removeDisabled}
              onclick={() => onremove(page.index)}
            >
              <Icon kind="trash" />
            </button>
          </div>
        </li>
      {/each}
    </ol>
  {/if}

  <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
</nav>

<style>
  .page-strip {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    min-height: 0;
    max-height: 100%;
    color: var(--text);
  }

  .strip-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    padding: 2px 2px 0;
    flex: none;
  }

  .strip-count {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .list {
    list-style: none;
    margin: 0;
    padding: 2px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
  }

  .card {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 4px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--hairline);
    background: var(--glass-strong);
    flex: none;
    min-width: 0;
    transition: background var(--motion), border-color var(--motion), opacity var(--motion);
  }

  .card:hover {
    border-color: color-mix(in srgb, var(--accent) 36%, var(--hairline));
  }

  .card.locked {
    border-color: color-mix(in srgb, var(--text-muted) 38%, var(--hairline));
    background: color-mix(in srgb, var(--text-muted) 8%, var(--glass-strong));
  }

  .card.current {
    border-color: var(--accent);
    background: var(--accent-soft);
    box-shadow: inset 0 0 0 1px var(--accent);
  }

  .card.dragging {
    opacity: 0.42;
    border-style: dashed;
  }

  .card.drop-before::before,
  .card.drop-after::after {
    content: '';
    position: absolute;
    left: 2px;
    right: 2px;
    height: 2.5px;
    border-radius: 2px;
    background: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-soft);
    pointer-events: none;
    z-index: 3;
  }

  .card.drop-before::before {
    top: -4px;
  }

  .card.drop-after::after {
    bottom: -4px;
  }

  button.page-btn {
    display: flex;
    flex-direction: column;
    gap: 4px;
    width: 100%;
    min-width: 0;
    padding: 2px;
    border: 0;
    border-radius: calc(var(--radius-sm) - 3px);
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
    transition: none;
  }

  button.page-btn.reorderable {
    cursor: grab;
  }

  button.page-btn.reorderable:active {
    cursor: grabbing;
  }

  button.page-btn:hover:not(:disabled) {
    background: transparent;
    border-color: transparent;
  }

  button.page-btn:active:not(:disabled) {
    background: transparent;
  }

  button.page-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .card-head {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    width: 100%;
    line-height: 1.2;
  }

  .grip {
    color: var(--text-faint);
    font-size: 11px;
    line-height: 1;
    letter-spacing: -1px;
    flex: none;
  }

  .page-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
    flex: 1 1 auto;
  }

  .card.current .page-label {
    color: var(--accent);
    font-weight: 650;
  }

  .empty-badge {
    flex: none;
    padding: 0 4px;
    border: 1px solid var(--hairline);
    border-radius: 4px;
    font-size: 10px;
    font-weight: 500;
    line-height: 1.4;
    color: var(--text-muted);
    background: var(--glass);
  }

  .thumb-frame {
    display: block;
    width: 100%;
    min-height: 36px;
    border-radius: calc(var(--radius-sm) - 4px);
    border: 1px solid var(--hairline);
    background: var(--plot-bg);
    overflow: hidden;
  }

  .thumb-frame.empty {
    border-style: dashed;
  }

  .thumb-frame :global(img) {
    display: block;
    width: 100%;
    height: auto;
    background: #ffffff;
  }

  .thumb-frame :global(svg) {
    display: block;
    width: 100%;
    height: auto;
  }

  .thumb-fallback {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    min-height: 44px;
    padding: 4px;
    color: var(--text-faint);
  }

  .fallback-empty {
    font-size: 11px;
  }

  .fallback-num {
    font-size: 13px;
    font-weight: 600;
  }

  .card-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 2px;
    padding-top: 2px;
    border-top: 1px solid var(--hairline);
  }

  .lock-slot {
    display: inline-flex;
    flex: none;
  }

  .lock-slot :global(.lock-btn) {
    width: 22px;
    height: 22px;
  }

  .lock-slot :global(.lock-btn svg) {
    width: 13px;
    height: 13px;
  }

  button.strip-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 22px;
    height: 22px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: calc(var(--radius-sm) - 3px);
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
    transition: background var(--motion), border-color var(--motion), color var(--motion);
  }

  button.strip-btn.add-end {
    width: 24px;
    height: 24px;
    border-color: var(--hairline);
    background: var(--glass-strong);
  }

  button.strip-btn:hover:not(:disabled) {
    background: var(--row-hover);
    border-color: var(--hairline);
    color: var(--text);
  }

  button.strip-btn:active:not(:disabled) {
    background: var(--hairline);
    transition: none;
  }

  button.strip-btn.danger {
    color: var(--danger);
  }

  button.strip-btn.danger:hover:not(:disabled) {
    background: color-mix(in srgb, var(--danger) 12%, transparent);
    border-color: color-mix(in srgb, var(--danger) 45%, transparent);
    color: var(--danger);
  }

  button.strip-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  button.strip-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  button.strip-btn :global(svg),
  button.strip-btn svg {
    width: 14px;
    height: 14px;
    flex: none;
    display: block;
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    padding: 6px 4px;
  }

  .empty-state p {
    margin: 0;
    font-size: 12px;
  }

  button.add-first {
    font-size: 12px;
    padding: 3px 8px;
    border-color: var(--hairline);
    background: var(--glass-strong);
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  @media (prefers-reduced-motion: reduce) {
    .card,
    button.strip-btn {
      transition: none;
    }
  }
</style>
