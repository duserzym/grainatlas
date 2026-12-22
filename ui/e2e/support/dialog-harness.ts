import type { Page } from '@playwright/test';
import { build, type Rollup } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Build just the real dialog into an in-memory, synthetic browser fixture.
// No production route or parent integration is added for the standalone component.
const bundles = new Map<string, Promise<string>>();
async function bundle(kind: 'paste' | 'windows'): Promise<string> {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const component = kind === 'paste' ? 'PasteDetailsDialog' : 'WindowsPrintDialog';
  const output = await build({
    configFile: false, root, logLevel: 'error',
    plugins: [svelte({ emitCss: false }), {
      name: 'synthetic-dialog-harness', enforce: 'pre',
      resolveId(id) { if (id === 'dialog-harness' || id === '@tauri-apps/api/core') return `\0${id}`; },
      load(id) {
        if (id === '\0@tauri-apps/api/core') return 'export const invoke = (...args) => window.__invoke(...args);';
        if (id !== '\0dialog-harness') return;
        return `import { mount, unmount } from 'svelte';
          import Dialog from ${JSON.stringify(`${root}/src/components/${component}.svelte`)};
          window.__mountDialog = props => {
            window.__dialog = mount(Dialog, { target: document.body, props });
          };
          window.__unmountDialog = () => unmount(window.__dialog);`;
      },
    }],
    build: { write: false, minify: false, rolldownOptions: { input: 'dialog-harness', output: { codeSplitting: false } } },
  });
  const chunks = (Array.isArray(output) ? output[0] : output) as Rollup.RollupOutput;
  const code = chunks.output.filter(chunk => chunk.type === 'chunk').map(chunk => chunk.code).join('\n');
  const css = await readFile(new URL('../../src/app.css', import.meta.url), 'utf8');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><button id="opener">Open dialog</button><script type="module">${code.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
}
export async function dialogHarness(page: Page, kind: 'paste' | 'windows') {
  if (!bundles.has(kind)) bundles.set(kind, bundle(kind));
  const html = await bundles.get(kind)!;
  await page.route('**/synthetic-dialog-harness', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('/synthetic-dialog-harness');
  await page.waitForFunction(() => typeof (window as any).__mountDialog === 'function');
  await page.locator('#opener').focus();
}
