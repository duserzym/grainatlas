import { expect, it, vi } from 'vitest';
import { WorkerGrains } from './core/transport';
import { screenPerformanceMount } from './screen-performance-fixture';

it('the actual WASM adapter sends compact first input, empty repeat patches, and exact worker JSON in call order', async () => {
  const received: { op: string; json: string; changed: string[] }[] = [];
  class FakeWorker {
    onmessage?: (event: { data: unknown }) => void;
    private grains = new WorkerGrains();
    postMessage(message: { id: number; op: string; args: unknown; grainKeys?: string[]; grainOutlines?: never }, transfers: Transferable[] = []) {
      const wire = structuredClone(message, { transfer: transfers });
      if (wire.op === 'init') return;
      const args = this.grains.receive(wire.op, wire.args, wire.grainKeys, wire.grainOutlines);
      received.push({ op: wire.op, json: JSON.stringify(args), changed: Object.keys((wire.args as { grains?: object }).grains ?? {}) });
      queueMicrotask(() => this.onmessage?.({ data: { id: wire.id, ok: true, value: { done: true } } }));
    }
    terminate() {}
  }
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))));
  try {
    const { WasmCore } = await import('./core/wasm');
    const core = new WasmCore(), { grains } = screenPerformanceMount();
    await core.ownership(grains); await core.ownership({ ...grains });
    const id = Object.keys(grains)[0], edited = { ...grains, [id]: grains[id].map((g, i) => i ? g : { ...g, number: 9999 }) };
    await core.ownership(edited);
    expect(received.map(row => row.json)).toEqual([grains, grains, edited].map(grains => JSON.stringify({ grains })));
    expect(received.map(row => row.changed)).toEqual([Object.keys(grains), [], [id]]);
    const project = { uuid: 'invented', extension: { absent: undefined, nan: NaN, list: [undefined, -0, 'é'] } };
    await core.beginGrainExport(project as never, {} as never);
    expect(received.at(-1)?.json).toBe(JSON.stringify({ project, options: {} }));
    await core.dispose();
  } finally { vi.unstubAllGlobals(); }
});
