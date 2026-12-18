import { open } from 'node:fs/promises';
import type { CDPSession, Page, TestInfo } from '@playwright/test';
import { viewerRenderer } from './viewer-renderer';

/** Opt-in only: tracing changes timing. Stream the browser trace to disk rather
 * than retaining hundreds of thousands of events in the test runner's heap. */
export async function viewerRenderDiagnostics(page: Page, engine: string, info: TestInfo, enabled: boolean) {
  if (!enabled) return null;
  if (engine !== 'chromium') throw new Error('PERF_RENDER_DIAGNOSTICS requires Chromium');
  const session = await page.context().newCDPSession(page);
  await page.addInitScript(() => {
    (window as Window & { __GRAINATLAS_RENDER_DIAGNOSTICS__?: boolean }).__GRAINATLAS_RENDER_DIAGNOSTICS__ = true;
  });
  const gestures: unknown[] = [];
  try {
    await session.send('Performance.enable');
    await session.send('Tracing.start', {
      transferMode: 'ReturnAsStream',
      categories: 'devtools.timeline,blink.user_timing,cc,gpu,viz,disabled-by-default-devtools.timeline,disabled-by-default-cc.debug,disabled-by-default-gpu.service',
    });
  } catch (error) { await session.detach(); throw error; }
  async function metrics() {
    const { metrics } = await session.send('Performance.getMetrics');
    return Object.fromEntries(metrics.map(metric => [metric.name, metric.value]));
  }
  return {
    async gesture<T>(name: string, run: () => Promise<T>): Promise<T> {
      const before = await metrics();
      try { return await run(); }
      finally {
        const after = await metrics();
        const counters = ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'LayoutCount', 'RecalcStyleCount'];
        gestures.push({ name, metrics: Object.fromEntries(counters.map(key => [key, after[key] - before[key]])) });
      }
    },
    async finish() {
      try {
        const path = info.outputPath('viewer-render-timeline.json');
        await saveTracing(session, path);
        await info.attach('viewer-render-timeline', { path, contentType: 'application/json' });
        const bitmap = await viewerRenderer(page, engine).catch(() => ({ renderer: 'page-unavailable' }));
        await info.attach('viewer-render-costs', {
          body: JSON.stringify({ gestures, bitmap,
            note: 'CDP duration counters are seconds; intervals include warm-up/setup. Use viewer:* marks to isolate measured frames. Tracing overhead is included; confirm budgets without this flag.' }, null, 2),
          contentType: 'application/json',
        });
      } finally { await session.detach(); }
    },
  };
}

async function saveTracing(session: CDPSession, path: string) {
  const complete = new Promise<string | undefined>(resolve => session.once('Tracing.tracingComplete', event => resolve(event.stream)));
  await session.send('Tracing.end');
  const handle = await complete;
  if (!handle) throw new Error('Chromium did not return the diagnostic trace stream');
  try {
    const file = await open(path, 'w');
    try {
      for (;;) {
        const chunk = await session.send('IO.read', { handle, size: 1024 * 1024 });
        await file.writeFile(chunk.base64Encoded ? Buffer.from(chunk.data, 'base64') : chunk.data);
        if (chunk.eof) break;
      }
    } finally { await file.close(); }
  } finally { await session.send('IO.close', { handle }); }
}
