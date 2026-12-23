<script lang="ts">
  import Histogram from './Histogram.svelte';
  import Icon from '../lib/ui/Icon.svelte';
  import { current } from '../lib/store.svelte';
  const app = current();
  import type { ToneParams } from '../lib/core/types';
  import { DISPLAY_DEFAULTS, sliderRange, type ToneSlider } from '../lib/tone-controls';
  let { tone, bins, lut, more = $bindable(false), before = $bindable(false), showClipping = $bindable(false), gpu = false, autoDisabled = false, auto, reset, onstart, onend }: {
    tone: ToneParams;
    bins: Uint32Array | null;
    lut: Uint8Array;
    more?: boolean;
    before?: boolean;
    showClipping?: boolean;
    gpu?: boolean;
    autoDisabled?: boolean;
    auto: () => void;
    reset?: () => void;
    onstart?: () => void;
    onend?: (carry?: boolean) => void;
  } = $props();
  const basicSliders: ToneSlider[] = ['exposure', 'contrast'];
  const zoneSliders: ToneSlider[] = ['highlights', 'shadows', 'whites', 'blacks'];
  let active = false, initial = 0, fine = false;
  let temporary = $state(false);
  function begin() {
    before = false;
    onstart?.();
  }
  function start(value = 0) {
    if (!active) {
      active = true;
      initial = value;
      begin();
    }
  }
  function end() {
    if (!active)
      return;
    active = false;
    temporary = false;
    onend?.();
  }
  let pinned = $state(false);
  let shownTone: ToneParams | undefined;
  $effect(() => { if (shownTone && tone !== shownTone) { pinned=false; temporary=false; before=false; showClipping=false; } shownTone=tone; });
  $effect(() => {
    showClipping = !before && (pinned || temporary);
  });
  function change(key: keyof ToneParams, value: number | boolean) {
    begin();
    Object.assign(tone, { [key]: value });
    onend?.(key in DISPLAY_DEFAULTS);
  }
  function number(k: 'black' | 'white' | 'gamma', n: number) {
    if (!Number.isFinite(n))
      n = DISPLAY_DEFAULTS[k];
    n = k === 'gamma' ? Math.max(.1, Math.min(5, n)) : k === 'black' ? Math.max(0, Math.min(tone.white - .0001, n)) : Math.min(1, Math.max(tone.black + .0001, n));
    change(k, n);
  }
  function setSlider(key: ToneSlider, value: number) {
    if (key === 'exposure' && Math.abs(value) > 2 || key === 'contrast' && value > 100) tone.extended_range = true;
    tone[key] = value;
  }
  function resetSlider(key: ToneSlider) {
    change(key, 0);
  }
  function clipping(active: boolean) {
    temporary = active;
  }
  function formatSlider(key: ToneSlider, value: number) {
    const v = Math.abs(value) < 1e-9 ? 0 : value;
    const sign = v > 0 ? '+' : '';
    return key === 'exposure' ? `${sign}${v.toFixed(2)} EV` : `${sign}${v.toFixed(0)}`;
  }
  function fillStyle(key: ToneSlider, value: number) {
    const { min, max } = sliderRange(key);
    const zero = -min / (max - min) * 100;
    const position = (Math.max(min, Math.min(max, value)) - min) / (max - min) * 100;
    return `left:${Math.min(zero, position)}%;width:${Math.abs(position - zero)}%`;
  }
</script>
{#snippet sliderRow(key: ToneSlider)}
  {@const value = tone[key] ?? 0}
  <label class="field tone-slider" class:changed={value !== 0} title="Double-click to reset; hold Shift for fine adjustment" ondblclick={() => resetSlider(key)}>
    <span class="slider-head">
      <span class="slider-name">{key[0].toUpperCase() + key.slice(1)}</span>
      <output class="num">{formatSlider(key, value)}</output>
    </span>
    <span class="slider-control">
      <span class="slider-rail" aria-hidden="true">
        <span class="slider-fill-bounds">
          <span class="slider-fill" style={fillStyle(key, value)}></span>
        </span>
      </span>
      <span class="slider-zero" style:left={`calc(6px + (100% - 12px) * ${-sliderRange(key).min / (sliderRange(key).max - sliderRange(key).min)})`} aria-hidden="true"></span>
      <input data-testid="tone-{key}" aria-label={key} type="range" min={sliderRange(key).min} max={sliderRange(key).max} step={sliderRange(key).step} value={tone[key]??0}
        onpointerdown={e=>{start(tone[key]??0);fine=e.shiftKey;if(key==='whites'||key==='blacks')clipping(e.altKey);}}
        onpointermove={e=>{fine=e.shiftKey;if(active&&(key==='whites'||key==='blacks'))clipping(e.altKey);}}
        oninput={e=>{before=false;const el=e.currentTarget;if(!active){begin();setSlider(key,el.valueAsNumber);onend?.();}else{const v=initial+(el.valueAsNumber-initial)*(fine?.1:1);setSlider(key,sliderRange(key).step>=1?Math.round(v):Math.round(v*100)/100);}}}
        onpointerup={end} onpointercancel={end} onlostpointercapture={end} />
    </span>
  </label>
{/snippet}
<div class="tone-controls" data-testid="tone-controls">
  <Histogram {bins} {lut} bind:black={tone.black} bind:white={tone.white} bind:gamma={tone.gamma} onstart={begin} onend={()=>onend?.()} onclipping={clipping} />
  <div class="tone-sliders">
    {#each basicSliders as key}{@render sliderRow(key)}{/each}
  </div>
  <label class="check tone-switch" class:changed={tone.invert ?? false}>
    <span>Invert</span>
    <input class="switch" data-testid="tone-invert" type="checkbox" checked={tone.invert??false} onchange={e=>change('invert',e.currentTarget.checked)} />
  </label>
  <div class="tone-actions">
    <span data-testid="tone-auto"><button type="button" data-testid="auto-tone" disabled={autoDisabled} onclick={()=>{before=false;auto();}}>Auto</button></span>
    <span data-testid="tone-before-after"><button type="button" data-testid="before-after" aria-pressed={before} onclick={()=>before=!before}>Before / After</button></span>
    <span data-testid="tone-reset"><button type="button" data-testid="reset-tone" title="Reset this image to neutral tone" onclick={()=>{before=false;if(reset)reset();else{onstart?.();Object.assign(tone,DISPLAY_DEFAULTS);onend?.();}}}>Reset tone</button></span>
  </div>
  <button type="button" class="tone-disclosure" data-testid="tone-more" aria-expanded={more} onclick={()=>{more=!more;app.saveLayout();}}>
    <span>{more ? 'Less' : 'More'}</span>
    <span class="chevron" class:open={more} aria-hidden="true"><Icon kind="chevron-left" /></span>
  </button>
  {#if more}
    <div class="tone-advanced">
      <div class="tone-group">
        <div class="tone-heading">Tone zones</div>
        <div class="tone-sliders">
          {#each zoneSliders as key}{@render sliderRow(key)}{/each}
        </div>
      </div>
      <div class="tone-group">
        <div class="tone-heading">Levels</div>
        <div class="tone-numbers tone-numbers-3">
          {#each ['black','white','gamma'] as key}
            {@const k=key as 'black'|'white'|'gamma'}
            <label class="field"><span>{key[0].toUpperCase()+key.slice(1)}</span><input data-testid="tone-{key}-input" aria-label={key} type="number" min={k==='gamma'?.1:0} max={k==='gamma'?5:1} step={k==='gamma'?.01:.0001} value={Number(tone[k].toFixed(k==='gamma'?2:4))} oninput={e=>number(k,e.currentTarget.valueAsNumber)} /></label>
          {/each}
        </div>
      </div>
      <div class="tone-group">
        <div class="tone-heading">Stretch</div>
        <div class="tone-numbers tone-numbers-2">
          <label class="field"><span>Low %</span><input data-testid="low-pct" type="number" min="0" max="50" step="0.1" value={tone.low_pct} oninput={e=>change('low_pct',Math.max(0,Math.min(50,e.currentTarget.valueAsNumber||0)))} /></label>
          <label class="field"><span>High %</span><input data-testid="high-pct" type="number" min="50" max="100" step="0.1" value={tone.high_pct} oninput={e=>change('high_pct',Math.max(50,Math.min(100,e.currentTarget.valueAsNumber||100)))} /></label>
        </div>
      </div>
      <div class="tone-group">
        <label class="check tone-switch" class:changed={tone.clahe}>
          <span class="tone-heading">Local contrast</span>
          <input class="switch" data-testid="clahe" type="checkbox" checked={tone.clahe} onchange={e=>change('clahe',e.currentTarget.checked)} />
        </label>
        {#if tone.clahe}
          <div class="tone-numbers tone-numbers-2">
            <label class="field"><span>Tile px</span><input data-testid="clahe-tile" type="number" min="16" step="16" value={tone.clahe_tile} oninput={e=>change('clahe_tile',Math.max(16,Math.round(e.currentTarget.valueAsNumber||64)))} /></label>
            <label class="field"><span>Clip</span><input data-testid="clahe-clip" type="number" min="1" step="0.5" value={tone.clahe_clip} oninput={e=>change('clahe_clip',Math.max(1,e.currentTarget.valueAsNumber||2.5))} /></label>
          </div>
        {/if}
      </div>
      {#if gpu}
        <div class="tone-group tone-footer">
          <label class="check tone-switch" class:changed={pinned}>
            <span>Show clipping</span>
            <input class="switch" data-testid="tone-show-clipping" type="checkbox" checked={pinned} onchange={e=>pinned=e.currentTarget.checked} />
          </label>
        </div>
      {/if}
    </div>
  {/if}
</div>
<style>
  .tone-controls {
    display: grid;
    gap: 8px;
    min-width: 0;
  }
  .tone-sliders {
    display: grid;
    gap: 5px;
    min-width: 0;
  }
  .tone-controls label.tone-slider {
    display: grid;
    gap: 1px;
    font-size: 0.78rem;
    color: var(--text-muted);
    cursor: default;
    user-select: none;
  }
  .slider-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--space-1);
    line-height: 1.25;
  }
  .slider-name {
    font-weight: 500;
  }
  .tone-slider output {
    font-size: 0.75rem;
    color: var(--text-faint);
    font-variant-numeric: tabular-nums;
  }
  .tone-controls label.tone-slider.changed,
  .tone-controls label.tone-slider.changed output {
    color: var(--accent);
  }
  .tone-controls label.tone-slider.changed output {
    font-weight: 600;
  }
  .slider-control {
    position: relative;
    display: flex;
    align-items: center;
    height: 16px;
  }
  .slider-rail {
    position: absolute;
    left: 0;
    right: 0;
    height: 3px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--text) 16%, transparent);
    pointer-events: none;
  }
  .slider-fill-bounds {
    position: absolute;
    inset: 0 6px;
  }
  .slider-fill {
    position: absolute;
    top: 0;
    bottom: 0;
    border-radius: 999px;
    background: var(--accent);
  }
  .slider-zero {
    position: absolute;
    left: 50%;
    width: 1.5px;
    height: 9px;
    transform: translateX(-50%);
    border-radius: 1px;
    background: color-mix(in srgb, var(--text) 32%, transparent);
    pointer-events: none;
  }
  .tone-slider input[type='range'] {
    position: relative;
    z-index: 1;
    width: 100%;
    height: 16px;
    margin: 0;
    padding: 0;
    background: transparent;
    border: 0;
    appearance: none;
    -webkit-appearance: none;
    cursor: pointer;
  }
  .tone-slider input[type='range']::-webkit-slider-runnable-track {
    height: 3px;
    background: transparent;
    border: 0;
  }
  .tone-slider input[type='range']::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 12px;
    height: 12px;
    margin-top: -4.5px;
    border-radius: 50%;
    background: var(--panel-opaque);
    border: 1.5px solid var(--text-muted);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.22);
    transition: border-color var(--motion), background var(--motion);
  }
  .tone-slider input[type='range']::-moz-range-track {
    height: 3px;
    background: transparent;
    border: 0;
  }
  .tone-slider input[type='range']::-moz-range-thumb {
    width: 12px;
    height: 12px;
    box-sizing: border-box;
    border-radius: 50%;
    background: var(--panel-opaque);
    border: 1.5px solid var(--text-muted);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.22);
    transition: border-color var(--motion), background var(--motion);
  }
  .tone-slider.changed input[type='range']::-webkit-slider-thumb,
  .tone-slider input[type='range']:hover:not(:disabled)::-webkit-slider-thumb {
    border-color: var(--accent);
  }
  .tone-slider.changed input[type='range']::-moz-range-thumb,
  .tone-slider input[type='range']:hover:not(:disabled)::-moz-range-thumb {
    border-color: var(--accent);
  }
  .tone-slider input[type='range']:disabled {
    cursor: default;
    opacity: 0.45;
  }

  .tone-controls label.tone-switch {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    font-size: 0.78rem;
    font-weight: 500;
    color: var(--text-muted);
    cursor: pointer;
    user-select: none;
  }
  .tone-controls label.tone-switch.changed {
    color: var(--accent);
  }
  .tone-controls label.tone-switch.changed .tone-heading {
    color: var(--accent);
  }
  .tone-switch input.switch {
    appearance: none;
    -webkit-appearance: none;
    position: relative;
    flex: none;
    width: 28px;
    height: 16px;
    margin: 0;
    padding: 0;
    border-radius: 999px;
    border: 1px solid var(--hairline);
    background: color-mix(in srgb, var(--text) 16%, transparent);
    cursor: pointer;
    transition: background var(--motion), border-color var(--motion);
  }
  .tone-switch input.switch::after {
    content: '';
    position: absolute;
    top: 1px;
    left: 1px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--ov-spot-selected);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
    transition: transform var(--motion);
  }
  .tone-switch input.switch:checked {
    background: var(--accent);
    border-color: var(--accent);
  }
  .tone-switch input.switch:checked::after {
    transform: translateX(12px);
  }
  .tone-switch input.switch:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .tone-actions {
    display: flex;
    gap: var(--space-1);
    min-width: 0;
  }
  .tone-actions span {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
  }
  .tone-actions button {
    flex: 1 1 auto;
    min-width: 0;
    height: 28px;
    padding: 0 7px;
    font-size: 0.78rem;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    border-radius: calc(var(--radius-sm) / 2);
    border: 1px solid var(--hairline);
    background: var(--glass-strong);
  }
  .tone-actions button:hover:not(:disabled) {
    background: var(--accent-soft);
    border-color: var(--accent);
  }
  .tone-actions button[aria-pressed='true'] {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
    box-shadow: inset 0 0 0 1px var(--accent);
  }

  button.tone-disclosure {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    height: 26px;
    padding: 0 6px;
    font-size: 0.78rem;
    font-weight: 500;
    color: var(--text-muted);
    background: transparent;
    border: 1px solid transparent;
    border-radius: calc(var(--radius-sm) / 2);
  }
  button.tone-disclosure:hover:not(:disabled) {
    background: var(--row-hover);
    border-color: var(--hairline);
    color: var(--text);
  }
  .chevron {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transform: rotate(-90deg);
    transition: transform var(--motion);
  }
  .chevron.open {
    transform: rotate(90deg);
  }
  .chevron :global(svg) {
    width: 14px;
    height: 14px;
  }

  .tone-advanced {
    display: grid;
    gap: 10px;
    padding-top: 8px;
    border-top: 1px solid var(--hairline);
    min-width: 0;
  }
  .tone-group {
    display: grid;
    gap: 5px;
    min-width: 0;
  }
  .tone-heading {
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--text-faint);
    letter-spacing: 0.01em;
    line-height: 1.2;
  }
  .tone-numbers {
    display: grid;
    gap: 6px;
    min-width: 0;
  }
  .tone-numbers-3 {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .tone-numbers-2 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .tone-numbers label.field {
    display: grid;
    gap: 2px;
    font-size: 0.72rem;
    color: var(--text-muted);
    min-width: 0;
  }
  .tone-numbers input[type='number'] {
    width: 100%;
    min-width: 0;
    height: 26px;
    padding: 2px 6px;
    font-size: 0.78rem;
    font-variant-numeric: tabular-nums;
    border-radius: calc(var(--radius-sm) / 2);
    background: var(--glass-strong);
    border: 1px solid var(--hairline);
  }
  .tone-footer {
    padding-top: 6px;
    border-top: 1px solid var(--hairline);
  }
</style>
