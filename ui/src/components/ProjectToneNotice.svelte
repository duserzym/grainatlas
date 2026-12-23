<script lang="ts">
  import { current } from '../lib/store.svelte';
  const app = current();
  import { publishedAreaReady } from '../lib/published-pixels';
  import MoreMenu from '../lib/ui/MoreMenu.svelte';
  import { hasDisplayTone, type ToneScope } from '../lib/project-tone';
  let { area }: { area: string } = $props();
  const carried = $derived(app.toneState.carried?.includes(area) ?? false);
  const own = $derived(app.toneState.own.includes(area));
  function apply(scope: ToneScope) {
    const plan = app.toneApplication(area, scope);
    if (!plan?.changed.length) return;
    if (plan.overwrite && !confirm(`Change tone for ${plan.different} ${plan.different === 1 ? 'image' : 'images'}? This replaces tones already set for ${plan.overwrite === 1 ? 'an image' : 'some images'}.`)) return;
    app.applyTone(area, scope, true);
  }
</script>
<div class="tone-notice" class:carried>
  <p data-testid="tone-source">
    {carried ? 'Tone carried over from the last image you adjusted.' : own ? 'Tone set for this image.' : 'No tone set for this image.'}
  </p>
  <MoreMenu label="Apply tone to all" triggerText="Apply to all" disabled={app.readOnly || !publishedAreaReady(app,area)}>
    <button type="button" role="menuitem" onclick={()=>apply('sample')} disabled={app.readOnly}>All images in this sample</button>
    <button type="button" role="menuitem" onclick={()=>apply('project')} disabled={app.readOnly}>All images in this project</button>
  </MoreMenu>
  {#if hasDisplayTone(app.toneState.default)}
    <button type="button" data-testid="clear-project-tone" disabled={app.readOnly} title="Stop carrying tone to unopened images; keep tones already set or carried over" onclick={()=>app.clearToneDefault()}>Clear project default</button>
  {/if}
</div>
<style>
  .tone-notice { display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-1) var(--space-2);margin-bottom:var(--space-2); }
  .tone-notice :global(.more > button) { padding:var(--space-1) var(--space-2);font-size:0.78rem; }
  p { margin:0;font-size:0.8rem;line-height:1.3; }
  .carried p { color:var(--accent); }
  button { padding:var(--space-1) var(--space-2);font-size:0.78rem; }
</style>
