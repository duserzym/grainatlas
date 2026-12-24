import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountStatus, accountView, type AccountResult, type AccountState } from './account-state';
import { accountIdentityResult, browserAccount, checkAccountIdentity, hideMountCache, mountPage, mountPath, onAccountIdentity, observeServerToken, readResponse } from './mount-browser';

const server = 'https://upbdb.example.org';
const name = 'Alex Example';
const signedIn = { state: 'signed_in', name } as const;
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; };
beforeEach(() => hideMountCache());
afterEach(() => { vi.restoreAllMocks(); });

describe('account presentation', () => {
  it.each([
    ['signed_out', '', 'Sign in', `Sign in to ${server}`],
    ['checking', '', 'Checking…', `Checking the connection to ${server}`],
    ['checking', name, name, `Checking the connection to ${server}`],
    ['signed_in', name, name, `Signed in to ${server}`],
    ['offline', name, name, 'Offline or server unavailable. You are still signed in.'],
    ['offline', '', 'Signed in', 'Offline or server unavailable. You are still signed in.'],
    ['expired', name, 'Sign in', 'Your sign-in expired. Please sign in again.'],
  ])('%s has text and a non-colour state description', (state, saved, text, description) => {
    const view = accountView({ state: state as AccountState, name: saved, server, detail: '' });
    expect(view.text).toBe(text); expect(view.description).toBe(description);
    expect(view.title).toBe(description);
    expect(accountView({ state: state as AccountState, name: saved, server, detail: '' }, true).title)
      .toBe(text === name ? `${name}\n${description}` : description);
  });
  it('has a generic server tooltip, initials and a person outline fallback', () => {
    expect(accountView({ state: 'signed_out', name: '', server: '', detail: '' }).description).toBe('Sign in to UPbDB');
    expect(accountView({ state: 'signed_in', name, server, detail: '' })).toMatchObject({ initials: 'AE', person: false });
    expect(accountView({ state: 'expired', name, server, detail: '' }).person).toBe(true);
  });
});

describe('account lifecycle', () => {
  it('does no work without both credentials, and coalesces startup/dialog checks', async () => {
    const read = vi.fn(async () => signedIn), saved = vi.fn(async () => '');
    const status = new AccountStatus(read, saved);
    status.credentials(null, 'example-token'); status.credentials(server, '');
    await status.check(); status.retryOffline();
    expect(read).not.toHaveBeenCalled(); expect(saved).not.toHaveBeenCalled();
    status.credentials(server, 'example-token');
    expect(status.snapshot.state).toBe('checking');
    expect(accountView(status.snapshot).text).toBe('Checking…');
    await Promise.all([status.check(), status.check()]);
    expect(read).toHaveBeenCalledTimes(1); expect(status.snapshot).toMatchObject(signedIn);
    status.credentials(server, 'example-token');
    expect(read).toHaveBeenCalledTimes(1);
  });
  it('does not start a queued request after sign-out', async () => {
    const read = vi.fn(async () => signedIn);
    const status = new AccountStatus(read);
    status.credentials(server, 'example-token'); const pending = status.check();
    status.credentials(server, ''); await pending;
    expect(read).not.toHaveBeenCalled(); expect(status.snapshot.state).toBe('signed_out');
  });
  it('uses the bound name for checking/offline, but never overwrites a fresh identity', async () => {
    const gate = deferred<AccountResult>();
    const status = new AccountStatus(() => gate.promise, async () => name);
    status.credentials(server, 'example-token'); await Promise.resolve();
    expect(status.snapshot).toMatchObject({ state: 'checking', name });
    gate.resolve({ state: 'offline' }); await status.check();
    expect(status.snapshot).toMatchObject({ state: 'offline', name });
    const late = deferred<string>();
    const other = new AccountStatus(async () => signedIn, () => late.promise);
    other.credentials(server, 'example-token'); await other.check(); late.resolve('Old display name'); await Promise.resolve();
    expect(other.snapshot.name).toBe(name);
  });
  it('ignores old server/token responses and clears identity on sign-out', async () => {
    const old = deferred<AccountResult>();
    const read = vi.fn((_server: string, token: string) => token === 'old-token' ? old.promise : Promise.resolve(signedIn));
    const status = new AccountStatus(read);
    status.credentials(server, 'old-token'); await Promise.resolve();
    status.credentials(server, 'new-token'); await status.check();
    old.resolve({ state: 'expired' }); await Promise.resolve(); await Promise.resolve();
    expect(status.snapshot).toMatchObject(signedIn);
    status.accept(`${server}/other`, 'new-token', { state: 'expired' });
    status.accept(server, 'old-token', { state: 'expired' });
    expect(status.snapshot.state).toBe('signed_in');
    status.credentials(server, ''); await status.check();
    expect(status.snapshot).toMatchObject({ state: 'signed_out', name: '' });
    status.accept(server, 'new-token', signedIn); expect(status.snapshot.state).toBe('signed_out');
  });
  it('does not reuse a cached name for another credential or revive a stopped check', async () => {
    const saved = deferred<string>(), read = deferred<AccountResult>();
    const status = new AccountStatus(() => read.promise, () => saved.promise);
    status.credentials(server, 'example-token'); status.credentials(server, '');
    saved.resolve(name); read.resolve(signedIn); await Promise.resolve(); await Promise.resolve();
    expect(status.snapshot.name).toBe('');
    status.credentials(server, 'new-token'); const pending = status.check(); status.stop(); await pending;
    expect(status.snapshot.state).toBe('checking');
  });
  it('retries for the offline timer or online event only while offline', async () => {
    const read = vi.fn(async (): Promise<AccountResult> => signedIn);
    const status = new AccountStatus(read);
    status.retryOffline(); await Promise.resolve(); expect(read).not.toHaveBeenCalled();
    status.credentials(server, 'example-token'); await status.check();
    status.retryOffline(); await Promise.resolve(); expect(read).toHaveBeenCalledTimes(1);
    status.accept(server, 'example-token', { state: 'offline' }); status.retryOffline();
    await Promise.resolve(); expect(read).toHaveBeenCalledTimes(2);
    await status.check(); expect(status.snapshot).toMatchObject(signedIn);
    status.accept(server, 'example-token', { state: 'expired' }); status.retryOffline();
    await Promise.resolve(); expect(read).toHaveBeenCalledTimes(2);
    status.credentials(server, ''); status.retryOffline();
    await Promise.resolve(); expect(read).toHaveBeenCalledTimes(2);
  });
  it('keeps expired separate from offline and never modifies the credential', async () => {
    const read = vi.fn(async (): Promise<AccountResult> => ({ state: 'expired' }));
    const status = new AccountStatus(read);
    status.credentials(server, 'example-token'); await status.check();
    expect(status.snapshot.state).toBe('expired');
    status.accept(server, 'example-token', { state: 'offline' });
    expect(status.snapshot.state).toBe('expired');
    read.mockResolvedValue(signedIn); await status.check();
    expect(read).toHaveBeenLastCalledWith(server, 'example-token', true);
  });
});

describe('shared lightweight identity read', () => {
  it('shares startup with browserAccount, clones responses and keeps later checks light', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const path = new URL(String(input)).pathname;
      return Response.json(path.endsWith('/me') ? { id: 'example', display_name: name } : path.endsWith('/server') ? {} : [], { headers: { ETag: '"example"' } });
    });
    const values = new Map<string, string>(); const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
    await Promise.all([checkAccountIdentity(server, 'example-token', {}, false), browserAccount(server, 'example-token', storage)]);
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/me'))).toHaveLength(1);
    const before = fetch.mock.calls.length;
    expect(await checkAccountIdentity(server, 'example-token')).toEqual(signedIn);
    expect(fetch.mock.calls.length - before).toBe(1);
    expect(String(fetch.mock.calls.at(-1)![0])).toBe(`${server}/v1/accounts/me`);
    expect(new Headers(fetch.mock.calls.at(-1)![1]?.headers).get('If-None-Match')).toBe('"example"');
  });
  it('never publishes a response invalidated by sign-out, even with a reused token', async () => {
    const gate = deferred<Response>();
    vi.spyOn(globalThis, 'fetch').mockReturnValueOnce(gate.promise).mockResolvedValue(Response.json({ display_name: name }));
    const listener = vi.fn(), stop = onAccountIdentity(listener);
    try {
      const old = checkAccountIdentity(server, 'example-token');
      hideMountCache(); await checkAccountIdentity(server, 'example-token');
      gate.resolve(Response.json({ detail: 'Old refusal' }, { status: 401 })); await old;
      await Promise.resolve();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenLastCalledWith(server, 'example-token', signedIn);
    } finally { stop(); }
  });
  it('preserves the cached name across 304 revalidation', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ display_name: name }, { headers: { ETag: '"example"' } }))
      .mockImplementation(async () => new Response(null, { status: 304, headers: { ETag: '"example"' } }));
    expect(await checkAccountIdentity(server, 'example-token')).toEqual(signedIn);
    expect(await checkAccountIdentity(server, 'example-token')).toEqual(signedIn);
    expect(await checkAccountIdentity(server, 'example-token')).toEqual(signedIn);
    expect(new Headers(fetch.mock.calls.at(-1)![1]?.headers).get('If-None-Match')).toBe('"example"');
  });
  it('notifies existing failures without converting a 401 into offline or deleting tokens', async () => {
    const listener = vi.fn(), stop = onAccountIdentity(listener);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ detail: 'Expired' }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ detail: 'Unavailable' }, { status: 503 }))
      .mockRejectedValue(new TypeError('Network unavailable'));
    try {
      expect(await checkAccountIdentity(server, 'example-token')).toMatchObject({ state: 'expired', detail: 'Database 401: {"detail":"Expired"}' });
      expect(await checkAccountIdentity(server, 'example-token')).toMatchObject({ state: 'offline', detail: expect.stringContaining('503') });
      await expect(checkAccountIdentity(server, 'example-token')).rejects.toThrow('Network unavailable');
      expect(listener).toHaveBeenLastCalledWith(server, 'example-token', expect.objectContaining({ state: 'offline' }));
    } finally { stop(); }
    expect(await accountIdentityResult(Response.json({ username: 'address@example.org' }))).toEqual({ state: 'signed_in', name: '' });
  });
  it('reuses existing mount-request failures without an identity retry', async () => {
    const listener = vi.fn(), stop = onAccountIdentity(listener);
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ detail: 'Expired' }, { status: 401 }))
      .mockRejectedValueOnce(new TypeError('Network unavailable'));
    try {
      const response = await readResponse(`${server}/v1/mounts?limit=50`, { headers: { Authorization: 'Bearer example-token' } });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ detail: 'Expired' });
      await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(server, 'example-token', expect.objectContaining({ state: 'expired', detail: expect.stringContaining('401') })));
      await expect(readResponse(`${server}/v1/mounts?limit=50`, { headers: { Authorization: 'Bearer example-token' } })).rejects.toThrow('Network unavailable');
      expect(listener).toHaveBeenLastCalledWith(server, 'example-token', expect.objectContaining({ state: 'offline', detail: expect.stringContaining(server) }));
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally { stop(); }
  });
  it('invalidates shared reads after credential changes and sign-out', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ display_name: name }));
    observeServerToken(server, 'example-token'); await checkAccountIdentity(server, 'example-token', {}, false);
    observeServerToken(server, 'new-token'); await checkAccountIdentity(server, 'new-token', {}, false);
    hideMountCache(); await checkAccountIdentity(server, 'new-token', {}, false);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it('adds zero startup requests for a 5000-row mocked list and no row lookups', async () => {
    const rows = Array.from({ length: 5000 }, (_, i) => ({ id: `example-mount-${i}`, label: `Example mount ${i}` }));
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = new URL(String(input));
      const body = url.pathname.endsWith('/me') ? { id: 'example', display_name: name }
        : url.pathname.endsWith('/server') ? {} : url.pathname.endsWith('/mounts') ? rows.slice(0, Number(url.searchParams.get('limit'))) : [];
      return Response.json(body, { headers: { 'X-Next-Cursor': '50', 'X-Total-Count': '5000' } });
    });
    const storage = { getItem: () => null, setItem: () => {} };
    const run = async (header: boolean) => {
      hideMountCache(); fetch.mockClear(); const start = performance.now();
      await Promise.all([browserAccount(server, 'example-token', storage), ...(header ? [checkAccountIdentity(server, 'example-token', {}, false)] : [])]);
      const page = await mountPage(server, 'example-token', mountPath({}));
      expect(page.rows).toHaveLength(50); expect(page.total).toBe(5000); expect(page.next).toBe('50');
      return { requests: fetch.mock.calls.length, ms: performance.now() - start };
    };
    const before = await run(false), after = await run(true);
    expect(before.requests).toBe(4); expect(after.requests).toBe(4);
    console.info(JSON.stringify({ accountHeader: { before, after, totalRows: rows.length, firstPage: 50 } }));
  });
});
