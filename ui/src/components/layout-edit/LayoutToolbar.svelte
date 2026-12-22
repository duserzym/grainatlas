<!-- Presentational sheet layout editing toolbar: undo/redo, re-run unlocked, reset, and status summary. -->
<script lang="ts">
  import Icon from '../../lib/ui/Icon.svelte';
  import IconButton from '../../lib/ui/IconButton.svelte';
  import StatusChip from '../../lib/ui/StatusChip.svelte';

  let {
    canUndo,
    canRedo,
    edits,
    lockedRows,
    lockedSheets,
    busy,
    onundo,
    onredo,
    onrerun,
    onreset,
  }: {
    canUndo: boolean;
    canRedo: boolean;
    edits: number;
    lockedRows: number;
    lockedSheets: number;
    busy: boolean;
    onundo: () => void;
    onredo: () => void;
    onrerun: () => void;
    onreset: () => void;
  } = $props();

  let bar: HTMLDivElement | undefined;

  const totalLocks = $derived(lockedRows + lockedSheets);
  const canReset = $derived(!busy && (edits > 0 || totalLocks > 0));

  const editSummary = $derived.by(() => {
    if (busy) return 'Updating…';
    if (edits <= 0) return 'Automatic';
    return `${edits} ${edits === 1 ? 'edit' : 'edits'}`;
  });

  const lockSummary = $derived.by(() => {
    const parts: string[] = [];
    if (lockedSheets > 0) parts.push(`${lockedSheets} ${lockedSheets === 1 ? 'sheet' : 'sheets'}`);
    if (lockedRows > 0) parts.push(`${lockedRows} ${lockedRows === 1 ? 'row' : 'rows'}`);
    return parts.length ? `${parts.join(', ')} locked` : '';
  });

  function onToolbarKeydown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || !bar) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') {
      return;
    }
    const buttons = Array.from(bar.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    if (buttons.length === 0) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0) return;
    event.preventDefault();
    let next = current;
    if (event.key === 'ArrowRight') next = (current + 1) % buttons.length;
    else if (event.key === 'ArrowLeft') next = (current - 1 + buttons.length) % buttons.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    buttons[next]?.focus();
  }
</script>

<div
  bind:this={bar}
  class="layout-toolbar"
  role="toolbar"
  aria-label="Sheet layout editing"
  aria-busy={busy}
>
  <div class="group history" role="group" aria-label="History">
    <IconButton
      icon="undo"
      label="Undo"
      title="Undo (Cmd/Ctrl+Z)"
      disabled={!canUndo || busy}
      onclick={onundo}
      onkeydown={onToolbarKeydown}
    />
    <IconButton
      icon="redo"
      label="Redo"
      title="Redo (Shift+Cmd/Ctrl+Z)"
      disabled={!canRedo || busy}
      onclick={onredo}
      onkeydown={onToolbarKeydown}
    />
  </div>

  <span class="sep" aria-hidden="true"></span>

  <div class="group" role="group" aria-label="Layout actions">
    <button
      type="button"
      class="action"
      disabled={busy}
      title={totalLocks > 0
        ? 'Re-run automatic layout on unlocked rows and sheets'
        : 'Re-run automatic layout'}
      onclick={onrerun}
      onkeydown={onToolbarKeydown}
    >
      <Icon kind="refresh" />
      <span>Re-run unlocked</span>
    </button>

    <button
      type="button"
      class="action danger"
      disabled={!canReset}
      title="Drop manual edits and locks and return to automatic layout"
      onclick={onreset}
      onkeydown={onToolbarKeydown}
    >
      <Icon kind="rotate-left" />
      <span>Reset layout</span>
    </button>
  </div>

  <span class="grow" aria-hidden="true"></span>

  <div class="chips" role="status" aria-live="polite" aria-atomic="true">
    <StatusChip tone={edits > 0 && !busy ? 'success' : 'neutral'} text={editSummary} />
    {#if lockSummary}
      <StatusChip tone="neutral" text={lockSummary} />
    {/if}
  </div>
</div>

<style>
  .layout-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-height: 36px;
    padding: 4px 8px;
    border-bottom: 1px solid var(--hairline);
    background: var(--glass);
    color: var(--text);
  }

  .group {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
  }

  .history :global(button) {
    width: 28px;
    height: 28px;
    padding: 0;
    border-color: var(--hairline);
    border-radius: calc(var(--radius-sm) - 2px);
    background: var(--glass-strong);
  }

  .history :global(svg) {
    width: 16px;
    height: 16px;
  }

  .action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    height: 28px;
    padding: 0 9px;
    border: 1px solid var(--hairline);
    border-radius: calc(var(--radius-sm) - 2px);
    background: var(--glass-strong);
    color: var(--text);
    font: inherit;
    font-size: 12.5px;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    transition: background var(--motion), border-color var(--motion);
  }

  .action :global(svg) {
    width: 15px;
    height: 15px;
  }

  .action:hover:not(:disabled) {
    background: var(--accent-soft);
    border-color: var(--accent);
  }

  .action:active:not(:disabled) {
    background: var(--hairline);
    transition: none;
  }

  .action.danger {
    color: var(--danger);
    border-color: color-mix(in srgb, var(--danger) 30%, var(--hairline));
  }

  .action.danger:hover:not(:disabled) {
    background: color-mix(in srgb, var(--danger) 12%, transparent);
    border-color: var(--danger);
  }

  .action:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .action:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .sep {
    width: 1px;
    height: 18px;
    background: var(--hairline);
    flex: none;
  }

  .grow {
    flex: 1 1 8px;
  }

  .chips {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-variant-numeric: tabular-nums;
  }

  @media (prefers-reduced-motion: reduce) {
    .action {
      transition: none;
    }
  }
</style>
