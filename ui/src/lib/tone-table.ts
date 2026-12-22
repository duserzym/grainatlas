import type { Core } from './core/core';
import type { ToneParams } from './core/types';

/** One request in flight per core, with one replaceable latest value per
 * consumer in JS. No superseded request is ever sent to the core's queue. */
export class ToneTables {
  private pending = new Map<object, { tone: ToneParams; publish: (lut: Uint8Array) => void; error: (e: unknown) => void }>();
  private versions = new Map<object, object>();
  private running = false;
  private frame: number | null = null;
  private core: Pick<Core, 'toneLut'>;
  private request: typeof requestAnimationFrame;
  private cancelFrame: typeof cancelAnimationFrame;
  constructor(core: Pick<Core, 'toneLut'>, // Browsers refuse these when called as methods of another object.
    request: typeof requestAnimationFrame = frame => requestAnimationFrame(frame),
    cancelFrame: typeof cancelAnimationFrame = id => cancelAnimationFrame(id)) {
    this.core = core; this.request = request; this.cancelFrame = cancelFrame;
  }
  set(owner: object, tone: ToneParams, publish: (lut: Uint8Array) => void, error = (_e: unknown) => {}) {
    this.versions.set(owner, {});
    this.pending.set(owner, { tone, publish, error }); this.schedule();
  }
  cancel(owner: object) {
    this.pending.delete(owner); this.versions.delete(owner);
    if (!this.pending.size && this.frame !== null) { this.cancelFrame(this.frame); this.frame = null; }
  }
  private schedule() {
    if (this.running || this.frame !== null || !this.pending.size) return;
    this.frame = this.request(() => { this.frame = null; void this.run(); });
  }
  private async run() {
    const [owner, job] = this.pending.entries().next().value!;
    const version = this.versions.get(owner);
    this.pending.delete(owner); this.running = true;
    try {
      const lut = await this.core.toneLut(job.tone);
      if (this.versions.get(owner) === version) job.publish(lut);
    } catch (e) { if (this.versions.get(owner) === version) job.error(e); }
    finally { this.running = false; this.schedule(); }
  }
}
const cores = new WeakMap<object, ToneTables>();
export function toneTables(core: Pick<Core, 'toneLut'>) {
  let tables = cores.get(core);
  if (!tables) { tables = new ToneTables(core); cores.set(core,tables); }
  return tables;
}

/** Read only operators that change mosaic pixels. Spreading a tone record here
 * would subscribe processing-key scans to every exposure/contrast event. */
export function processingTone(tone: ToneParams | undefined): ToneParams | undefined {
  if (!tone) return undefined;
  return { black:0,white:1,gamma:1,low_pct:tone.low_pct,high_pct:tone.high_pct,
    clahe:tone.clahe,clahe_tile:tone.clahe_tile,clahe_clip:tone.clahe_clip,grain_norm:tone.grain_norm };
}
