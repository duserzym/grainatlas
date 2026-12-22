<script lang="ts">
  import { app, current } from '../lib/store.svelte';
  import { dismissLighting, lightingDismissed, lightingUpdates, updateLighting } from '../lib/lighting-update';
  let { area }: { area: string } = $props();
  let dismissedFor = $state('');
  const ids = $derived(lightingUpdates(app));
  const uuid = $derived(app.project?.uuid ?? '');
  const hidden = $derived(!uuid || dismissedFor === uuid || lightingDismissed(uuid));
</script>

{#if ids.includes(area) && !hidden}
  <div class="faint small lighting-notice" data-testid="lighting-update-notice">
    <span>This image uses the older lighting correction, which can leave a line across grains.</span>
    <button class="link" disabled={!!app.busy} onclick={() => updateLighting(current(), [area])} data-testid="update-lighting">Update lighting</button>
    <button class="link" disabled={!!app.busy} onclick={() => updateLighting(current(), ids)} data-testid="update-all-lighting">Update all {ids.length} {ids.length === 1 ? 'image' : 'images'}</button>
    <button class="link" aria-label="Dismiss lighting notice" onclick={() => { dismissLighting(uuid); dismissedFor = uuid; }}>Dismiss</button>
  </div>
{/if}

<style>
  .lighting-notice { display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-1) var(--space-2);padding:var(--space-1) var(--space-2); }
</style>
