import type { LaunchOptions, Page } from '@playwright/test';

export function viewerLaunchOptions(options: LaunchOptions, engine: string, platform: string): LaunchOptions {
  return engine === 'chromium' && platform === 'darwin' ? {
    ...options, channel: 'chromium',
    args: [...(options.args ?? []), '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
  } : options;
}

/** Read the actual viewer context, not a probe canvas that may choose another GPU. */
export async function viewerRenderer(page: Page, engine: string) {
  const bitmap = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="tone-gpu-canvas"]');
    const gl = canvas?.getContext('webgl2');
    if (!gl) return { renderer: 'canvas2d-or-unmounted', device: null };
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    return { renderer: 'webgl2', vendor: gl.getParameter(gl.VENDOR) as string,
      version: gl.getParameter(gl.VERSION) as string,
      device: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) as string : null };
  });
  // Hardware WebGL alone is insufficient: a software compositor reads the
  // canvas back on every commit, then draws the page's layers on the CPU.
  let compositing: string | null = null;
  if (engine === 'chromium') {
    const session = await page.context().browser()!.newBrowserCDPSession();
    try {
      const { gpu } = await session.send('SystemInfo.getInfo');
      compositing = gpu.featureStatus?.gpu_compositing ?? null;
    } finally { await session.detach(); }
  }
  return { ...bitmap, compositing };
}

export function requireHardwareRenderer(engine: string, bitmap: Awaited<ReturnType<typeof viewerRenderer>>) {
  if (engine !== 'chromium') return;
  const software = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render/i;
  if (bitmap.renderer !== 'webgl2' || !bitmap.device || software.test(bitmap.device)
    || !bitmap.compositing?.startsWith('enabled')) {
    throw new Error(`Hardware GL and GPU compositing are required for the Chromium frame budget (p95 17 ms, max 34 ms). `
      + `Actual viewer renderer: ${JSON.stringify(bitmap)}. On macOS use full Chromium with Metal; `
      + 'software rendering cannot validate this budget. See viewer-renderer/viewer-performance attachments.');
  }
}
