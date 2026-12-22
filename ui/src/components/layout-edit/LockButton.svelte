<!-- Presentational lock toggle for a print sheet row or sheet. -->
<script lang="ts">
  let {
    locked,
    label,
    inherited = false,
    disabled = false,
    onchange,
  }: {
    locked: boolean;
    label: string;
    inherited?: boolean;
    disabled?: boolean;
    onchange: (locked: boolean) => void;
  } = $props();

  const effectiveLocked = $derived(locked || inherited);
  const blocked = $derived(disabled || inherited);
  const tooltip = $derived(
    inherited && !/sheet/i.test(label) ? `${label} (locked with sheet)` : label,
  );

  function toggle() {
    if (blocked) return;
    onchange(!locked);
  }

  function onkeydown(event: KeyboardEvent) {
    if (blocked || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'l' || event.key === 'L') {
      event.preventDefault();
      event.stopPropagation();
      onchange(!locked);
    }
  }
</script>

<button
  type="button"
  class="lock-btn"
  class:locked={effectiveLocked}
  class:inherited
  aria-label={label}
  title={tooltip}
  aria-pressed={effectiveLocked}
  aria-disabled={inherited && !disabled ? 'true' : undefined}
  {disabled}
  onclick={toggle}
  {onkeydown}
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
    <rect x="5" y="11" width="14" height="10" rx="2" />
    {#if effectiveLocked}
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    {:else}
      <path d="M8 11V7a4 4 0 0 1 7.6-1.7" />
    {/if}
  </svg>
</button>

<style>
  .lock-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: calc(var(--radius-sm) - 2px);
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
    transition: background var(--motion), border-color var(--motion), color var(--motion);
  }

  .lock-btn:hover:not(:disabled):not(.inherited) {
    background: var(--row-hover);
    border-color: var(--hairline);
    color: var(--text);
  }

  .lock-btn:active:not(:disabled):not(.inherited) {
    background: var(--hairline);
    transition: none;
  }

  /* Muted solid lock styling keeps locked chrome calm and distinct from accent selection. */
  .lock-btn.locked[aria-pressed='true'] {
    background: color-mix(in srgb, var(--text-muted) 14%, transparent);
    border-color: color-mix(in srgb, var(--text-muted) 36%, transparent);
    color: var(--text);
  }

  .lock-btn.locked[aria-pressed='true']:hover:not(:disabled):not(.inherited) {
    background: color-mix(in srgb, var(--text-muted) 22%, transparent);
    border-color: color-mix(in srgb, var(--text-muted) 48%, transparent);
    color: var(--text);
  }

  .lock-btn.inherited,
  button.lock-btn.inherited:hover:not(:disabled),
  button.lock-btn.inherited:active:not(:disabled) {
    background: color-mix(in srgb, var(--text-muted) 10%, transparent);
    border-color: color-mix(in srgb, var(--text-muted) 26%, transparent);
    color: var(--text-muted);
    opacity: 0.58;
    cursor: default;
  }

  .lock-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .lock-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  svg {
    width: 15px;
    height: 15px;
    flex: none;
    display: block;
  }

  @media (prefers-reduced-motion: reduce) {
    .lock-btn {
      transition: none;
    }
  }
</style>
