<script lang="ts">
  import type { SampleDetails } from '../lib/sample-details';
  import { detailsFields, fieldLabels, parseTsv, previewDetailsPaste, suggestColumns, type PasteField } from '../lib/sample-details-paste';

  let { open, samples, details, onapply, onclose }: {
    open: boolean;
    samples: string[];
    details: Record<string, SampleDetails>;
    onapply: (next: Record<string, SampleDetails>) => void;
    onclose: () => void;
  } = $props();
  const uid = $props.id();
  let dialog: HTMLDialogElement;
  let input: HTMLTextAreaElement;
  let text = $state('');
  let hasHeader = $state(false);
  let columns = $state<PasteField[]>([]);
  let replaceExisting = $state(false);
  let applied = $state(false);
  let applyError = $state('');
  let changePage = $state(0);
  let issuePage = $state(0);
  const parsed = $derived.by(() => {
    try { return { rows: parseTsv(text), error: '' }; }
    catch (cause) { return { rows: [], error: cause instanceof Error ? cause.message : String(cause) }; }
  });
  const preview = $derived(previewDetailsPaste(parsed.rows, columns, hasHeader, samples, details, replaceExisting));
  const currentChangePage = $derived(Math.min(changePage, Math.max(0, Math.ceil(preview.changes.length / 200) - 1)));
  const currentIssuePage = $derived(Math.min(issuePage, Math.max(0, Math.ceil(preview.issues.length / 100) - 1)));
  const visibleChanges = $derived(preview.changes.slice(currentChangePage * 200, (currentChangePage + 1) * 200));
  const visibleIssues = $derived(preview.issues.slice(currentIssuePage * 100, (currentIssuePage + 1) * 100));
  const canApply = $derived(!applied && !parsed.error && !preview.errors.length && preview.changedSamples > 0);

  // Native modality supplies focus containment, Escape and focus restoration.
  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      text = ''; columns = []; hasHeader = false; replaceExisting = false; applied = false; applyError = '';
      dialog.showModal(); input?.focus();
    } else if (!open && dialog.open) dialog.close();
  });
  function modalLifecycle(node: HTMLDialogElement) {
    const previous = document.activeElement as HTMLElement | null;
    return { destroy: () => { node.close(); previous?.focus(); } };
  }
  function close() { dialog?.close(); onclose(); }
  function pasteChanged(value: string) {
    text = value; applyError = ''; changePage = 0; issuePage = 0;
    try {
      const suggested = suggestColumns(parseTsv(value));
      columns = suggested.columns; hasHeader = suggested.hasHeader;
    } catch { columns = []; }
  }
  function apply() {
    if (!canApply) return;
    applied = true;
    try { onapply(preview.next); }
    catch (cause) { applied = false; applyError = cause instanceof Error ? cause.message : String(cause); return; }
    close();
  }
  /** Keep Tab inside the dialog: past the last control it returns to the first, and back. */
  function keydown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key !== 'Tab' || !dialog) return;
    const controls = [...dialog.querySelectorAll<HTMLElement>('button, input, select, textarea, [tabindex="0"]')]
      .filter(node => !node.matches(':disabled') && node.getClientRects().length > 0);
    const first = controls[0], last = controls.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
</script>

<dialog bind:this={dialog} use:modalLifecycle class="glass panel paste-dialog" aria-labelledby={`${uid}-title`}
  aria-describedby={`${uid}-help`} data-ui onkeydown={keydown}
  oncancel={event => { event.preventDefault(); close(); }}>
  <h2 id={`${uid}-title`}>Paste sample details</h2>
  <p id={`${uid}-help`} class="faint small">Copy rows from a spreadsheet, including a sample ID column. Only matched, unique rows are applied. Empty cells keep existing values.</p>
  <label class="field">Spreadsheet rows
    <textarea bind:this={input} value={text} oninput={event => pasteChanged(event.currentTarget.value)} rows="4" spellcheck="false" placeholder="Paste tab-separated rows"></textarea>
  </label>
  {#if parsed.error}<p role="alert">{parsed.error}</p>{/if}
  {#if parsed.rows.length}
    <div class="options">
      <label class="check"><input type="checkbox" bind:checked={hasHeader} /> First row is a header</label>
      <label class="check"><input type="checkbox" bind:checked={replaceExisting} /> Replace existing values</label>
    </div>
    <div class="mapping" role="group" aria-label="Column fields">
      {#each columns as field, i}
        <label class="field">Column {i + 1}{hasHeader ? `: ${parsed.rows[0]?.[i] ?? ''}` : ''}
          <select aria-label={`Column ${i + 1} field`} value={field}
            onchange={event => { columns[i] = event.currentTarget.value as PasteField; }}>
            <option value="">Ignore</option><option value="sample">Sample ID</option>
            {#each detailsFields as option}<option value={option}>{fieldLabels[option]}</option>{/each}
          </select>
        </label>
      {/each}
    </div>
    {#each preview.errors as error}<p role="alert">{error}</p>{/each}
    <p class="faint small" role="status" aria-live="polite">{preview.changedSamples} {preview.changedSamples === 1 ? 'sample' : 'samples'} to update · {preview.issues.length} {preview.issues.length === 1 ? 'row' : 'rows'} excluded</p>
    {#if preview.changes.length}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (The scrollable table needs keyboard scrolling.) -->
      <div class="preview" role="region" aria-label="Details preview" tabindex="0">
        <table class="data">
          <caption>Old → new values</caption>
          <thead><tr><th scope="col">Sample</th><th scope="col">Field</th><th scope="col">Old</th><th scope="col">New</th><th scope="col">Action</th></tr></thead>
          <tbody>{#each visibleChanges as change}
            <tr><td>{change.sample}</td><td>{fieldLabels[change.field]}</td><td>{change.oldValue || '—'}</td><td>{change.newValue}</td><td>{change.apply ? 'Update' : 'Keep existing'}</td></tr>
          {/each}</tbody>
        </table>
      </div>
      {#if preview.changes.length > 200}
        <div class="options" role="group" aria-label="Preview pages">
          <button type="button" disabled={currentChangePage === 0} onclick={() => changePage = currentChangePage - 1}>Previous values</button>
          <span class="faint small">{currentChangePage + 1} / {Math.ceil(preview.changes.length / 200)}</span>
          <button type="button" disabled={(currentChangePage + 1) * 200 >= preview.changes.length} onclick={() => changePage = currentChangePage + 1}>Next values</button>
        </div>
      {/if}
    {/if}
    {#if preview.issues.length}
      <details open><summary>Excluded rows ({preview.issues.length})</summary>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (The scrollable table needs keyboard scrolling.) -->
        <div class="issues" role="region" aria-label="Excluded rows" tabindex="0">
          <table class="data"><thead><tr><th scope="col">Row</th><th scope="col">Sample</th><th scope="col">Reason</th></tr></thead>
            <tbody>{#each visibleIssues as issue}<tr><td>{issue.row}</td><td>{issue.sample || '—'}</td><td>{issue.reason}</td></tr>{/each}</tbody>
          </table>
        </div>
        {#if preview.issues.length > 100}
          <div class="options" role="group" aria-label="Excluded row pages">
            <button type="button" disabled={currentIssuePage === 0} onclick={() => issuePage = currentIssuePage - 1}>Previous rows</button>
            <span class="faint small">{currentIssuePage + 1} / {Math.ceil(preview.issues.length / 100)}</span>
            <button type="button" disabled={(currentIssuePage + 1) * 100 >= preview.issues.length} onclick={() => issuePage = currentIssuePage + 1}>Next rows</button>
          </div>
        {/if}
      </details>
    {/if}
  {/if}
  {#if applyError}<p role="alert">{applyError}</p>{/if}
  <div class="actions"><button type="button" onclick={close}>Cancel</button><button type="button" class="primary" disabled={!canApply} onclick={apply}>Apply details</button></div>
</dialog>

<style>
  .paste-dialog { width: min(64rem, calc(100vw - 2rem)); max-height: calc(100dvh - 2rem); overflow: auto; }
  .paste-dialog::backdrop { background: rgb(0 0 0 / 35%); }
  h2, p { margin: 0 0 var(--space-2); }
  textarea { resize: vertical; min-height: 4rem; max-height: 9rem; }
  .options, .actions { display: flex; flex-wrap: wrap; gap: var(--space-3); margin-block: var(--space-3); }
  .mapping { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: var(--space-2); max-height: 9rem; overflow: auto; margin-block: var(--space-2); }
  .mapping label { min-width: 0; overflow-wrap: anywhere; }
  .preview { max-height: 15rem; overflow: auto; }
  .issues { max-height: 9rem; overflow: auto; }
  table { width: 100%; table-layout: fixed; }
  td, th { overflow-wrap: anywhere; white-space: pre-wrap; }
  caption { text-align: left; }
  .actions { justify-content: flex-end; margin-bottom: 0; }
</style>
