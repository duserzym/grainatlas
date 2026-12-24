<script lang="ts">
  import type { Snippet } from 'svelte';
  import { isHosted } from '@lab/bridge';
  import { app } from '../lib/store.svelte';
  import { normalizeServer } from '../lib/upbdb';
  import { clearPublishStatusCache } from '../lib/publish-engine';
  import { clearPublishedFiles } from '../lib/published-files';
  import { clearSyncCache } from '../lib/sync-cache';
  import { hideMountCache } from '../lib/mount-browser';
  import { canSignInWithBrowser, cancelSignIn, signInWithBrowser } from '../lib/signin';
  import { account, accountStatus } from '../lib/account.svelte';
  let { dialog = false, closeAction }: { dialog?: boolean; closeAction?: Snippet } = $props();
  const accountName = $derived(account.value.state === 'signed_out' || account.value.state === 'expired'
    ? 'Not signed in' : account.value.name || (account.value.state === 'checking' ? 'Checking…' : 'Signed in'));
  const stateLine = $derived({
    signed_out: 'Sign in to connect to this server.',
    checking: 'Checking the connection…',
    signed_in: 'Signed in.',
    offline: 'Offline or server unavailable. You are still signed in.',
    expired: 'Your sign-in expired. Please sign in again.',
  }[account.value.state]);
  const testid = (name: string) => dialog ? `account-${name}` : name;
  let tokenInput = $state<HTMLInputElement>();
  // Keep a draft while typing. Only committed credentials reach the account checker.
  let tokenText = $state(app.link.token);
  $effect(() => { tokenText = app.link.token; });
  function saveToken() {
    app.link.token = tokenText;
    app.saveLink();
    accountStatus.credentials(app.server, app.link.token);
  }
  const hosted = $derived(isHosted() || app.hosted);
  let serverText = $state(app.link.server);
  $effect(() => { serverText = dialog ? app.server ?? '' : app.link.server; });
  const serverBad = $derived(serverText.trim() !== '' && !normalizeServer(serverText));
  function saveServer() {
    if (serverBad) return;
    app.link.server = normalizeServer(serverText) ?? '';
    serverText = app.link.server;
    app.saveLink();
  }

  const browserSignIn = $derived(canSignInWithBrowser(hosted));
  let signingIn = $state(false);
  let signInText = $state('');
  let signInError = $state('');
  async function signIn() {
    saveServer();
    if (!app.server) { signInError = 'Set the UPbDB server first.'; return; }
    signingIn = true;
    signInError = '';
    signInText = 'Finish signing in in your browser…';
    try {
      const { token, name } = await signInWithBrowser(app.server);
      app.link.token = token;
      app.link.rememberToken = true;
      app.saveLink();
      accountStatus.credentials(app.server, app.link.token);
      accountStatus.rememberName(name);
      signInText = `Signed in as ${name}. The token is kept on this computer.`;
    } catch (e) {
      signInText = '';
      signInError = e instanceof Error ? e.message : String(e);
    } finally {
      signingIn = false;
    }
  }
  function signOut() {
    clearSyncCache();
    clearPublishStatusCache();
    void clearPublishedFiles();
    app.sessionToken = null; app.sessionServer = null;
    hideMountCache();
    app.link.token = '';
    app.saveLink();
    accountStatus.credentials(app.server, '');
    signInText = 'Signed out on this computer.';
    signInError = '';
  }

</script>

{#if dialog}
  <div class="dialog-controls">
    <label class="field">Server
      <input type="url" placeholder="http://localhost:8000" bind:value={serverText} readonly={!!app.serverOverride} onchange={saveServer} aria-invalid={serverBad} data-testid="account-server" />
    </label>
    <div class="field">Account <span data-testid="account-name">{accountName}</span></div>
    {#if !hosted && !browserSignIn && ['signed_out', 'expired'].includes(account.value.state)}
      <label class="field">Token
        <input bind:this={tokenInput} type="password" autocomplete="off" placeholder="bearer token from UPbDB" bind:value={tokenText} onchange={saveToken} data-testid="account-token" />
      </label>
      <p class="faint small">Paste a token from your UPbDB account.</p>
      <label class="check"><input type="checkbox" bind:checked={app.link.rememberToken} onchange={() => app.saveLink()} /> Remember sign-in on this computer</label>
    {/if}
    <p class="state-line faint small" role={signInError ? 'alert' : 'status'} data-testid="account-state" title={account.value.detail || undefined}>{signInError || (signingIn ? signInText : stateLine)}</p>
    {#if ['signed_in', 'offline'].includes(account.value.state) && !app.link.rememberToken}
      <p class="faint small" data-testid="account-session">This sign-in lasts until {browserSignIn ? 'the app' : 'this tab'} closes.</p>
    {/if}
    <div class="actions">
      {#if !hosted}
        {#if !app.link.token || account.value.state === 'expired' || signingIn}
          {@render signInAction()}
        {:else}
          {@render signOutAction()}
        {/if}
      {/if}
      {@render closeAction?.()}
    </div>
  </div>
{:else}
    <label class="field">Server
      <input type="url" placeholder="http://localhost:8000" bind:value={serverText} readonly={dialog && !!app.serverOverride} onchange={saveServer} aria-invalid={serverBad} data-testid={testid("server")} />
    </label>
    {#if !dialog}<p class="faint small">
      {#if app.serverOverride}This page was opened for {app.serverOverride}, which is used until it is reloaded without <code>?server=</code>.{:else if !app.link.server && app.server}grainatlas is served by {app.server} and uses it.{:else}The UPbDB service that receives atlas bundles and spots and gives results. Empty = none; grainatlas works the same without it.{/if}
    </p>
    {/if}
    {#if hosted}
      <p class="faint small">In UPb Lab the shell's sign-in is used (no token needed here).</p>
    {:else}
      {#if browserSignIn && !dialog}
        <div class="openrow">
          {@render signInAction()}
        </div>
        {#if signInText}<p class="small" role={dialog ? undefined : "status"}>{signInText}</p>{/if}
        {#if signInError}<p class="small error" role="alert">{signInError}</p>{/if}
        <p class="faint small">Opens the server's sign-in page in your browser (any method it offers). Or paste a token below.</p>
      {/if}
      {#if !dialog && app.link.token && !signingIn}{@render signOutAction()}{/if}
      {#if !dialog || !browserSignIn}
      <label class="field">Token
        <input bind:this={tokenInput} type="password" autocomplete="off" placeholder="bearer token from UPbDB" bind:value={tokenText} onchange={saveToken} data-testid={testid("token")} />
      </label>
      <label class="check"><input type="checkbox" bind:checked={app.link.rememberToken} onchange={() => app.saveLink()} /> remember the token on this computer (else until this tab closes)</label>
      {/if}
    {/if}
{/if}

{#snippet signInAction()}
  {#if signingIn}
    <button onclick={() => void cancelSignIn()} data-testid={testid("sign-in-cancel")}>Cancel</button>
  {:else}
    <button class="primary" onclick={browserSignIn ? signIn : () => { if (tokenText.trim()) saveToken(); else tokenInput?.focus(); }} disabled={browserSignIn && !app.server && !serverText.trim()} data-testid={testid("sign-in")}>Sign in…</button>
  {/if}
{/snippet}
{#snippet signOutAction()}
  <button onclick={signOut} data-testid={testid("sign-out")}>Sign out</button>
{/snippet}

<style>
  .error { color: var(--danger); }
  .small { font-size: 0.8rem; }
  .openrow { display: flex; gap: var(--space-2); align-items: end; }
  .actions { display:flex; justify-content:flex-end; align-items:center; gap:var(--space-2); }
  .dialog-controls { display:grid; gap:var(--space-3); }
  .dialog-controls .field { gap:var(--space-1); font-size:12px; }
  .dialog-controls .field span { color:var(--text); font-size:14px; }
  .dialog-controls .field input { width:100%; height:34px; font-size:14px; }
  .dialog-controls p { margin:0; font-size:13px; color:var(--text-muted); }
  .dialog-controls .check { font-size:13px; }
  .dialog-controls .state-line { margin-top:var(--space-1); }
  .dialog-controls .actions { margin-top:var(--space-2); }
</style>
