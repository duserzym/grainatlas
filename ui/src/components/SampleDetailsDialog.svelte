<script lang="ts">
  import { tick } from 'svelte';
  import Icon from '../lib/ui/Icon.svelte';
  import StatusChip from '../lib/ui/StatusChip.svelte';
  import {
    SAMPLE_DETAIL_FIELDS,
    countFilledDetails,
    formatHeaderPreview,
    hasSampleDetails,
    type SampleDetailField,
    type SampleDetails,
  } from '../lib/sample-details';

  let {
    open,
    samples,
    details,
    readonly = false,
    onchange,
    oncopy,
    onclose,
  }: {
    open: boolean;
    samples: string[];
    details: Record<string, SampleDetails>;
    readonly?: boolean;
    onchange: (sample: string, next: SampleDetails) => void;
    oncopy: (field: keyof SampleDetails, value: string) => void;
    onclose: () => void;
  } = $props();

  let dialogEl = $state<HTMLDivElement>();
  let listboxEl = $state<HTMLDivElement>();
  let selectedSample = $state('');
  let copiedField = $state<SampleDetailField | null>(null);
  let copyAnnouncement = $state('');
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  const activeSample = $derived(samples.includes(selectedSample) ? selectedSample : (samples[0] ?? ''));
  const currentDetails = $derived<SampleDetails>(activeSample ? (details[activeSample] ?? {}) : {});
  const preview = $derived(activeSample ? formatHeaderPreview(activeSample, currentDetails) : null);
  const filledSamplesCount = $derived(samples.filter((sample) => hasSampleDetails(details[sample])).length);
  const activeFilledCount = $derived(countFilledDetails(currentDetails));

  const FOCUSABLE =
    'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [href], [tabindex]:not([tabindex="-1"])';

  $effect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    void tick().then(() => {
      if (!open || !dialogEl) return;
      const first =
        dialogEl.querySelector<HTMLElement>('input:not(:disabled), [role="option"][aria-selected="true"], button:not(:disabled)') ??
        dialogEl;
      first.focus();
    });
    return () => {
      clearTimeout(copyTimer);
      copiedField = null;
      copyAnnouncement = '';
      if (opener && document.contains(opener)) opener.focus();
    };
  });

  function selectSample(sample: string, focusOption = false) {
    selectedSample = sample;
    copiedField = null;
    if (focusOption) {
      void tick().then(() => {
        const index = samples.indexOf(sample);
        if (index < 0 || !listboxEl) return;
        listboxEl.querySelectorAll<HTMLButtonElement>('[role="option"]')[index]?.focus();
      });
    }
  }

  function updateField(field: SampleDetailField, value: string) {
    if (readonly || !activeSample) return;
    const next: SampleDetails = { ...currentDetails };
    if (value === '') delete next[field];
    else next[field] = value;
    onchange(activeSample, next);
  }

  function copyFieldToAll(field: SampleDetailField, label: string) {
    if (readonly || samples.length <= 1 || !activeSample) return;
    const value = currentDetails[field] ?? '';
    if (!value) return;
    oncopy(field, value);
    copiedField = field;
    copyAnnouncement = `Copied ${label.toLowerCase()} to all ${samples.length} samples.`;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copiedField = null;
    }, 1200);
  }

  function sampleListKey(event: KeyboardEvent) {
    if (!samples.length) return;
    const currentIndex = Math.max(0, samples.indexOf(activeSample));
    let nextIndex = currentIndex;
    if (event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % samples.length;
    else if (event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + samples.length) % samples.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = samples.length - 1;
    else return;
    event.preventDefault();
    selectSample(samples[nextIndex], true);
  }

  function dialogKey(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      onclose();
      return;
    }
    if (event.key === 'Tab' && dialogEl) {
      const nodes = [...dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.offsetParent !== null,
      );
      if (!nodes.length) {
        event.preventDefault();
        return;
      }
      const index = nodes.indexOf(document.activeElement as HTMLElement);
      const next =
        index === -1
          ? event.shiftKey
            ? nodes.length - 1
            : 0
          : (index + (event.shiftKey ? -1 : 1) + nodes.length) % nodes.length;
      event.preventDefault();
      nodes[next]?.focus();
    }
  }

  function copyButtonTitle(label: string, hasValue: boolean): string {
    if (readonly) return 'Read-only';
    if (samples.length <= 1) return 'Only one sample in this project';
    if (!hasValue) return `Enter a ${label.toLowerCase()} value first`;
    return `Copy ${label.toLowerCase()} to all samples`;
  }
</script>

{#if open}
  <div
    class="backdrop"
    role="presentation"
    onpointerdown={(event) => {
      if (event.target === event.currentTarget) onclose();
    }}
  >
    <div
      bind:this={dialogEl}
      class="glass panel dialog"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="sample-details-title"
      onkeydown={dialogKey}
      data-testid="sample-details-dialog"
    >
      <header class="dialog-header">
        <div class="title-group">
          <h2 id="sample-details-title">Sample details</h2>
          {#if readonly}
            <StatusChip text="Read-only" />
          {/if}
          {#if samples.length}
            <span class="faint small num">{filledSamplesCount} of {samples.length} filled</span>
          {/if}
        </div>
        <button
          type="button"
          class="icon close-btn"
          onclick={onclose}
          aria-label="Close sample details"
          title="Close (Esc)"
          data-testid="sample-details-close"
        >
          ✕
        </button>
      </header>

      <div class="body">
        <section class="sample-pane" aria-labelledby="sample-list-heading">
          <div class="pane-head">
            <h3 id="sample-list-heading">Samples</h3>
            <span class="faint small num">{samples.length}</span>
          </div>
          {#if samples.length}
            <div
              bind:this={listboxEl}
              class="sample-list"
              role="listbox"
              tabindex="-1"
              aria-labelledby="sample-list-heading"
              onkeydown={sampleListKey}
              data-testid="sample-details-list"
            >
              {#each samples as sample (sample)}
                {@const isActive = sample === activeSample}
                {@const filled = hasSampleDetails(details[sample])}
                {@const count = countFilledDetails(details[sample])}
                <button
                  type="button"
                  class="sample-row"
                  class:active={isActive}
                  role="option"
                  aria-selected={isActive}
                  tabindex={isActive ? 0 : -1}
                  onclick={() => selectSample(sample)}
                  title={filled ? `${sample} — ${count} field${count === 1 ? '' : 's'} filled` : sample}
                  data-testid="sample-details-item"
                  data-sample={sample}
                >
                  <span class="sample-name">{sample}</span>
                  {#if filled}
                    <span class="filled-mark" aria-hidden="true" title="Details filled">
                      <Icon kind="check" />
                    </span>
                    <span class="sr-only"> (filled)</span>
                  {:else}
                    <span class="filled-slot" aria-hidden="true"></span>
                  {/if}
                </button>
              {/each}
            </div>
          {:else}
            <p class="faint small empty-state">No samples in this project.</p>
          {/if}
        </section>

        <section class="form-pane" aria-label={activeSample ? `Details for ${activeSample}` : 'Sample form'}>
          {#if activeSample && preview}
            <div class="preview-card surface-opaque" data-testid="sample-details-preview">
              <div class="preview-head">
                <span class="faint small">Printed header preview</span>
                <span class="faint small num">{activeFilledCount} of {SAMPLE_DETAIL_FIELDS.length} fields</span>
              </div>
              <div class="preview-line" title={preview.fullText} aria-label={`Printed header preview: ${preview.fullText}`}>
                <strong class="preview-name">{preview.name}</strong>{#if preview.labNumber}<span class="preview-lab"> ({preview.labNumber})</span>{/if}{#each preview.items as item}<span class="preview-sep" aria-hidden="true"> · </span><span class="preview-item">{item}</span>{/each}
              </div>
            </div>

            <div class="fields-grid">
              {#each SAMPLE_DETAIL_FIELDS as spec (spec.key)}
                {@const fieldId = `sample-detail-${spec.key}`}
                {@const value = currentDetails[spec.key] ?? ''}
                {@const canCopy = !readonly && samples.length > 1 && value.length > 0}
                {@const justCopied = copiedField === spec.key}
                <div class="field" class:full-width={spec.fullWidth}>
                  <label for={fieldId}>{spec.label}</label>
                  <div class="input-row">
                    {#if spec.key === 'note'}
                      <textarea
                        id={fieldId}
                        rows="2"
                        value={value}
                        placeholder={readonly ? '' : spec.placeholder}
                        {readonly}
                        aria-readonly={readonly ? 'true' : undefined}
                        oninput={(event) => updateField(spec.key, event.currentTarget.value)}
                        data-testid={`sample-detail-${spec.key}`}
                      ></textarea>
                    {:else}
                      <input
                        id={fieldId}
                        type="text"
                        value={value}
                        placeholder={readonly ? '' : spec.placeholder}
                        {readonly}
                        aria-readonly={readonly ? 'true' : undefined}
                        oninput={(event) => updateField(spec.key, event.currentTarget.value)}
                        data-testid={`sample-detail-${spec.key}`}
                      />
                    {/if}
                    <button
                      type="button"
                      class="copy-btn"
                      class:copied={justCopied}
                      disabled={!canCopy}
                      aria-label={`Copy ${spec.label.toLowerCase()} to all samples`}
                      title={copyButtonTitle(spec.label, value.length > 0)}
                      onclick={() => copyFieldToAll(spec.key, spec.label)}
                      data-testid={`sample-detail-copy-${spec.key}`}
                    >
                      {#if justCopied}
                        <Icon kind="check" />
                      {:else}
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                          <rect x="9" y="9" width="11" height="11" rx="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                      {/if}
                    </button>
                  </div>
                </div>
              {/each}
            </div>
          {:else}
            <p class="faint small empty-state">Select a sample to edit its printed header details.</p>
          {/if}
        </section>
      </div>

      <footer class="dialog-footer">
        <span class="faint small">
          {#if readonly}
            Read-only view. Copy and editing are disabled.
          {:else}
            Header order: name (lab number), mineral, rock type, age, location, collector (organisation), batch, date.
          {/if}
        </span>
        <button type="button" class="primary" onclick={onclose} data-testid="sample-details-done">Done</button>
      </footer>

      <div class="sr-only" role="status" aria-live="polite">{copyAnnouncement}</div>
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: grid;
    place-items: center;
    padding: var(--space-4);
    background: color-mix(in srgb, var(--bg) 55%, transparent);
  }
  .dialog {
    width: min(56rem, calc(100vw - 2rem));
    max-height: min(44rem, calc(100vh - 2rem));
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    gap: var(--space-3);
    overflow: hidden;
    background: var(--glass-strong);
  }
  .dialog-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding-bottom: var(--space-2);
    border-bottom: 1px solid var(--hairline);
  }
  .title-group {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--space-2);
    min-width: 0;
  }
  .close-btn {
    flex: none;
    line-height: 1;
  }
  .body {
    display: grid;
    grid-template-columns: minmax(11.5rem, 14.5rem) minmax(0, 1fr);
    gap: var(--space-4);
    min-height: 0;
    overflow: hidden;
  }
  .sample-pane {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    gap: var(--space-2);
    min-height: 0;
    padding-inline-end: var(--space-3);
    border-inline-end: 1px solid var(--hairline);
  }
  .pane-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .sample-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    overflow-y: auto;
    min-height: 0;
    padding: 2px;
  }
  button.sample-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    width: 100%;
    padding: 0.35rem 0.55rem;
    text-align: left;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    color: var(--text);
  }
  button.sample-row:hover:not(:disabled) {
    background: var(--row-hover);
    border-color: var(--hairline);
  }
  button.sample-row.active,
  button.sample-row.active:hover:not(:disabled) {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }
  .sample-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .filled-mark {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    border-radius: 999px;
    color: var(--ok);
    background: color-mix(in srgb, var(--ok) 14%, transparent);
    border: 1px solid color-mix(in srgb, var(--ok) 35%, transparent);
  }
  .filled-mark :global(svg) {
    width: 11px;
    height: 11px;
    stroke-width: 2.2;
  }
  .filled-slot {
    flex: none;
    width: 16px;
    height: 16px;
  }
  .form-pane {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    gap: var(--space-3);
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
    padding-inline-end: 2px;
  }
  .preview-card {
    padding: var(--space-2) var(--space-3);
    display: grid;
    gap: var(--space-1);
    min-width: 0;
  }
  .preview-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .preview-line {
    font-size: 0.88rem;
    line-height: 1.35;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .preview-name {
    font-weight: 700;
  }
  .preview-lab,
  .preview-item {
    color: var(--text-muted);
  }
  .preview-sep {
    color: var(--text-faint);
  }
  .fields-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2) var(--space-3);
    align-content: start;
  }
  .field {
    min-width: 0;
  }
  .field.full-width {
    grid-column: 1 / -1;
  }
  .field label {
    font-size: 0.8rem;
    color: var(--text-muted);
  }
  .input-row {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
  }
  .field.full-width .input-row {
    align-items: flex-start;
  }
  .input-row input,
  .input-row textarea {
    flex: 1 1 auto;
    width: 100%;
    min-width: 0;
  }
  .input-row textarea {
    resize: vertical;
    min-height: 2.8rem;
    max-height: 5.5rem;
  }
  .input-row input[readonly],
  .input-row textarea[readonly] {
    background: var(--glass);
    color: var(--text-muted);
  }
  button.copy-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
    transition: background var(--motion), border-color var(--motion), color var(--motion);
  }
  button.copy-btn :global(svg),
  button.copy-btn svg {
    width: 15px;
    height: 15px;
    display: block;
  }
  button.copy-btn:hover:not(:disabled) {
    background: var(--row-hover);
    border-color: var(--hairline);
    color: var(--text);
  }
  button.copy-btn:active:not(:disabled) {
    background: var(--hairline);
  }
  button.copy-btn.copied {
    color: var(--ok);
    border-color: color-mix(in srgb, var(--ok) 35%, transparent);
    background: color-mix(in srgb, var(--ok) 12%, transparent);
  }
  button.copy-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .dialog-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding-top: var(--space-2);
    border-top: 1px solid var(--hairline);
  }
  .dialog-footer > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .small {
    font-size: 0.8rem;
  }
  .empty-state {
    margin: 0;
    padding: var(--space-2) 0;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
    border: 0;
  }
  @media (max-width: 720px) {
    .body {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: minmax(6rem, 9rem) minmax(0, 1fr);
    }
    .sample-pane {
      padding-inline-end: 0;
      padding-bottom: var(--space-2);
      border-inline-end: 0;
      border-bottom: 1px solid var(--hairline);
    }
    .fields-grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
