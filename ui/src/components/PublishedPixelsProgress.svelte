<script lang="ts">
  import ProgressBar from '../lib/ui/ProgressBar.svelte';
  import {current} from '../lib/store.svelte';
  import {retryPublishedPixels} from '../lib/published-pixels';
  const app=current();
</script>

{#if app.pixelsLoad}
  <div class="glass panel" role="status" data-testid="pixels-loading">
    <div class="small">
      {#if app.pixelsLoad.error}Full-resolution images: {app.pixelsLoad.error}
      {:else}Loading full-resolution images: {app.pixelsLoad.done} of {app.pixelsLoad.total} tiles. You can keep working.{/if}
      <ProgressBar value={app.pixelsLoad.done} total={app.pixelsLoad.total} noun="Full-resolution images" hideCaption />
    </div>
    {#if app.cancelPixelsLoad && !app.pixelsLoad.error}
      <button onclick={()=>app.cancelPixelsLoad?.()}>Stop</button>
    {:else}
      <button disabled={!!app.cancelPixelsLoad} onclick={()=>void retryPublishedPixels(app)}>Retry</button>
    {/if}
  </div>
{/if}

<style>
  .panel {display:flex;align-items:center;gap:var(--space-2);margin:0 var(--space-2) var(--space-2);padding:var(--space-2) var(--space-3);}
  .small {flex:1;min-width:0;overflow-wrap:anywhere;}
  button {flex:none;}
</style>
