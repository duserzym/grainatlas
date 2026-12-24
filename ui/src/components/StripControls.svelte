<script lang="ts">
  import { onMount } from 'svelte';
  import type { SheetResult, SheetStrip, StripKey } from '../lib/core/types';
  import type { StripEdit } from '../lib/core/types';
  import type { LayoutAction, GrainSelection } from '../lib/strip-edit';
  import LockButton from './layout-edit/LockButton.svelte';
  import SampleOrderList from './layout-edit/SampleOrderList.svelte';
  import ArrangeControls from './ArrangeControls.svelte';
  import { bandSlot, emptyPages, placeSelection, selectedStrips, sectionScale, unplacedMessage, unplaceSelection, editRefusal, sampleList, sampleScale, sameKey, sheetLocked, sheetRows, stripRefusal } from '../lib/strip-edit';
  let { emptyPageOffer, fitBands, edits = [], grainSelection = [], selectionMode = 'bands', setSelectionMode = () => {}, announce = () => {}, busy = false, target, result, selected, select, edit, undo, redo, automatic, count, canUndo, canRedo, split, setSplit, axis, setAxis, pairs, page, arrange = false, selections = [], selectMany }: {
    emptyPageOffer?: boolean;
    fitBands: (keys: StripKey[], gap: number, destination: number) => void;
    edits?: StripEdit[]; grainSelection?: GrainSelection[]; selectionMode?: 'grains' | 'bands'; setSelectionMode?: (mode: 'grains' | 'bands') => void; announce?: (message: string) => void; busy?: boolean;
    arrange?: boolean; selections?: StripKey[]; selectMany?: (keys:StripKey[])=>void;
    target: HTMLElement; result: SheetResult; selected: SheetStrip | undefined; select: (key: StripKey) => void;
    edit: (e: LayoutAction, page?: number) => void; undo: () => void; redo: () => void; automatic: () => void; count: number; canUndo: boolean; canRedo: boolean;
    split: boolean; setSplit: (v: boolean) => void; axis: 'x' | 'y'; setAxis: (v: 'x' | 'y') => void;
    pairs: [StripKey, StripKey][]; page: number;
  } = $props();
  let panel: HTMLDivElement;
  let dialog: HTMLDialogElement;
  let removeDialog: HTMLDialogElement;
  let removing = $state(0);
  let gap = $state(9);
  export function confirmAutomatic() { dialog.showModal(); }
  const plan = $derived(result.plan);
  const targetKeys = $derived(selections.length ? selectedStrips(plan, selections).map(s => s.key) : selected ? [selected.key] : []);
  const sectionRefusal = $derived(targetKeys.length ? editRefusal(plan, { op: 'scale_section', strips: targetKeys, um_per_mm: null }) : null);
  const unplaced = $derived(plan.unplaced ?? []);
  export function removePage(i: number) {
    if (sheetLocked(plan, i)) { announce('Sheet is locked'); return; }
    if (plan.strips.some(s => !s.hidden && s.sheet === i)) { removing = i; removeDialog.showModal(); }
    else edit({ op: 'remove_sheet', sheet: i });
  }
  function moveNewPage() {
    const sheet = plan.sheet_bodies.length;
    const actions = selectionMode === 'grains' ? placeSelection(grainSelection, sheet) : targetKeys.map((strip, index): StripEdit => ({ op: 'place', strip, sheet, row: 0, index }));
    if (actions.length) edit(actions, sheet);
  }
  const rows = $derived(sheetRows(plan, page));
  const lockedSheets = $derived(plan.locked_sheets?.length ?? 0);
  const lockedRows = $derived(plan.sheet_bodies.flatMap((_, i) => sheetRows(plan, i)).filter(row => row.some(s => !!s.locked)).length);
  const scaleRefusal = $derived(selected ? editRefusal(plan, { op: 'scale_sample', sample: selected.sample, um_per_mm: null }) : null);
  const slot = $derived(selected ? bandSlot(plan, selected) : null);
  const join = $derived(pairs.find(p => selected?.bands.some(b => p.some(k => sameKey(k, b.key))) && p.every(k => plan.strips.some(s => s.bands.some(b => sameKey(k, b.key))))));
  onMount(() => { target.prepend(panel); return () => panel.remove(); });
</script>

<!-- One stationary root, because onMount moves the panel (see PageItemsEditor). -->
<div class="strip-controls-root">
<div bind:this={panel} class="controls" data-ui>
  <div class="controls" data-strip-edit-controls>
  {#if arrange && selectMany}
    <ArrangeControls {result} {selections} select={selectMany} {edit} {page}/>

  {:else}
  <p class="faint small">{count} edits · Page {page + 1} / {plan.sheet_bodies.length}</p>
  {#if unplaced.length}
    <div class="panel" data-testid="unplaced-grains">
      <p class="small">{unplacedMessage(plan)}</p>
      <p class="faint small">They stay registered. Print and PDF omit these grains.</p>
      <div class="two"><button onclick={() => edit(placeSelection(unplaced, plan.sheet_bodies.length), plan.sheet_bodies.length)}>Place them</button><button onclick={() => edit({ op: 'rerun' })}>Place on unlocked pages</button></div>
    </div>
  {/if}
  {#if emptyPageOffer ?? (emptyPages(plan).includes(page) && plan.sheet_bodies.length > 1)}
    <div data-testid="empty-page-offer"><p class="faint small">This page is empty.</p><button disabled={busy || sheetLocked(plan, page)} onclick={() => removePage(page)}>Remove empty page</button></div>
  {/if}
  {#if selectionMode === 'grains' && grainSelection.length}
    <p class="small">{grainSelection.length} grains selected</p>
    <button onclick={() => edit(placeSelection(grainSelection, page), page)}>New band on this page</button>
    <button onclick={() => edit(unplaceSelection(grainSelection))}>Unplace selected grains</button>
  {/if}
  {#if targetKeys.length || grainSelection.length}<button onclick={moveNewPage}>Move to new page</button>{/if}
  <SampleOrderList samples={sampleList(plan)} onreorder={samples => edit({ op: 'order_samples', samples })} />
  <div class="row-lock"><span class="small">Sheet {page + 1}</span><LockButton locked={sheetLocked(plan, page)} label={`${sheetLocked(plan, page) ? 'Unlock' : 'Lock'} sheet ${page + 1}`} onchange={locked => edit({ op: 'lock', target: { sheet: page }, locked })} /></div>
  <div class="rows" aria-label="Row locks">
    {#each rows as row, i}
      <div class="row-lock"><span class="small">Row {i + 1}</span><LockButton locked={row.some(s => !!s.locked) || sheetLocked(plan, page)} inherited={sheetLocked(plan, page)} label={`${row.some(s => !!s.locked) || sheetLocked(plan, page) ? 'Unlock' : 'Lock'} row ${i + 1}`} onchange={locked => edit({ op: 'lock', target: { strips: row.map(s => s.key) }, locked })} /></div>
    {/each}
  </div>

  {#if selected}
    <p class="faint small">{targetKeys.length} band{targetKeys.length === 1 ? '' : 's'} selected</p>
    <label class="field">Section scale (µm/mm)
      <input aria-label="Section scale (µm/mm)" data-testid="section-scale" type="number" min="0.001" step="0.5" disabled={!!sectionRefusal} value={sectionScale(plan, selected, edits)} onchange={e => { const value = e.currentTarget.valueAsNumber; if (Number.isFinite(value) && value > 0) edit({ op: 'scale_section', strips: targetKeys, um_per_mm: value }); else { e.currentTarget.value = String(sectionScale(plan, selected!, edits)); announce('Enter a positive section scale'); } }} />
    </label>
    <button disabled={!!sectionRefusal} onclick={() => edit({ op: 'scale_section', strips: targetKeys, um_per_mm: null })}>Use shared scale</button>
    <div class="two">
      <label class="field">White gap (mm)<input aria-label="White gap (mm)" data-testid="band-gap" type="number" min="0" step="0.5" bind:value={gap} /></label>
      <button disabled={!!sectionRefusal || !Number.isFinite(gap) || gap < 0} onclick={() => fitBands(targetKeys, gap, page)} data-testid="full-width-bands">Full-width bands</button>
    </div>
    <label class="field">Sample scale (µm/mm)
      <input aria-label="Sample scale (µm/mm)" data-testid="sample-scale" disabled={!!scaleRefusal} title={scaleRefusal ?? 'Applies to every band of this sample'} type="number" min="0.001" step="0.5" value={sampleScale(plan, selected)} onchange={e => { const value = e.currentTarget.valueAsNumber; if (Number.isFinite(value) && value > 0) edit({ op: 'scale_sample', sample: selected!.sample, um_per_mm: value }); else { e.currentTarget.value = String(sampleScale(plan, selected!)); announce('Enter a positive sample scale'); } }} />
    </label>
    <button disabled={!!scaleRefusal} title={scaleRefusal ?? ''} onclick={() => selected && edit({ op: 'scale_sample', sample: selected.sample, um_per_mm: null })}>Automatic sample scale</button>
    {#if stripRefusal(plan, selected)}<p class="faint small">{stripRefusal(plan, selected)}. Unlock before editing.</p>{/if}
    {#if slot}
      <div class="two" role="group" aria-label="Move selected band">
        <button onclick={() => selected && edit({ op: 'place', strip: selected.key, ...slot, index: Math.max(0, slot.index - 1) })} disabled={slot.index === 0}>Band earlier</button>
        <button onclick={() => selected && edit({ op: 'place', strip: selected.key, ...slot, index: slot.index + 1 })}>Band later</button>
        <button onclick={() => selected && edit({ op: 'place', strip: selected.key, ...slot, row: Math.max(0, slot.row - 1), index: 0 })} disabled={slot.row === 0}>Row above</button>
        <button onclick={() => selected && edit({ op: 'place', strip: selected.key, ...slot, row: slot.row + 1, index: 0 })}>Row below</button>
      </div>
      <label class="field">Move to sheet <select aria-label="Move selected band to sheet" value="" onchange={e => { const sheet = Number(e.currentTarget.value); if (e.currentTarget.value && selected) edit({ op: 'place', strip: selected.key, sheet, row: sheetRows(plan, sheet).length, index: 0 }, sheet); }}><option value="">Choose a sheet</option>{#each plan.sheet_bodies as _, i}<option value={i}>{i + 1}</option>{/each}</select></label>
    {/if}
    <label class="field">Label <input aria-label="Strip label" disabled={!!stripRefusal(plan, selected)} value={selected.label} onchange={e => edit({ op: 'label', strip: selected.key, text: e.currentTarget.value })} /></label>
    {#if (plan.params.planner_version ?? 0)>=2}<p class="faint small">This label names the piece in Arrange. This page design does not print strip labels.</p>{/if}
    <div class="two">
      <button onclick={() => selected && edit({ op: selected.hidden ? 'show' : 'hide', strip: selected.key })}>{selected.hidden ? 'Show' : 'Hide'}</button>
      <button onclick={() => setSplit(!split)} disabled={!!selected.hidden} aria-pressed={split}>Split</button>
      <button disabled={!join} onclick={() => join && edit({ op: 'join', band_a: join[0], band_b: join[1] })}>Join</button>
      <button disabled={selected.bands.length < 2} onclick={() => selected && edit({ op: 'separate', strip: selected.key })}>Separate</button>
    </div>
    {#if split}
      <label class="check"><input type="checkbox" checked={axis === 'y'} onchange={e => setAxis(e.currentTarget.checked ? 'y' : 'x')} /> Horizontal line</label>
      <p class="faint small">Click a band to place the line. Escape cancels.</p>
    {/if}
  {:else}<p class="faint small">Select a strip to move, crop or split it.</p>{/if}
  {#if plan.strips.some(s => s.hidden)}
    <label class="field">Hidden strips <select aria-label="Hidden strips" value="" onchange={e => { const s = plan.strips.find(s => JSON.stringify(s.key) === e.currentTarget.value); if (s) select(s.key); }}>
      <option value="">Choose a strip</option>{#each plan.strips.filter(s => s.hidden) as s}<option value={JSON.stringify(s.key)}>{s.label || s.area}</option>{/each}
    </select></label>
  {/if}
  <button onclick={() => edit({ op: 'repack' })}>Re-pack the others</button>
  <button disabled={!count} onclick={confirmAutomatic}>Back to automatic</button>
  <div class="two">
    <button onclick={() => { edit({ op: 'add_sheet', at: plan.sheet_bodies.length }, plan.sheet_bodies.length); }}>Add page</button>
    <button disabled={plan.sheet_bodies.length < 2 || sheetLocked(plan, page)} onclick={() => removePage(page)}>Remove page</button>
    <button disabled={page === 0} onclick={() => { edit({ op: 'move_sheet', from: page, to: page - 1 }, page - 1); }}>Page earlier</button>
    <button disabled={page >= plan.sheet_bodies.length - 1} onclick={() => { edit({ op: 'move_sheet', from: page, to: page + 1 }, page + 1); }}>Page later</button>
  </div>
  {#if result.problems?.length}
    <div data-testid="strip-problems" role="status"><h3>Fix before export</h3>
      {#each result.problems as problem}<p class="small">{problem.message} {#each problem.strips as key}<button onclick={() => select(key)}>Show strip</button>{#if problem.kind === 'outside_body' && page + 1 < plan.sheet_bodies.length}<button onclick={() => edit({ op: 'place', strip: key, sheet: page + 1, row: sheetRows(plan, page + 1).length, index: 0 }, page + 1)}>Move to next sheet</button>{/if}{#if problem.kind === 'outside_body'}<button onclick={() => edit({ op: 'place', strip: key, sheet: plan.sheet_bodies.length, row: 0, index: 0 }, plan.sheet_bodies.length)}>Move to new page</button>{/if}{/each}</p>{/each}
    </div>
  {/if}
  {/if}
  </div>
</div>
<dialog bind:this={dialog} class="glass panel" aria-label="Back to automatic">
  <h3>Back to automatic</h3>
  <p>Drop all {count} edits{#if lockedRows + lockedSheets} and {lockedRows + lockedSheets} locks{/if} and go back to the automatic layout? This can be undone.</p>
  <form method="dialog" class="two">
    <!-- svelte-ignore a11y_autofocus -->
    <button autofocus>Cancel</button><button onclick={automatic}>Drop edits</button>
  </form>
</dialog>
<dialog bind:this={removeDialog} class="glass panel" aria-label="Remove page">
  <h3>Remove page {removing + 1}</h3>
  <p>Move its grains to another page and remove it?</p>
  <form method="dialog" class="two">
    <!-- svelte-ignore a11y_autofocus -->
    <button autofocus>Cancel</button><button onclick={() => edit({ op: 'remove_sheet', sheet: removing, move_content: true }, Math.max(0, removing - 1))}>Move grains and remove page</button>
  </form>
</dialog>
</div>
<style>
  .strip-controls-root { display: contents; }
  .row-lock {display:flex;gap:var(--space-1);align-items:center;}
  .rows { display:flex;flex-wrap:wrap;gap:var(--space-1); }
  .controls { display: grid; gap: var(--space-2); }
  .two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--space-1); }
  dialog { max-width: min(28rem, calc(100vw - 2rem)); background: var(--glass-strong); color: var(--text); }
  dialog::backdrop { background: color-mix(in srgb, var(--bg) 55%, transparent); }
</style>
