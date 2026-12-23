import type { PublishedArea } from './published-assembly.ts';

/** Only compressed messages and a transferable full-area buffer cross the UI thread.
 * No bitmap decode, canvas readback or pixel loops run in this caller. */
export function decodePublishedAreas(
  areas: PublishedArea[], tile: number, read: (path: string) => Promise<ArrayBuffer>,
  ready: (area: PublishedArea, pixels: Uint8Array) => Promise<void>, signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./published-assembly.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    let stopped = false;
    const cancel = () => worker.postMessage({ op: 'cancel' });
    const finish = (error?: Error) => {
      if (stopped) return;
      stopped = true;
      signal.removeEventListener('abort', cancel);
      worker.terminate();
      error ? reject(error) : resolve();
    };
    worker.onerror = event => finish(new Error(event.message || 'Published image worker failed.'));
    worker.onmessage = async ({ data }) => {
      if (stopped) return;
      if (data.op === 'done') {
        finish(signal.aborted ? signal.reason : data.error ? new Error(data.error) : undefined);
        return;
      }
      try {
        signal.throwIfAborted();
        if (data.op === 'read') {
          const shared = await read(data.path);
          signal.throwIfAborted();
          // publishedFile shares its result with Canvas. Transfer a compressed-only
          // copy so another reader never receives a detached buffer.
          const bytes = shared.slice(0);
          if (!stopped) worker.postMessage({ op: 'tile', id: data.id, bytes }, [bytes]);
        } else if (data.op === 'area') {
          await ready(data.area, data.pixels);
          signal.throwIfAborted();
          if (!stopped) worker.postMessage({ op: 'ack', id: data.id });
        }
      } catch (error) {
        if (!stopped) worker.postMessage({ op: 'tile', id: data.id, error: error instanceof Error ? error.message : String(error) });
      }
    };
    signal.addEventListener('abort', cancel, { once: true });
    worker.postMessage({ op: 'start', id: 0, areas, tile });
    if (signal.aborted) cancel();
  });
}
