import type { Grain, Label, Spot } from './core/types';

/** Immutable source rows for a transient move. No store writes until commit. */
export class SelectionMove {
  readonly orig: Map<string, { x: number; y: number; x2: number | null; y2: number | null }>;
  readonly spots: Spot[];
  readonly labels: Label[];
  dirty = false;
  readonly ids: string[];
  readonly startX: number;
  readonly startY: number;
  readonly sourceSpots: Spot[];
  readonly sourceLabels: Label[];
  readonly revision: number;
  constructor(ids: string[], startX: number, startY: number,
    sourceSpots: Spot[], sourceLabels: Label[], revision: number) {
    this.ids = ids; this.startX = startX; this.startY = startY;
    this.sourceSpots = sourceSpots; this.sourceLabels = sourceLabels; this.revision = revision;
    const selected = new Set(ids);
    this.spots = sourceSpots.filter(s => selected.has(s.id));
    this.labels = sourceLabels.filter(l => selected.has(l.id));
    this.orig = new Map([
      ...this.spots.map(s => [s.id, { x: s.x_um, y: s.y_um, x2: s.x2_um, y2: s.y2_um }] as const),
      ...this.labels.map(l => [l.id, { x: l.x_um, y: l.y_um, x2: null, y2: null }] as const),
    ]);
  }
  /** Called once on drop. Preserve all registration/source fields and untouched identities. */
  commit(dx: number, dy: number, grainAt: (area: string, x: number, y: number) => Grain | null) {
    return {
      spots: this.spots.length ? this.sourceSpots.map(s => {
        const o = this.orig.get(s.id);
        if (!o) return s;
        const x = o.x + dx, y = o.y + dy, g = grainAt(s.area_id, x, y);
        return { ...s, x_um: x, y_um: y, x2_um: o.x2 == null ? null : o.x2 + dx,
          y2_um: o.y2 == null ? null : o.y2 + dy, grain_id: g?.id ?? null, grain_number: g?.number ?? null };
      }) : this.sourceSpots,
      labels: this.labels.length ? this.sourceLabels.map(l => {
        const o = this.orig.get(l.id);
        return o ? { ...l, x_um: o.x + dx, y_um: o.y + dy } : l;
      }) : this.sourceLabels,
    };
  }
}
