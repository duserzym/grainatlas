import type { Grain } from '../core/types';
/** Preserve the previous per-area find() semantics, including the first match. */
export function indexOwnerGrains(areas: Record<string, Grain[]>) {
  return new Map(Object.entries(areas).map(([area, grains]) => {
    const rows = new Map<string, Grain>();
    for (const grain of grains) if (!rows.has(grain.id)) rows.set(grain.id, grain);
    return [area, rows] as const;
  }));
}
