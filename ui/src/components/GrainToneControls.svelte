<script lang="ts">
  import type { Grain, ToneParams } from '../lib/core/types';
  import { grainNumber } from '../lib/grain-lineage';
  let { tone, grains, disabled = false, canFind = false, onfind, onstart, onchange }: {
    tone: ToneParams; grains: Grain[]; disabled?: boolean; canFind?: boolean;
    onfind?: () => void; onstart?: () => void; onchange?: () => void;
  } = $props();
  const usable = $derived(grains.filter(g => !g.artifact && g.polygon_um.length >= 3));
  const unavailable = $derived(disabled || usable.length < 2);
  function edit<K extends keyof ToneParams['grain_norm']>(key: K, value: ToneParams['grain_norm'][K]) {
    if (unavailable) return;
    onstart?.();
    tone.grain_norm = { ...tone.grain_norm, [key]: value, robust: true, signal_guard: true };
    onchange?.();
  }
  function number(key: 'strength' | 'feather_um', input: HTMLInputElement) {
    if (!Number.isFinite(input.valueAsNumber)) return;
    edit(key, Math.max(0, Math.min(key === 'strength' ? 1 : Infinity, input.valueAsNumber)));
  }
</script>

<label class="check"><input type="checkbox" checked={tone.grain_norm.enabled} disabled={unavailable} data-testid="grain-norm" onchange={e => edit('enabled', e.currentTarget.checked)} /> equalize grains (median and spread)</label>
{#if usable.length < 2}
  <p class="faint small" data-testid="grain-norm-reason">
    {grains.length && !usable.length ? 'Flagged detections are excluded. Find or review grains first.' : 'Find at least two grains to equalize their tone.'}
  </p>
  {#if canFind}<button data-testid="grain-norm-find" disabled={disabled} onclick={onfind}>Find grains</button>{/if}
{/if}
<fieldset disabled={unavailable || !tone.grain_norm.enabled} aria-label="Per-grain tone">
  <label class="field">Strength {Math.round(tone.grain_norm.strength * 100)} %
    <input type="range" min="0" max="1" step="0.05" value={tone.grain_norm.strength} oninput={e => number('strength', e.currentTarget)} data-testid="grain-norm-strength" /></label>
  <div class="row3">
    <label class="field">Match to
      <select data-testid="grain-norm-reference" value={tone.grain_norm.reference ?? ''} onchange={e => edit('reference', e.currentTarget.value || null)}>
        <option value="">the area</option>
        {#each usable as g (g.id)}<option value={g.id}>grain {grainNumber(g)}</option>{/each}
      </select>
    </label>
    <label class="field">Soft edge µm <input data-testid="grain-norm-feather" type="number" min="0" step="0.5" value={tone.grain_norm.feather_um} oninput={e => number('feather_um', e.currentTarget)} /></label>
  </div>
</fieldset>
{#if tone.grain_norm.enabled && !unavailable}
  <p class="faint small">{tone.grain_norm.strength === 0 ? 'Strength 0 leaves the image unchanged.' : 'Faint detections stay unchanged; contrast boosts are limited.'}</p>
{/if}

<style>
  fieldset { border:0; margin:0; padding:0; min-width:0; display:grid; gap:var(--space-2); }
</style>
