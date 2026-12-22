<script lang="ts">
  import type { PaperBrightness } from '../lib/paper-brightness';
  let { value, onchange, testStrip, saveStrip, disabled = false }: {
    value: PaperBrightness;
    onchange: (value: PaperBrightness) => void;
    testStrip?: () => void;
    saveStrip?: () => void;
    disabled?: boolean;
  } = $props();
</script>

<fieldset disabled={disabled}>
  <label class="check"><input type="checkbox" role="switch" aria-label="Paper brightness" checked={value.enabled}
    onchange={event => onchange({ ...value, enabled: event.currentTarget.checked })} /> Paper brightness</label>
  <label class="field">Brightness <span class="num">{value.gamma.toFixed(2)}</span>
    <input type="range" aria-label="Paper brightness amount" min="1.00" max="1.80" step="0.05"
      value={value.gamma} disabled={!value.enabled}
      oninput={event => onchange({ ...value, gamma: Number(event.currentTarget.value) })} />
  </label>
  <p class="faint small">Prints slightly brighter to make up for ink spread on paper. The screen does not change.</p>
  {#if testStrip}<button type="button" onclick={testStrip}>Print test strip</button>{/if}
  {#if saveStrip}<button type="button" onclick={saveStrip}>Save test strip PDF</button>{/if}
</fieldset>

<style>
  fieldset { margin: 0; min-width: 0; border: 1px solid var(--hairline); border-radius: var(--radius-sm); padding: var(--space-2); display: grid; gap: var(--space-1); }
  p { margin: 0; }
</style>
