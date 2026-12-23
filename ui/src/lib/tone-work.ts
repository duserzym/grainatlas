/** Secondary tone work waits for release/idle; durable work can always be drained
 * synchronously before a view, save or lifecycle boundary. Callbacks read latest state. */
export class ToneWork {
  private jobs = new Map<object, { run: () => void; durable: boolean }>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private draining = false;
  private ending = false;
  private finishGesture: (() => void) | null = null;
  private listeners = new Set<() => void>();
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  held = false;
  active = false;
  private delay: number;
  constructor(delay = 120) { this.delay = delay; }
  begin(finish?: () => void) {
    this.end();
    this.held = this.active = true;
    for (const listener of this.listeners) listener();
    this.finishGesture = finish ?? null;
    this.cancelTimer();
  }
  touch() { this.active = true; this.schedule(); }
  defer(key: object, run: () => void, durable = false) {
    this.jobs.set(key, { run, durable }); this.schedule();
  }
  cancel(key: object) { this.jobs.delete(key); }
  private cancelTimer() { if (this.timer !== null) clearTimeout(this.timer); this.timer = null; }
  private schedule(delay = this.delay) {
    this.cancelTimer();
    if (this.held || !this.jobs.size) return;
    this.timer = setTimeout(() => { this.timer = null; this.active = false; this.flush(); }, delay);
  }
  flush(durableOnly = false) {
    if (this.draining) return;
    this.cancelTimer(); this.draining = true;
    try {
      for (;;) {
        const entry = [...this.jobs].find(([,job]) => !durableOnly || job.durable);
        if (!entry) break;
        this.jobs.delete(entry[0]); entry[1].run();
      }
    } finally { this.draining = false; this.schedule(); }
  }
  /** Input release publishes the final state now; durable callbacks run next task. */
  release() { this.end(false); }
  end(drain = true) {
    if (this.ending) return;
    this.ending = true;
    const finish = this.finishGesture; this.finishGesture = null;
    const wasHeld = this.held;
    this.held = false;
    if (wasHeld) for (const listener of this.listeners) listener();
    try { finish?.(); }
    finally {
      this.active = false;
      try { if (drain) this.flush(true); else this.schedule(0); }
      finally { this.ending = false; }
    }
  }
}
export const toneWork = new ToneWork();

/** Capture starts before the control's checkpoint. End/change run after its own
 * handlers, so the final tone and carry-over intent precede persistence. */
export function installToneEvents(doc: Document, win: Window, flush: () => void) {
  const toneTarget = (event: Event) => (event.target as Element | null)?.closest?.('.tone-controls');
  const down = (event: Event) => {
    const target = event.target as Element | null;
    if (toneTarget(event) && target?.matches('input[type="range"], .levels-rail [role="slider"], .levels-rail [role="slider"] *')) {
      toneWork.begin(() => target.dispatchEvent(new Event('pointerup', { bubbles: true })));
    } else if (toneWork.active) { toneWork.end(); flush(); }
  };
  const input = (event: Event) => { if (toneTarget(event)) toneWork.touch(); };
  const end = () => { toneWork.end(); flush(); };
  // A canvas release may just have queued a large project/draft write. Only
  // tone input owns this boundary; unrelated tools keep their after-paint write.
  const release = () => { if (toneWork.active) toneWork.release(); };
  const change = (event: Event) => { if (toneTarget(event)) toneWork.release(); };
  const hidden = () => { if (doc.visibilityState === 'hidden') end(); };
  doc.addEventListener('pointerdown', down, true);
  doc.addEventListener('input', input, true);
  doc.addEventListener('change', change);
  win.addEventListener('pointerup', release);
  win.addEventListener('pointercancel', release);
  win.addEventListener('beforeunload', end, true);
  win.addEventListener('pagehide', end);
  doc.addEventListener('visibilitychange', hidden);
  return () => {
    end();
    doc.removeEventListener('pointerdown', down, true); doc.removeEventListener('input', input, true); doc.removeEventListener('change', change);
    win.removeEventListener('pointerup', release); win.removeEventListener('pointercancel', release);
    win.removeEventListener('beforeunload', end, true); win.removeEventListener('pagehide', end); doc.removeEventListener('visibilitychange', hidden);
  };
}
