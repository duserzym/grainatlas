import type { Grain } from './core/types';
import { withKnownLineage, withStoredLineage, type SyncGrain } from './sync';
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

/** The draft diff must not rebuild lineage projections for unchanged rows. */
export function immutableLineage() {
  let key: string | undefined, database: import('./sync').ReadElements['grains'] | undefined;
  let cache = new WeakMap<SyncGrain, SyncGrain>();
  return (rows: SyncGrain[], knownKey: string, stored: import('./sync').ReadElements['grains']) => {
    if (key !== knownKey || database !== stored) { key = knownKey; database = stored; cache = new WeakMap(); }
    const known = new Set(knownKey.split('|'));
    const previous = new Map(stored.filter(g => g.id !== null).map(g => [g.id, g]));
    return rows.map(g => {
      let out = cache.get(g);
      if (!out) {
        const empty = { grains: [g], spots: [], labels: [] };
        const before = previous.get(g.id);
        out = withStoredLineage(withKnownLineage(empty, known), { grains: before ? [before] : [], spots: [], labels: [] }).grains[0];
        cache.set(g, out);
      }
      return out;
    });
  };
}
