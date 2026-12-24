import { untrack } from 'svelte';
import { isHosted } from '@lab/bridge';
import { app } from './store.svelte';
import { mountMirror } from './mount-mirror';
import { boundAccountCache, boundMirror, checkAccountIdentity, onAccountIdentity, SERVER_SESSION_CHANGED } from './mount-browser';
import { AccountStatus, type AccountSnapshot } from './account-state';

export const accountStatus = new AccountStatus(async (server, token, refresh) => {
  const saved = await boundAccountCache(server, token, mountMirror);
  // A credential may change while the asynchronous cache lookup is in progress.
  if (isHosted() || app.hosted || app.server !== server || app.link.token.trim() !== token) return { state: 'offline' };
  return checkAccountIdentity(server, token, saved ?? {}, refresh);
},
  async (server, token) => (await boundMirror(server, token, mountMirror))?.display_name ?? '');
export const accountDialog = $state<{ open: boolean; returnFocus?: HTMLButtonElement }>({ open: false });
export const account = $state<{ value: AccountSnapshot }>({ value: accountStatus.snapshot });

/** Called once by main, after storage is ready; importing a component never starts I/O. */
export function startAccountStatus() {
  const unsubscribe = accountStatus.subscribe(value => { account.value = value; });
  const identity = onAccountIdentity((server, token, result) => accountStatus.accept(server, token, result));
  const credentials = () => accountStatus.credentials(isHosted() || app.hosted ? null : app.server, app.link.token);
  credentials();
  const stop = $effect.root(() => {
    $effect(() => { const server = app.server, token = app.link.token, hosted = app.hosted;
      untrack(() => accountStatus.credentials(isHosted() || hosted ? null : server, token)); });
  });
  const changed = () => queueMicrotask(credentials);
  const online = () => accountStatus.retryOffline();
  window.addEventListener(SERVER_SESSION_CHANGED, changed);
  window.addEventListener('online', online);
  const offline = () => {
    if (['checking', 'signed_in', 'offline'].includes(accountStatus.snapshot.state))
      accountStatus.accept(app.server ?? '', app.link.token.trim(), { state: 'offline' });
  };
  window.addEventListener('offline', offline);
  const timer = window.setInterval(() => accountStatus.retryOffline(), 60_000);
  return () => { stop(); unsubscribe(); identity(); accountStatus.stop(); clearInterval(timer);
    window.removeEventListener(SERVER_SESSION_CHANGED, changed); window.removeEventListener('online', online); window.removeEventListener('offline', offline); };
}
