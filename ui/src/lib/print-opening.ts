import {isCancellation} from './cancellation';
/** One attempt per input state; all preflight awaits belong to the same job. */
export class PrintOpening {
  busy = false;
  stage = '';
  error = '';
  stopped = false;
  attempted = '';
  private token = 0;
  private task: Promise<void> | null = null;
  private abort: (() => void) | null = null;
  private changed: () => void;
  constructor(changed: () => void = () => {}) { this.changed = changed; }
  cancel() { this.stopped = true; this.token++; this.abort?.(); this.changed(); }
  reset() { this.stage=''; this.error=''; this.stopped=false; this.attempted=''; this.changed(); }
  async run(key: string, work: (job: { check(): void; stage(value: string): void; wait<T>(task: Promise<T>): Promise<T> }) => Promise<void>) {
    if (this.task) return this.task;
    this.busy = true; this.error = ''; this.stopped = false; this.attempted = key;
    this.stage = 'Preparing print sheets';
    const token = ++this.token;
    let reject!: (reason: Error) => void;
    const aborted = new Promise<never>((_, fail) => { reject = fail; });
    // The race below observes rejection, including a cancel before the first await.
    void aborted.catch(() => {});
    this.abort = () => reject(new Error('cancelled'));
    const check = () => { if (this.token !== token) throw new Error('cancelled'); };
    const job = { check, stage: (value: string) => { check(); this.stage = value; this.changed(); },
      wait: async <T>(task: Promise<T>) => { const value = await Promise.race([task, aborted]); check(); return value; } };
    this.changed();
    this.task = Promise.resolve().then(() => { check(); return work(job); }).catch(error => {
      if (this.token === token && !isCancellation(error)) this.error = String(error?.message ?? error);
    }).finally(() => { this.busy = false; this.task = null; this.abort = null; this.changed(); });
    return this.task;
  }
}
