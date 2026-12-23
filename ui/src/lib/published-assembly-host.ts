import { assemblePublishedAreas } from './published-assembly.ts';
import type { PublishedArea } from './published-assembly.ts';

type Reply = { id: number; bytes?: ArrayBuffer; error?: string };
export type AssemblyMessage = Reply & { op: 'start' | 'tile' | 'ack' | 'cancel'; areas?: PublishedArea[]; tile?: number };
/** Separate from the worker entry point so offline tests exercise the real protocol. */
export function publishedAssemblyHost(post: (value: unknown, transfer?: Transferable[]) => void) {
  const controller = new AbortController();
  const pending = new Map<number, { resolve: (bytes: ArrayBuffer) => void; reject: (e: Error) => void }>();
  let seq = 0;
  const request = (op: string, data: object, transfer: Transferable[] = []) => new Promise<ArrayBuffer>((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    post({ op, id, ...data }, transfer);
  });
  controller.signal.addEventListener('abort', () => {
    for (const p of pending.values()) p.reject(new DOMException('Stopped', 'AbortError'));
    pending.clear();
  });
  return (message: AssemblyMessage) => {
    if (message.op === 'cancel') { controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError')); return; }
    if (message.op !== 'start') {
      const p = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) p?.reject(new Error(message.error));
      else p?.resolve(message.bytes ?? new ArrayBuffer(0));
      return;
    }
    void assemblePublishedAreas(message.areas!, message.tile!, path => request('read', { path }), async (area, pixels) => {
      await request('area', { area, pixels }, [pixels.buffer as ArrayBuffer]);
    }, controller).then(
      () => post({ op: 'done' }),
      error => post({ op: 'done', error: error instanceof Error ? error.message : String(error) }),
    );
  };
}
