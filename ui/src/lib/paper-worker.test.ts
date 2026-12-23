import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WasmCore } from './core/wasm';
import { PrintQuality } from './print-quality';
import { paperDocument, savePaperStrip } from './print-paper';

// The internal runtime export has no public declarations; keep its test usage typed.
const { proxy } = await vi.importActual<{ proxy<T extends object>(value: T): T }>('svelte/internal/client');

vi.mock('./files', () => ({ savePrintPdf: vi.fn(async () => {}) }));
vi.mock('./print-document', () => ({ createPrintDocument: () => ({ decodeImages: async () => {}, cleanup() {} }) }));

type Request = { id?: number; op: string; args?: { pages?: string[] | null; settings?: unknown; paper?: unknown } };
let requests: Request[];
class CloneCheckingWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  postMessage(payload: Request) {
    // Exercise the real transport envelope, including anything hidden in $state.
    requests.push(structuredClone(payload));
    if (payload.op === 'init') return;
    const value = payload.op === 'paperOutput' ? payload.args?.pages ?? ['<svg>synthetic calibration</svg>']
      : payload.op==='printSheets' ? {job_id:1,pages:['<svg/>']} : new Uint8Array([37, 80, 68, 70]);
    queueMicrotask(() => this.onmessage?.({ data: { id: payload.id, ok: true, value } }));
  }
  terminate() {}
}

beforeEach(() => {
  requests = [];
  vi.stubGlobal('Worker', CloneCheckingWorker);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))));
});
afterEach(() => vi.unstubAllGlobals());

for (const path of ['browser print', 'Windows print and retry', 'staged PDF', 'fallback PDF', 'print test strip', 'save test strip'] as const) {
  it(`${path} posts cloneable snapshots of reactive print data`, async () => {
    const state = proxy({ source: ['<svg>synthetic screen</svg>'], paper: [210, 297] as [number, number], settings: { enabled: true, gamma: 1.25 } });
    expect(() => structuredClone(state.source)).toThrow();
    expect(() => structuredClone(state.settings)).toThrow();
    const core = new WasmCore();
    try {
      if (path === 'staged PDF') {
        await core.printSheets({} as any, {}, {});
        const quality = new PrintQuality(core, 1, 1); quality.ready = true;
        await quality.pdf(() => {}, () => false, state.settings);
        expect(requests.find(r => r.op === 'printTask')?.args?.paper).toEqual({ enabled: true, gamma: 1.25 });
      } else if (path === 'fallback PDF') {
        await core.pdf(proxy(await core.paperOutput(state.source, state.settings)));
      } else if (path === 'save test strip') {
        await savePaperStrip(core);
      } else if (path === 'print test strip') {
        const source = proxy(await core.paperOutput(null, state.settings));
        await paperDocument(core, source, state.paper, state.settings);
      } else {
        await paperDocument(core, state.source, state.paper, state.settings);
        if (path === 'Windows print and retry') {
          state.settings.gamma = 1.6;
          await paperDocument(core, state.source, state.paper, state.settings);
          expect(requests.filter(r => r.op === 'paperOutput').map(r => r.args?.settings)).toEqual([
            { enabled: true, gamma: 1.25 }, { enabled: true, gamma: 1.6 },
          ]);
        }
      }
      expect(requests.length).toBeGreaterThan(1);
      expect(state.source).toEqual(['<svg>synthetic screen</svg>']);
    } finally { await core.dispose(); }
  });
}
