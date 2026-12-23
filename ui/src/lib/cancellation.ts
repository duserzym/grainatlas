/** Cancellation crosses worker/DOM boundaries as either an Error or its text.
 * Timeouts, failed transfers and arbitrary messages remain real failures. */
export function isCancellation(error: unknown): boolean {
  if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') return true;
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /^(?:Error: )?cancelled$/i.test(message) || /^AbortError(?::|$)/.test(message)
    || /^(?:Error: )?signal is aborted without reason$/.test(message);
}
