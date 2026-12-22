<!-- Presentational reorderable sample list with pointer drag, Alt+Up/Down, Space/Enter grab, and icon buttons. -->
<script module lang="ts">
  export interface SampleOrderItem {
    name: string;
    grains: number;
    sheets: number;
  }
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import IconButton from '../../lib/ui/IconButton.svelte';

  let {
    samples,
    onreorder,
  }: {
    samples: SampleOrderItem[];
    onreorder: (names: string[]) => void;
  } = $props();

  const helpId = $props.id();

  let rowEls: (HTMLDivElement | null)[] = [];
  let dragIndex = $state<number | null>(null);
  let dropSlot = $state<number | null>(null);
  let grabbedIndex = $state<number | null>(null);
  let grabSlot = $state<number | null>(null);
  let announcement = $state('');

  const canReorder = $derived(samples.length > 1);

  function namesAfterMove(from: number, to: number): string[] | null {
    if (from < 0 || from >= samples.length) return null;
    const clamped = Math.max(0, Math.min(samples.length - 1, to));
    if (clamped === from) return null;
    const next = samples.map((s) => s.name);
    const [moved] = next.splice(from, 1);
    next.splice(clamped, 0, moved);
    return next;
  }

  async function commitMove(from: number, to: number, focusMode: 'row' | 'button-if-needed' = 'row') {
    const clamped = Math.max(0, Math.min(samples.length - 1, to));
    const next = namesAfterMove(from, clamped);
    if (!next) return;
    const movedName = samples[from].name;
    onreorder(next);
    announcement = `Moved ${movedName} to position ${clamped + 1} of ${samples.length}.`;
    await tick();
    if (focusMode === 'row') {
      rowEls[clamped]?.focus();
    } else if (
      focusMode === 'button-if-needed' &&
      (document.activeElement === document.body ||
        (document.activeElement instanceof HTMLButtonElement && document.activeElement.disabled))
    ) {
      rowEls[clamped]?.focus();
    }
  }

  function slotToTargetIndex(from: number, slot: number): number {
    return slot > from ? slot - 1 : slot;
  }

  function cancelGrab() {
    if (grabbedIndex === null) return;
    const name = samples[grabbedIndex]?.name ?? 'Sample';
    grabbedIndex = null;
    grabSlot = null;
    announcement = `Cancelled moving ${name}.`;
  }

  async function onRowKeydown(event: KeyboardEvent, index: number) {
    if (!canReorder) return;

    if (event.altKey && !event.ctrlKey && !event.metaKey) {
      if (event.key === 'ArrowUp' && index > 0) {
        event.preventDefault();
        event.stopPropagation();
        grabbedIndex = null;
        grabSlot = null;
        await commitMove(index, index - 1, 'row');
        return;
      }
      if (event.key === 'ArrowDown' && index < samples.length - 1) {
        event.preventDefault();
        event.stopPropagation();
        grabbedIndex = null;
        grabSlot = null;
        await commitMove(index, index + 1, 'row');
        return;
      }
    }

    if (event.altKey || event.ctrlKey || event.metaKey) return;

    if (grabbedIndex !== null) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancelGrab();
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        const current = grabSlot ?? grabbedIndex;
        const next = Math.max(0, current - 1);
        grabSlot = next;
        announcement = `Position ${next + 1} of ${samples.length}. Press Enter to drop, Escape to cancel.`;
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        event.stopPropagation();
        const current = grabSlot ?? grabbedIndex;
        const next = Math.min(samples.length - 1, current + 1);
        grabSlot = next;
        announcement = `Position ${next + 1} of ${samples.length}. Press Enter to drop, Escape to cancel.`;
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        event.stopPropagation();
        grabSlot = 0;
        announcement = `Position 1 of ${samples.length}. Press Enter to drop, Escape to cancel.`;
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        event.stopPropagation();
        grabSlot = samples.length - 1;
        announcement = `Position ${samples.length} of ${samples.length}. Press Enter to drop, Escape to cancel.`;
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        event.stopPropagation();
        const from = grabbedIndex;
        const target = grabSlot ?? from;
        grabbedIndex = null;
        grabSlot = null;
        if (target === from) {
          announcement = `${samples[from]?.name ?? 'Sample'} kept at position ${from + 1}.`;
        } else {
          await commitMove(from, target, 'row');
        }
        return;
      }
      return;
    }

    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      grabbedIndex = index;
      grabSlot = index;
      announcement = `Picked up ${samples[index].name}. Use Up and Down arrows to choose position, Enter to drop, Escape to cancel.`;
      return;
    }

    if (event.key === 'ArrowUp' && index > 0) {
      event.preventDefault();
      rowEls[index - 1]?.focus();
    } else if (event.key === 'ArrowDown' && index < samples.length - 1) {
      event.preventDefault();
      rowEls[index + 1]?.focus();
    }
  }

  function onDragStart(event: DragEvent, index: number) {
    if (!canReorder) {
      event.preventDefault();
      return;
    }
    grabbedIndex = null;
    grabSlot = null;
    dragIndex = index;
    dropSlot = index;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', samples[index].name);
    }
  }

  function onDragOver(event: DragEvent, index: number) {
    if (dragIndex === null) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const after = event.clientY >= rect.top + rect.height / 2;
    dropSlot = after ? index + 1 : index;
  }

  function onDrop(event: DragEvent) {
    if (dragIndex === null || dropSlot === null) return;
    event.preventDefault();
    const from = dragIndex;
    const target = slotToTargetIndex(from, dropSlot);
    dragIndex = null;
    dropSlot = null;
    if (target !== from) {
      void commitMove(from, target, 'button-if-needed');
    }
  }

  function onListDragOver(event: DragEvent) {
    if (dragIndex === null) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
  }

  function onDragEnd() {
    dragIndex = null;
    dropSlot = null;
  }

  function activeMarkerSlot(): number | null {
    if (dragIndex !== null && dropSlot !== null) {
      if (dropSlot === dragIndex || dropSlot === dragIndex + 1) return null;
      return dropSlot;
    }
    if (grabbedIndex !== null && grabSlot !== null && grabSlot !== grabbedIndex) {
      return grabSlot > grabbedIndex ? grabSlot + 1 : grabSlot;
    }
    return null;
  }

  const markerSlot = $derived(activeMarkerSlot());
</script>

<div class="sample-order">
  <span id={helpId} class="sr-only">
    Press Alt with Up or Down arrow to reorder samples, or press Space to pick up, arrows to choose position, and Enter to drop.
  </span>

  {#if samples.length === 0}
    <p class="empty faint small">No samples</p>
  {:else}
    <ol class="list" aria-label="Sample order" ondragover={onListDragOver} ondrop={onDrop}>
      {#each samples as sample, index (sample.name)}
        <li
          class="item"
          class:dragging={dragIndex === index}
          class:grabbed={grabbedIndex === index}
          class:drop-before={markerSlot === index}
          class:drop-after={markerSlot === samples.length && index === samples.length - 1}
          draggable={canReorder}
          ondragstart={(e) => onDragStart(e, index)}
          ondragover={(e) => onDragOver(e, index)}
          ondrop={onDrop}
          ondragend={onDragEnd}
        >
          <div
            class="handle"
            role="button"
            tabindex="0"
            aria-roledescription="movable sample"
            aria-label={`${sample.name}, ${sample.grains} ${sample.grains === 1 ? 'grain' : 'grains'}, ${sample.sheets} ${sample.sheets === 1 ? 'sheet' : 'sheets'}, position ${index + 1} of ${samples.length}`}
            aria-describedby={helpId}
            aria-pressed={grabbedIndex === index}
            bind:this={rowEls[index]}
            onkeydown={(e) => onRowKeydown(e, index)}
            onblur={() => {
              if (grabbedIndex === index) cancelGrab();
            }}
          >
            <span class="grip" aria-hidden="true">⋮⋮</span>
            <div class="meta">
              <strong title={sample.name}>{sample.name}</strong>
              <span class="counts num">
                {sample.grains} {sample.grains === 1 ? 'grain' : 'grains'} · {sample.sheets} {sample.sheets === 1 ? 'sheet' : 'sheets'}
              </span>
            </div>
          </div>

          <div class="actions">
            <span class="move-up">
              <IconButton
                icon="chevron-left"
                label={`Move ${sample.name} earlier`}
                disabled={index === 0}
                onclick={() => void commitMove(index, index - 1, 'button-if-needed')}
              />
            </span>
            <span class="move-down">
              <IconButton
                icon="chevron-left"
                label={`Move ${sample.name} later`}
                disabled={index === samples.length - 1}
                onclick={() => void commitMove(index, index + 1, 'button-if-needed')}
              />
            </span>
          </div>
        </li>
      {/each}
    </ol>
  {/if}

  <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
</div>

<style>
  .sample-order {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .item {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 4px;
    padding: 4px 4px 4px 6px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--hairline);
    background: var(--glass-strong);
    color: var(--text);
    transition: background var(--motion), border-color var(--motion), opacity var(--motion);
  }

  .item:hover {
    background: var(--row-hover);
    border-color: color-mix(in srgb, var(--accent) 32%, var(--hairline));
  }

  .item.dragging {
    opacity: 0.42;
    border-style: dashed;
  }

  .item.grabbed {
    background: var(--accent-soft);
    border-color: var(--accent);
  }

  .item.drop-before::before,
  .item.drop-after::after {
    content: '';
    position: absolute;
    left: 2px;
    right: 2px;
    height: 2px;
    border-radius: 2px;
    background: var(--accent);
    pointer-events: none;
    z-index: 2;
  }

  .item.drop-before::before {
    top: -3px;
  }

  .item.drop-after::after {
    bottom: -3px;
  }

  .handle {
    display: grid;
    grid-template-columns: 14px minmax(0, 1fr);
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding: 2px;
    border-radius: calc(var(--radius-sm) - 3px);
    cursor: grab;
    user-select: none;
  }

  .handle:active {
    cursor: grabbing;
  }

  .handle:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .grip {
    color: var(--text-faint);
    font-size: 12px;
    line-height: 1;
    letter-spacing: -1px;
    text-align: center;
  }

  .meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: 1.25;
  }

  .meta strong {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .counts {
    font-size: 11px;
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .actions {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex: none;
  }

  .actions :global(button) {
    width: 24px;
    height: 24px;
    border-radius: calc(var(--radius-sm) - 2px);
  }

  .actions :global(svg) {
    width: 14px;
    height: 14px;
  }

  .move-up :global(svg) {
    transform: rotate(90deg);
  }

  .move-down :global(svg) {
    transform: rotate(-90deg);
  }

  .empty {
    margin: 0;
    padding: 6px 8px;
    font-size: 12px;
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
    .item {
      transition: none;
    }
  }
</style>
