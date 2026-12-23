<script lang="ts">
  import ProgressBar from '../lib/ui/ProgressBar.svelte';
  import { current } from '../lib/store.svelte';
  import { loadPublishedPixels } from '../lib/remote';
  const app = current();
  const foreground = $derived(!!app.busy && /print|export|registration/i.test(app.busy.label));
</script>

{#if app.pixelsLoad}
  <div class="glass panel" class:foreground role={app.pixelsLoad.error ? 'alert' : 'status'} data-testid="pixels-loading">
    <div class="small">
      {#if app.pixelsLoad.error}Full-resolution images: {app.pixelsLoad.error}
      {:else}Loading full-resolution images: {app.pixelsLoad.done} of {app.pixelsLoad.total} tiles.{/if}
      {#if foreground}<ProgressBar value={app.pixelsLoad.done} total={app.pixelsLoad.total} noun="Full-resolution images" hideCaption />{/if}
    </div>
    {#if app.cancelPixelsLoad && !app.pixelsLoad.error}
      <button onclick={() => app.cancelPixelsLoad?.()}>Stop</button>
    {:else}
      <button disabled={!!app.cancelPixelsLoad} onclick={() => void loadPublishedPixels(app)}>Retry</button>
    {/if}
  </div>
{/if}

<style>
  .panel { display:flex; align-items:center; gap:var(--space-2); position:absolute;z-index:12;right:var(--space-2);bottom:var(--space-2);max-width:min(28rem,calc(100% - 2 * var(--space-2)));margin:0; padding:var(--space-2) var(--space-3); }
  .foreground {left:var(--space-2);max-width:none;}
  .small { flex:1; min-width:0; overflow-wrap:anywhere; }
  button { flex:none; }
</style>
