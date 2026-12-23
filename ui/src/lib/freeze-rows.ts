/** Fail at the mutation, before an immutable row cache could save stale text. */
const env = import.meta.env;
const nodeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const enabled = !!env?.DEV || env?.MODE === 'test' || env?.VITE_FREEZE_ROWS === '1'
  || nodeEnv?.NODE_TEST_CONTEXT !== undefined || nodeEnv?.VITEST === 'true' || nodeEnv?.VITE_FREEZE_ROWS === '1';
const frozen = new WeakSet<object>();
export function freezeRow<T>(value: T): T {
  if (!enabled || !value || typeof value !== 'object' || frozen.has(value)) return value;
  frozen.add(value);
  try {
    for (const key of Reflect.ownKeys(value)) freezeRow((value as Record<PropertyKey, unknown>)[key]);
    return Object.freeze(value);
  } catch (error) { frozen.delete(value); throw error; }
}
