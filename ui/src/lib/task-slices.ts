/** Admit small groups of independent async jobs in separate tasks. A completed
 * promise cannot turn a warm-cache burst into one unbounded microtask chain. */
export class TaskSlices {
  private jobs: (() => void)[] = [];
  private scheduled = false;
  private schedule: (run: () => void) => void;
  private now: () => number;
  private budget: number;
  private limit: number;
  constructor(schedule: (run: () => void) => void = run => { setTimeout(run, 0); },
    now = () => performance.now(), budget = 4, limit = 4) {
    this.schedule = schedule; this.now = now; this.budget = budget; this.limit = limit;
  }
  run<T>(work: () => T | Promise<T>, signal?: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.jobs.push(() => {
        try { signal?.throwIfAborted(); resolve(work()); } catch (error) { reject(error); }
      });
      this.start();
    });
  }
  private start() {
    if (this.scheduled || !this.jobs.length) return;
    this.scheduled = true;
    this.schedule(() => {
      this.scheduled = false;
      const start = this.now();
      for (let i = 0; i < this.limit && this.jobs.length; i++) {
        this.jobs.shift()!();
        if (this.now() - start >= this.budget) break;
      }
      this.start();
    });
  }
}
export const imageTasks = new TaskSlices();
