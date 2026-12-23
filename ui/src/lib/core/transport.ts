/** Copy JSON records out of reactive proxies; leave binary/file handles transferable.
 * Shared references and cycles keep their structured-clone meaning. */
export function transportSnapshot<T>(value: T, seen = new Map<object, unknown>()): T {
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value) as T;
  const proto = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return value;
  const out: unknown[] | Record<string, unknown> = Array.isArray(value) ? new Array(value.length) : Object.create(proto);
  seen.set(value, out);
  for (const key of Object.keys(value)) Object.defineProperty(out, key, {
    value: transportSnapshot((value as Record<string, unknown>)[key], seen),
    enumerable: true, writable: true, configurable: true,
  });
  return out as T;
}

export interface GrainOutlines { points: Float64Array; ends: Uint32Array; rows: number[] }
function isPolygon(value: unknown): value is number[][] {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i++) {
    const point = value[i];
    if (!Array.isArray(point) || point.length !== 2 || typeof point[0] !== 'number' || typeof point[1] !== 'number') return false;
  }
  return true;
}
interface PackedArea { copied: unknown[]; outlines?: GrainOutlines }
function compactGrains(source: Record<string, unknown[]>, cache: WeakMap<unknown[], PackedArea>) {
  const outlines: Record<string, GrainOutlines> = Object.create(null);
  const transfers: ArrayBuffer[] = [];
  const grains = Object.fromEntries(Object.entries(source).map(([area, rows]) => {
    if (!Array.isArray(rows)) return [area, rows];
    const cached=cache.get(rows);
    if(cached) {
      if(cached.outlines) {
        const packed={...cached.outlines,points:cached.outlines.points.slice(),ends:cached.outlines.ends.slice()};
        outlines[area]=packed;transfers.push(packed.points.buffer,packed.ends.buffer);
      }
      return [area,cached.copied];
    }
    const polygons: { row: number; points: number[][] }[] = [];
    const copied = rows.map((row, index) => {
      if (!row || typeof row !== 'object') return row;
      const polygon = (row as { polygon_um?: unknown }).polygon_um;
      if (!isPolygon(polygon)) return row;
      polygons.push({ row: index, points: polygon });
      // Keep the polygon property's position, including row extension fields.
      return Object.fromEntries(Object.keys(row).map(key => [key, key === 'polygon_um' ? null : (row as Record<string, unknown>)[key]]));
    });
    if (polygons.length) {
      const points = new Float64Array(polygons.reduce((sum, p) => sum + p.points.length * 2, 0));
      const ends = new Uint32Array(polygons.length + 1);
      let offset = 0;
      polygons.forEach((polygon, i) => {
        for (const point of polygon.points) { points[offset++] = point[0]; points[offset++] = point[1]; }
        ends[i + 1] = offset;
      });
      outlines[area] = { points, ends, rows: polygons.map(p => p.row) };
      // The cached originals remain attached; only transfer this send's copy.
      cache.set(rows,{copied,outlines:outlines[area]});
      const outgoing={...outlines[area],points:points.slice(),ends:ends.slice()};
      outlines[area]=outgoing;
      transfers.push(outgoing.points.buffer, outgoing.ends.buffer);
    }
    if(!polygons.length)cache.set(rows,{copied});
    return [area, copied];
  }));
  return { grains, outlines, transfers };
}

/** One previous immutable grain map per operation. Only changed area arrays cross
 * structured clone; the worker restores the complete map in original key order.
 * Prepare/commit prevents a failed postMessage from advancing the sender. */
export class GrainTransport {
  private packed = new WeakMap<unknown[], PackedArea>();
  private sent = new Map<string, Record<string, unknown[]>>();
  prepare(op: string, args: unknown) {
    const input = args as { grains?: unknown } | null;
    const grains = input?.grains;
    if (!grains || typeof grains !== 'object' || Array.isArray(grains)) {
      return { args: transportSnapshot(args), grainKeys: undefined, grainOutlines: undefined, transfers: [] as ArrayBuffer[], commit() {} };
    }
    const source = grains as Record<string, unknown[]>;
    const keys = Object.keys(source), previous = this.sent.get(op);
    const changed = Object.fromEntries(keys.filter(key => !previous || !Object.hasOwn(previous, key) || source[key] !== previous[key]).map(key => [key, source[key]]));
    const packed = compactGrains(changed,this.packed);
    const snapshot = transportSnapshot({ ...input, grains: packed.grains });
    // Keep only area array references, never another copy of their geometry.
    const next = Object.fromEntries(keys.map(key => [key, source[key]]));
    return { args: snapshot, grainKeys: keys, grainOutlines: packed.outlines, transfers: packed.transfers, commit: () => { this.sent.set(op, next); } };
  }
  clear() { this.sent.clear(); }
}

export class WorkerGrains {
  private maps = new Map<string, Record<string, unknown[]>>();
  receive<T>(op: string, args: T, keys?: string[], outlines?: Record<string, GrainOutlines>): T {
    if (!keys) return args;
    const patch = (args as { grains: Record<string, unknown[]> }).grains;
    for (const [area, packed] of Object.entries(outlines ?? {})) {
      packed.rows.forEach((row, i) => {
        const polygon: number[][] = [];
        for (let at = packed.ends[i]; at < packed.ends[i + 1]; at += 2) polygon.push([packed.points[at], packed.points[at + 1]]);
        (patch[area][row] as { polygon_um: number[][] }).polygon_um = polygon;
      });
    }
    const previous = this.maps.get(op);
    const grains = Object.fromEntries(keys.map(key => {
      if (Object.hasOwn(patch, key)) return [key, patch[key]];
      if (previous && Object.hasOwn(previous, key)) return [key, previous[key]];
      throw new Error(`Missing grain transport area ${key}`);
    }));
    this.maps.set(op, grains);
    return { ...args, grains };
  }
}

/** Exact JSON for immutable area arrays. Map order and JSON omission semantics
 * remain those of JSON.stringify; this cache never belongs to mutable callers. */
export class ImmutableGrainJson {
  private arrays=new WeakMap<object,string>();
  readonly work={areas:0};
  area(rows:unknown):string|undefined {
    if(!rows || typeof rows!=='object')return JSON.stringify(rows);
    let value=this.arrays.get(rows);
    if(value===undefined){value=JSON.stringify(rows);this.arrays.set(rows,value);this.work.areas++;}
    return value;
  }
  map(grains:Record<string,unknown>):string {
    return '{'+Object.keys(grains).flatMap(id=>{const value=this.area(grains[id]);return value===undefined?[]:[JSON.stringify(id)+':'+value];}).join(',')+'}';
  }
}
