<script lang="ts">
  import { isHosted } from '@lab/bridge';
  import { app } from '../lib/store.svelte';
  import { account, accountDialog, accountStatus } from '../lib/account.svelte';
  import { accountView } from '../lib/account-state';
  import Icon from '../lib/ui/Icon.svelte';
  let { compact = false }: { compact?: boolean } = $props();
  const view = $derived(accountView(account.value));
  let button = $state<HTMLButtonElement>();
  // Always include the full identity; CSS alone caps the visible label.
  const title = $derived(accountView(account.value, true).title);
  function open() {
    accountDialog.returnFocus = button;
    accountDialog.open = true;
    void accountStatus.check();
  }
</script>

{#if !isHosted() && !app.hosted}
  <button bind:this={button} class="account-button" class:compact data-testid="account-button" data-state={account.value.state}
    aria-label={view.text} aria-describedby="account-connection" {title}
    aria-haspopup="dialog" aria-expanded={accountDialog.open} aria-controls={accountDialog.open ? 'account-dialog' : undefined} onclick={open}>
    <span class="dot" class:ring={account.value.state === 'offline'} aria-hidden="true"></span>
    {#if compact}
      {#if view.person}<Icon kind="person" />{:else}<span aria-hidden="true">{view.initials}</span>{/if}
    {:else}
      {#if view.person}<Icon kind="person" />{/if}
      <span class="name">{view.text}</span>
    {/if}
  </button>
  <span id="account-connection" hidden>{view.description}</span>
{/if}

<style>
  button.account-button { display:inline-flex; align-items:center; justify-content:flex-start; gap:var(--space-2);
    flex:none; box-sizing:border-box; min-width:0; height:2rem; padding:0 var(--space-2); white-space:nowrap;
    border:1px solid transparent; border-radius:var(--radius); background:transparent; font-weight:600; }
  button.account-button[data-state='signed_out'], button.account-button[data-state='expired'] {
    border-color:color-mix(in srgb, var(--accent) 50%, transparent);
    background:color-mix(in srgb, var(--accent) 3%, transparent);
  }
  .name { max-width:170px; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .account-button :global(svg) { flex:none; width:18px; height:18px; }
  .dot { box-sizing:border-box; flex:none; width:8px; height:8px; border:2px solid var(--warning); background:var(--warning); border-radius:50%; }
  [data-state='checking'] .dot { background:var(--text-faint); border-color:var(--text-faint); }
  [data-state='signed_in'] .dot { background:var(--ok); border-color:var(--ok); }
  .dot.ring { background:transparent; }
  button.account-button.compact { position:relative; flex:none; justify-content:center; width:2rem; min-width:2rem; height:2rem; padding:0; border-radius:50%; font-size:0.75rem; border:1px solid var(--hairline); transition:background var(--motion); }
  button.account-button.compact[data-state='signed_out'], button.account-button.compact[data-state='expired'] { border-color:color-mix(in srgb, var(--accent) 50%, transparent); }
  .compact .dot { position:absolute; right:0; bottom:0; box-shadow:0 0 0 2px var(--bg); }
</style>
