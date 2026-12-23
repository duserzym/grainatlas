import type { Grain } from './core/types';
import type { SyncGrain } from './sync';
/** Per-session normalization. An area edit preserves every untouched row and
 * the other five area arrays; sample changes invalidate only that area's rows. */
export function normalizedGrains() {
  const areas = new Map<string, { sample: string | null; source: Grain[]; rows: SyncGrain[]; cache: WeakMap<Grain, SyncGrain> }>();
  return (map: Record<string, Grain[]>, samples: Map<string, string | null>) => {
    for (const id of areas.keys()) if (!(id in map)) areas.delete(id);
    return Object.entries(map).flatMap(([area_id, source]) => {
      const sample = samples.get(area_id) ?? null;
      let cached = areas.get(area_id);
      if (cached?.sample === sample && cached.source === source) return cached.rows;
      const cache = cached?.sample === sample ? cached.cache : new WeakMap<Grain, SyncGrain>();
      const rows = source.map(g => {
        let row = cache.get(g);
        if (!row) { row = { ...g, area_id, sample: g.sample !== undefined ? g.sample : sample }; cache.set(g, row); }
        return row;
      });
      cached = { sample, source, rows, cache }; areas.set(area_id, cached);
      return rows;
    });
  };
}
