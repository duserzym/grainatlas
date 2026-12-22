import type { Core } from './core/core';
import type { ToneParams } from './core/types';
import { toneTables } from './tone-table';
import { identityLut } from './tone-controls';

/** Small screen binding: inactive screens do not even snapshot a tone record. */
export function displayToneTable(read: () => { core: Pick<Core,'toneLut'> | null; tone: ToneParams | null; active: boolean }, publish: (lut: Uint8Array) => void, failed: (error: unknown) => void = console.error) {
  const owner = {};
  $effect(() => {
    const { core, tone, active } = read();
    if (!active || !core) return;
    if (!tone) { publish(identityLut()); return; }
    const tables = toneTables(core);
    tables.set(owner, $state.snapshot(tone), publish, failed);
    return () => tables.cancel(owner);
  });
}
