<script module lang="ts">
  export interface WindowsPrintOptions {
    printer: string;
    copies: number;
    pageRanges: string;
    duplex: 'oneSided' | 'longEdge' | 'shortEdge';
  }
</script>

<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onMount } from 'svelte';
  import PaperBrightness from './PaperBrightness.svelte';
  import type { PaperBrightness as PaperSettings } from '../lib/paper-brightness';

  let { paper, pages, submit, close, paperBrightness, onchange, testStrip, saveStrip, showPaperBrightness = true }: {
    paper: readonly [number, number];
    pages: number;
    submit: (options: WindowsPrintOptions) => Promise<void>;
    close: () => void;
    showPaperBrightness?: boolean;
    paperBrightness: PaperSettings;
    onchange: (value: PaperSettings) => void;
    testStrip: (options: WindowsPrintOptions) => Promise<void>;
    saveStrip: () => void;
  } = $props();

  let printers = $state<string[]>([]);
  let printer = $state('');
  let capabilities = $state<{ name: string; duplex: boolean; duplexReason: string | null }[]>([]);
  let twoSided = $state(false);
  let edge = $state<'longEdge' | 'shortEdge'>('longEdge');
  const capability = $derived(capabilities.find(value => value.name === printer));
  const canDuplex = $derived(capability?.duplex === true);
  let copies = $state<number | undefined>(1);
  let pageRanges = $state('');
  let loading = $state(true);
  let printing = $state(false);
  let error = $state('');

  const paperSize = $derived.by(() => {
    const [width, height] = paper;
    const short = Math.min(width, height), long = Math.max(width, height);
    const inches = short === 279.4 && long === 431.8 || short === 215.9 && long === 279.4;
    return inches
      ? `${Number((width / 25.4).toFixed(2))} × ${Number((height / 25.4).toFixed(2))} in`
      : `${width} × ${height} mm`;
  });

  onMount(() => {
    invoke<{ names: string[]; defaultName: string | null; capabilities: typeof capabilities }>('windows_print_printers')
      .then(({ names, defaultName, capabilities: available }) => {
        capabilities = available ?? [];
        printers = names;
        printer = defaultName && names.includes(defaultName) ? defaultName : names[0] ?? '';
      })
      .catch(cause => { error = `Could not list Windows printers. ${String(cause)}`; })
      .finally(() => { loading = false; });
  });

  function showModal(node: HTMLDialogElement) {
    node.showModal();
    return { destroy: () => node.close() };
  }

  async function print(event?: SubmitEvent, strip = false) {
    event?.preventDefault();
    if (loading || printing || !printer || copies === undefined) return;
    printing = true;
    error = '';
    try {
      await (strip ? testStrip : submit)({ printer, copies, pageRanges: pageRanges.trim(), duplex: twoSided && canDuplex ? edge : 'oneSided' });
      close();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      printing = false;
    }
  }
</script>

<dialog use:showModal class="glass panel print-dialog" data-ui aria-label="Print sheets"
  onkeydown={event => event.stopPropagation()}
  oncancel={event => { event.preventDefault(); if (!printing) close(); }}>
  <form onsubmit={event => print(event)}>
    <h2>Print sheets</h2>
    <p class="faint small">Paper {paperSize} · {pages} {pages === 1 ? 'page' : 'pages'}</p>
    {#if loading}
      <p role="status">Finding printers…</p>
    {:else if printers.length}
      <label class="field">Printer
        <select bind:value={printer} disabled={printing} onchange={() => { twoSided = false; edge = 'longEdge'; }}>
          {#each printers as name (name)}<option value={name}>{name}</option>{/each}
        </select>
      </label>
      <label class="check"><input type="checkbox" role="switch" bind:checked={twoSided}
        disabled={printing || !canDuplex} aria-describedby="windows-duplex-note" /> Two-sided</label>
      <p class="faint small" id="windows-duplex-note" data-testid="windows-duplex-note">
        {canDuplex ? (twoSided ? 'Print on both sides of each sheet.' : 'Single-sided printing.') : capability?.duplexReason ?? 'Windows could not read this printer’s two-sided capability.'}
      </p>
      {#if twoSided && canDuplex}
        <label class="field">Binding edge
          <select bind:value={edge} disabled={printing}>
            <option value="longEdge">Long edge</option><option value="shortEdge">Short edge</option>
          </select>
        </label>
      {/if}
      <label class="field">Copies
        <input type="number" min="1" max="999" step="1" bind:value={copies} required disabled={printing} />
      </label>
      {#if pages > 1}
        <label class="field">Pages
          <input type="text" bind:value={pageRanges} placeholder="All pages" disabled={printing} />
        </label>
        <p class="faint small">Use a range like 2-4, or leave blank for all pages.</p>
      {/if}
    {:else if !error}
      <p>No printers are installed on this computer.</p>
    {/if}
    {#if showPaperBrightness}<PaperBrightness value={paperBrightness} {onchange} testStrip={() => void print(undefined, true)} {saveStrip} disabled={loading || printing || !printer} />{/if}
    {#if error}<p role="alert">{error}</p>{/if}
    <div class="dialog-actions">
      <button type="button" onclick={close} disabled={printing}>Cancel</button>
      <button type="submit" class="primary" disabled={loading || printing || !printer || copies === undefined}>
        {printing ? 'Sending to printer…' : 'Print'}
      </button>
    </div>
  </form>
</dialog>

<style>
  .print-dialog { width: min(28rem, calc(100% - 2rem)); max-height: calc(100% - 2rem); overflow: auto; }
  .print-dialog::backdrop { background: rgb(0 0 0 / 35%); }
  form { display: grid; gap: var(--space-3); }
  .dialog-actions { display: flex; justify-content: flex-end; gap: .5rem; }
  h2, p { margin: 0; }
  .small { font-size: 0.8rem; }
  @media print { .print-dialog { display: none !important; } }
</style>
