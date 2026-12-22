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
