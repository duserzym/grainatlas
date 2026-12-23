import { imageTasks } from './task-slices.ts';
/** Disposable published image bytes, separate from project/draft storage. */
export const IMAGE_CACHE_CAP = 1_000_000_000;
export interface CacheEntry { hash: string; size: number; lastUsed: number; assemblyKey?: string }
export interface CacheStore {
  get(hash: string): Promise<ArrayBuffer | undefined>;
  metadata(hash: string): Promise<CacheEntry | undefined>;
  touch(entry: CacheEntry): Promise<void>;
  put(entry: CacheEntry, bytes: ArrayBuffer): Promise<void>;
  remove(hash: string): Promise<void>;
  oldest(): Promise<CacheEntry[]>;
  size(): Promise<number>;
  setSize(size: number): Promise<void>;
  clear(): Promise<void>;
}
export interface CacheDatabase {
  transaction<T>(write: boolean, work: (store: CacheStore) => Promise<T>): Promise<T>;
}

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}

function openDatabase(): Promise<CacheDatabase> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open('grainatlas-image-cache', 1);
    opening.onupgradeneeded = () => {
      const db = opening.result;
      db.createObjectStore('bytes');
      db.createObjectStore('metadata', { keyPath: 'hash' }).createIndex('lastUsed', 'lastUsed');
      db.createObjectStore('totals');
    };
    opening.onerror = () => reject(opening.error);
    opening.onblocked = () => reject(new Error('Image cache is unavailable.'));
    opening.onsuccess = () => {
      const db = opening.result;
      db.onversionchange = () => db.close();
      resolve({
        async transaction<T>(write: boolean, work: (store: CacheStore) => Promise<T>): Promise<T> {
          const tx = db.transaction(['bytes', 'metadata', 'totals'], write ? 'readwrite' : 'readonly');
          const complete = new Promise<void>((yes, no) => {
            tx.oncomplete = () => yes();
            tx.onabort = tx.onerror = () => no(tx.error ?? new Error('Image cache transaction failed.'));
          });
          const bytes = tx.objectStore('bytes'), meta = tx.objectStore('metadata'), totals = tx.objectStore('totals');
          const store: CacheStore = {
            get: hash => request(bytes.get(hash)),
            metadata: hash => request(meta.get(hash)),
            touch: async entry => { await request(meta.put(entry)); },
            put: async (entry, value) => { await request(bytes.put(value, entry.hash)); await request(meta.put(entry)); },
            remove: async hash => { await request(bytes.delete(hash)); await request(meta.delete(hash)); },
            // Scan small metadata only, never all the cached image buffers.
            oldest: () => request(meta.index('lastUsed').getAll()),
            size: async () => (await request(totals.get('size'))) ?? 0,
            setSize: async size => { await request(totals.put(size, 'size')); },
            clear: async () => { await request(bytes.clear()); await request(meta.clear()); await request(totals.clear()); },
          };
          try {
            const value = await work(store);
            await complete;
            return value;
          } catch (error) {
            try { tx.abort(); } catch { /* already completed/aborted */ }
            await complete.catch(() => {});
            throw error;
          }
        },
      });
    };
  });
}

export class ImageCache {
  private database: Promise<CacheDatabase> | null = null;
  private open: () => Promise<CacheDatabase>;
  private cap: number;
  private now: () => number;
  constructor(open: () => Promise<CacheDatabase> = openDatabase, cap = IMAGE_CACHE_CAP, now = Date.now) {
    this.open = open;
    this.cap = cap;
    this.now = now;
  }
  private db() { return this.database ??= this.open(); }

  private touches = new Map<string, number>();
  private writes: { hash: string | null; assemblyKey?: string; bytes: ArrayBuffer; done: () => void; epoch: number }[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private flushing: Promise<void> | null = null;
  private epoch = 0;

  private schedule(delay = 100) {
    if (this.timer !== undefined) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.flush(); }, delay);
  }

  async get(hash: string): Promise<ArrayBuffer | undefined> {
    const epoch = this.epoch;
    try {
      const bytes = await (await this.db()).transaction(false, async store => {
        const [bytes, entry] = await Promise.all([store.get(hash), store.metadata(hash)]);
        return entry ? bytes : undefined;
      });
      if (bytes && epoch === this.epoch) {
        this.touches.set(hash, this.now());
        this.schedule();
      }
      return epoch === this.epoch ? bytes : undefined;
    } catch { return undefined; }
  }

  /** The recipe's mosaic_sha256 need not describe published toned pixels.
   * Disposable assembly provenance is the complete ordered compressed manifest. */
  async getAssembly(assemblyKey: string): Promise<ArrayBuffer | undefined> {
    const epoch = this.epoch;
    try {
      const hit = await (await this.db()).transaction(false, async store => {
        const entry = (await store.oldest()).find(entry => entry.assemblyKey === assemblyKey);
        return entry ? { bytes: await store.get(entry.hash), hash: entry.hash } : undefined;
      });
      if (hit?.bytes && epoch === this.epoch) { this.touches.set(hit.hash, this.now()); this.schedule(); return hit.bytes; }
    } catch { /* disposable cache */ }
    return undefined;
  }
  putAssembly(assemblyKey: string, bytes: ArrayBuffer): Promise<void> {
    return this.queuePut(null, bytes, assemblyKey);
  }

  /** Verified writes still complete before put/load resolves. Only disposable LRU
   * timestamps are deferred; a cache hit never acquires a disk write lock. */
  put(hash: string, bytes: ArrayBuffer): Promise<void> { return this.queuePut(hash, bytes); }
  private queuePut(hash: string | null, bytes: ArrayBuffer, assemblyKey?: string): Promise<void> {
    if (bytes.byteLength > this.cap) return Promise.resolve();
    return new Promise(done => {
      this.writes.push({ hash, bytes, done, epoch: this.epoch, ...(assemblyKey ? { assemblyKey } : {}) });
      // Group concurrently arriving tiles, without delaying a lone tile's durability.
      if (this.timer !== undefined) clearTimeout(this.timer);
      this.timer = undefined;
      this.schedule(0);
    });
  }

  /** Drain deferred bookkeeping and verified writes, including work queued during a drain. */
  async flush(): Promise<void> {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.flushing) {
      await this.flushing;
      if (this.writes.length || this.touches.size) await this.flush();
      return;
    }
    const writes = this.writes.splice(0), touches = this.touches;
    this.touches = new Map();
    if (!writes.length && !touches.size) return;
    const epoch = this.epoch;
    this.flushing = (async () => {
      try {
        const verified = await Promise.all(writes.map(job => imageTasks.run(async () => {
          const digest = await crypto.subtle.digest('SHA-256', job.bytes);
          const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
          return (job.hash === null || actual === job.hash.toLowerCase()) && job.epoch === this.epoch ? { ...job, hash: actual } : null;
        })));
        if (epoch !== this.epoch || (!touches.size && !verified.some(Boolean))) return;
        await (await this.db()).transaction(true, async store => {
          if (epoch !== this.epoch) return;
          for (const [hash, lastUsed] of touches) {
            const entry = await store.metadata(hash);
            if (entry) await store.touch({ ...entry, lastUsed: Math.max(lastUsed, entry.lastUsed) });
          }
          let size = await store.size();
          for (const job of verified) {
            if (!job) continue;
            const previous = await store.metadata(job.hash);
            size += job.bytes.byteLength - (previous?.size ?? 0);
            await store.put({ ...previous, hash: job.hash, size: job.bytes.byteLength, lastUsed: this.now(), ...(job.assemblyKey ? { assemblyKey: job.assemblyKey } : {}) }, job.bytes);
            if (size > this.cap) for (const entry of await store.oldest()) {
              await store.remove(entry.hash);
              size -= entry.size;
              if (size <= this.cap * 0.8) break;
            }
          }
          await store.setSize(size);
        });
      } catch { /* quota, private mode, crypto unavailable: network result remains usable */ }
      finally { for (const job of writes) job.done(); }
    })();
    try { await this.flushing; }
    finally { this.flushing = null; }
    if (this.writes.length || this.touches.size) this.schedule(0);
  }

  async load(hash: string | undefined, network: () => Promise<ArrayBuffer>): Promise<ArrayBuffer> {
    const epoch = this.epoch;
    if (hash) { const hit = await this.get(hash); if (hit) return hit; }
    const bytes = await network();
    if (hash && epoch === this.epoch) await this.put(hash, bytes);
    return bytes;
  }
  async size(): Promise<number | null> {
    try { return await (await this.db()).transaction(false, store => store.size()); } catch { return null; }
  }
  async clear(): Promise<boolean> {
    this.epoch++;
    this.touches.clear();
    for (const job of this.writes.splice(0)) job.done();
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    await this.flushing;
    try { await (await this.db()).transaction(true, store => store.clear()); return true; } catch { return false; }
  }
}
export const imageCache = new ImageCache();
