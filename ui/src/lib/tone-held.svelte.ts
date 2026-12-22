import { onDestroy } from 'svelte';
import { toneWork } from './tone-work';
/** Component-local subscription, cleaned up with its screen. */
export function toneHeld() {
  let held = $state(toneWork.held);
  onDestroy(toneWork.subscribe(() => { held = toneWork.held; }));
  return () => held;
}
