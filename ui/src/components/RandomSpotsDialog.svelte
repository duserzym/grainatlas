<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { Grain, Spot } from '../lib/core/types';
  import { grainNumber } from '../lib/grain-lineage';
  import { newSeed, pickRandomSpots, type RandomOptions, type RandomPick, type RandomPlacement } from '../lib/random-spots';
  // Random spot picker: N grains of this area drawn at random (seeded) with one spot each.
  let { grains, spots, duplicates, selected, diameter, margin, onapply, oncancel }: {
    grains: Grain[]; spots: Spot[]; duplicates: Set<string>; selected: string[]; diameter: number; margin: number;
    onapply: (picks: RandomPick[], options: RandomOptions, eligible: number) => void; oncancel: () => void;
  } = $props();
  let count = $state(10);
  let seed = $state(newSeed());
  let placement = $state<RandomPlacement>('deepest');
  let skipSpotted = $state(true);
  let skipUnreviewed = $state(true);
  let marginUm = $state(untrack(() => margin));
  let fromSelected = $state(untrack(() => selected.length > 1));
  let dialog: HTMLDivElement;
  let input: HTMLInputElement;
  const pool = $derived(fromSelected ? grains.filter((g) => selected.includes(g.id)) : grains);
  const options = $derived<RandomOptions>({ count: Number.isFinite(count) ? count : 0, seed: Number.isFinite(seed) ? seed : 1, diameter_um: diameter, margin_um: Number.isFinite(marginUm) ? marginUm : 0, placement, skipSpotted, skipUnreviewed });
  const result = $derived(pickRandomSpots(pool, spots, options, duplicates));
  const invalid = $derived(!Number.isInteger(count) || count < 1 || !Number.isInteger(seed) || seed < 1);
  const left = $derived.by(() => {
    const e = result.excluded;
    return [
      e.small && `${e.small} too small`,
      e.spotted && `${e.spotted} with spots`,
      e.unreviewed && `${e.unreviewed} not reviewed`,
      e.duplicate && `${e.duplicate} held by another area`,
      e.artifact && `${e.artifact} not grains`,
    ].filter(Boolean).join(', ');
  });
  onMount(() => {
    const previous = document.activeElement as HTMLElement | null;
    input.focus();
    input.select();
    return () => previous?.focus();
  });
  function key(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); oncancel(); }
    if (e.key === 'Enter' && !invalid && result.picks.length && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); apply(); }
    if (e.key === 'Tab') {
      const fields = [...dialog.querySelectorAll<HTMLElement>('input:not(:disabled), select:not(:disabled), button:not(:disabled)')];
      const i = fields.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      fields[(i + (e.shiftKey ? -1 : 1) + fields.length) % fields.length]?.focus();
    }
  }
  function apply() {
    onapply(result.picks, $state.snapshot(options) as RandomOptions, result.eligible);
  }
</script>
<div class="backdrop" role="presentation">
  <div bind:this={dialog} class="glass panel dialog" role="dialog" tabindex="-1" onkeydown={key} aria-modal="true" aria-labelledby="random-title" data-testid="random-dialog">
    <h2 id="random-title">Random spots</h2>
    <p class="faint small">One {diameter} µm spot on each of N grains drawn at random. The same seed draws the same grains; each spot's comment records it.</p>
    <div class="row">
      <label class="field">Spots <input bind:this={input} type="number" min="1" step="1" bind:value={count} data-testid="random-count" /></label>
      <label class="field">From
        <select bind:value={fromSelected} data-testid="random-from">
          <option value={false}>all grains in this area</option>
          <option value={true} disabled={selected.length < 2}>{selected.length} selected grains</option>
        </select>
      </label>
      <label class="field">Place at
        <select bind:value={placement} data-testid="random-placement">
          <option value="deepest">deepest point of the grain</option>
          <option value="random">a random point that fits</option>
        </select>
      </label>
    </div>
    <div class="row">
      <label class="field">Edge margin µm <input type="number" min="0" step="1" bind:value={marginUm} data-testid="random-margin" /></label>
      <label class="field">Seed <input type="number" min="1" step="1" bind:value={seed} data-testid="random-seed" /></label>
      <button onclick={() => (seed = newSeed())} data-testid="random-reroll" title="Draw again with a new seed">Reroll</button>
    </div>
    <div class="row">
      <label class="check"><input type="checkbox" bind:checked={skipSpotted} /> Skip grains with spots</label>
      <label class="check"><input type="checkbox" bind:checked={skipUnreviewed} /> Skip grains not yet accepted</label>
    </div>
    <p data-testid="random-summary">
      {result.eligible} of {pool.length} grains fit a {diameter} µm spot{#if left}; left out: {left}{/if}.
      {#if result.eligible < options.count && !invalid}<span class="warn">Only {result.eligible} can be placed.</span>{/if}
    </p>
    {#if result.picks.length}
      <p class="faint small picked" data-testid="random-preview">Grains, in naming order: {result.picks.map((p) => grainNumber(p.grain)).join(', ')}</p>
    {/if}
    <div class="row actions">
      <button onclick={oncancel}>Cancel</button>
      <button class="primary" disabled={invalid || !result.picks.length} onclick={apply} data-testid="random-apply">Place {result.picks.length} {result.picks.length === 1 ? 'spot' : 'spots'}</button>
    </div>
  </div>
</div>
<style>
  .backdrop { position: fixed; inset: 0; z-index: 80; display: grid; place-items: center; background: color-mix(in srgb, var(--bg) 55%, transparent); }
  .dialog { width: min(38rem, calc(100vw - 2rem)); max-height: calc(100vh - 2rem); overflow: auto; background: var(--glass-strong); }
  .row { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-2); margin-block: var(--space-2); }
  .row > * { min-width: 0; }
  input[type='number'] { width: 6rem; }
  .picked { max-height: 6rem; overflow: auto; overflow-wrap: anywhere; }
  .warn { color: var(--warning); }
  .actions { justify-content: flex-end; }
</style>
