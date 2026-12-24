/** Display-only identity state. Credentials and mirror ownership stay with the existing sign-in code. */
export type AccountState = 'signed_out' | 'checking' | 'signed_in' | 'offline' | 'expired';
export interface AccountResult { state: 'signed_in' | 'offline' | 'expired'; name?: string; detail?: string }
export interface AccountSnapshot { state: AccountState; name: string; server: string; detail: string }
export function accountView({ state, name, server }: AccountSnapshot, truncated = false) {
  const text = state === 'signed_out' || state === 'expired' ? 'Sign in'
    : name || (state === 'checking' ? 'Checking…' : 'Signed in');
  const description = state === 'signed_out' ? `Sign in to ${server || 'UPbDB'}`
    : state === 'checking' ? `Checking the connection to ${server}`
    : state === 'signed_in' ? `Signed in to ${server}`
    : state === 'offline' ? 'Offline or server unavailable. You are still signed in.'
    : 'Your sign-in expired. Please sign in again.';
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase();
  return { text, description, title: truncated && name && text === name ? `${name}\n${description}` : description,
    initials, person: !name || state === 'signed_out' || state === 'expired' };
}

export class AccountStatus {
  snapshot: AccountSnapshot = { state: 'signed_out', name: '', server: '', detail: '' };
  private token = '';
  private generation = 0;
  private pending?: { generation: number; job: Promise<void> };
  private listeners = new Set<(value: AccountSnapshot) => void>();
  constructor(private read: (server: string, token: string, refresh: boolean) => Promise<AccountResult>,
    private savedName: (server: string, token: string) => Promise<string> = async () => '') {}
  subscribe(listener: (value: AccountSnapshot) => void) {
    this.listeners.add(listener); listener(this.snapshot);
    return () => { this.listeners.delete(listener); };
  }
  private update(value: Partial<AccountSnapshot>) {
    this.snapshot = { ...this.snapshot, ...value };
    for (const listener of this.listeners) listener(this.snapshot);
  }
  credentials(server: string | null, token: string) {
    server ||= ''; token = token.trim();
    if (server === this.snapshot.server && token === this.token) return;
    this.generation++; this.token = token;
    this.update({ server, name: '', detail: '', state: server && token ? 'checking' : 'signed_out' });
    if (!server || !token) return;
    const generation = this.generation;
    void this.savedName(server, token).then(name => {
      if (generation === this.generation && ['checking', 'offline'].includes(this.snapshot.state) && !this.snapshot.name) this.update({ name });
    }).catch(() => {});
    void this.check(false);
  }
  /** Also accepts later results from the mount browser, without another request. */
  accept(server: string, token: string, result: AccountResult) {
    if (server !== this.snapshot.server || token !== this.token || !server || !token) return;
    if (this.snapshot.state === 'expired' && result.state === 'offline') return;
    this.update({ state: result.state, detail: result.detail ?? '',
      name: result.state === 'expired' ? '' : result.name || this.snapshot.name });
  }
  rememberName(name: string) { if (this.token) this.update({ name }); }
  check(refresh = true): Promise<void> {
    const { server } = this.snapshot, token = this.token, generation = this.generation;
    if (!server || !token) return Promise.resolve();
    if (this.pending?.generation === generation) return this.pending.job;
    // Revalidation keeps the current display, especially an offline ring, until it completes.
    const job = Promise.resolve().then(() => generation === this.generation ? this.read(server, token, refresh) : undefined).then(result => {
      if (result && generation === this.generation) this.accept(server, token, result);
    }).catch(error => {
      if (generation === this.generation) this.accept(server, token, { state: 'offline', detail: `Cannot reach ${server}: ${error instanceof Error ? error.message : String(error)}` });
    }).finally(() => { if (this.pending?.generation === generation) this.pending = undefined; });
    this.pending = { generation, job };
    return job;
  }
  retryOffline() { if (this.snapshot.state === 'offline') void this.check(); }
  stop() { this.generation++; }
}
