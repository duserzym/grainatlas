<script lang="ts">
  import { tick } from 'svelte';
  import { accountDialog } from '../lib/account.svelte';
  import AccountControls from './AccountControls.svelte';
  let dialog = $state<HTMLDivElement>();
  let closeButton = $state<HTMLButtonElement>();
  async function close() {
    accountDialog.open = false;
    await tick();
    const button = accountDialog.returnFocus;
    (button?.isConnected ? button : document.querySelector<HTMLButtonElement>('[data-testid="account-button"]'))?.focus();
  }
  function key(event: KeyboardEvent) {
    if (!accountDialog.open || !dialog || !['Escape', 'Tab'].includes(event.key)) return;
    event.stopImmediatePropagation();
    if (event.key === 'Escape') { event.preventDefault(); void close(); }
    if (event.key === 'Tab') {
      const controls = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), a[href]')];
      const index = controls.indexOf(document.activeElement as HTMLElement);
      event.preventDefault();
      const next = index < 0 ? event.shiftKey ? controls.length - 1 : 0
        : (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
      (controls[next] ?? dialog).focus();
    }
  }
  $effect(() => {
    if (accountDialog.open && dialog && closeButton) {
      const server = dialog.querySelector<HTMLInputElement>('[data-testid="account-server"]');
      const primary = dialog.querySelector<HTMLButtonElement>('[data-testid="account-sign-in"]:not(:disabled)');
      (server && !server.value.trim() ? server : primary ?? closeButton).focus();
    }
  });
</script>

<svelte:window onkeydowncapture={key} />

{#if accountDialog.open}
  <div class="backdrop" role="presentation">
    <div bind:this={dialog} id="account-dialog" class="glass panel opaque-popover dialog" role="dialog" tabindex="-1"
      onkeydown={event => event.stopPropagation()}
      aria-modal="true" aria-labelledby="account-title" data-testid="account-dialog">
      <h2 id="account-title">Account</h2>
      <AccountControls dialog>
        {#snippet closeAction()}<button bind:this={closeButton} onclick={close}>Close</button>{/snippet}
      </AccountControls>
    </div>
  </div>
{/if}

<style>
  .backdrop { position:fixed; inset:0; z-index:80; display:grid; place-items:center; background:rgb(0 0 0 / 65%); }
  .dialog.panel { display:grid; gap:var(--space-4); width:min(400px, calc(100vw - 2rem)); padding:20px; box-sizing:border-box;
    max-height:calc(100vh - 2rem); overflow:auto; overflow-wrap:anywhere; }
  .dialog h2 { margin:0; font-size:16px; font-weight:600; }
  .dialog :global(button) { height:32px; }
  .dialog :global(button:not(.primary)) { background:transparent; border:1px solid var(--hairline); transition:background var(--motion); }
</style>
