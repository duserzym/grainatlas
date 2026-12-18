import { expect, test } from 'vitest';
import { requireHardwareRenderer, viewerLaunchOptions } from '../../e2e/support/viewer-renderer';

test('viewer launch selects full Chromium and Metal on macOS while preserving other engines and options', () => {
  const options = { headless: true, args: ['--some-existing-option'] };
  const mac = viewerLaunchOptions(options, 'chromium', 'darwin');
  expect(mac).toEqual({ ...options, channel: 'chromium', args: [
    '--some-existing-option', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist',
  ] });
  expect(options.args).toEqual(['--some-existing-option']);
  expect(viewerLaunchOptions(options, 'webkit', 'darwin')).toBe(options);
  expect(viewerLaunchOptions(options, 'chromium', 'linux')).toBe(options);
});

test('frame budgets require a known hardware device and hardware compositor, never software or unknown fallback', () => {
  const hardware = { renderer: 'webgl2', vendor: 'WebKit', version: 'WebGL 2.0',
    device: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1)', compositing: 'enabled' };
  expect(() => requireHardwareRenderer('chromium', hardware)).not.toThrow();
  for (const device of [
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0)), SwiftShader driver)',
    'Mesa llvmpipe (LLVM 15.0.7, 256 bits)', 'softpipe', 'lavapipe', 'Microsoft Basic Render Driver', null,
  ]) {
    expect(() => requireHardwareRenderer('chromium', { ...hardware, device })).toThrow(/Hardware GL.*required/);
  }
  for (const compositing of ['disabled_software', 'unavailable_software', null]) {
    expect(() => requireHardwareRenderer('chromium', { ...hardware, compositing })).toThrow(/GPU compositing.*required/);
  }
  expect(() => requireHardwareRenderer('chromium', { ...hardware, renderer: 'canvas2d-or-unmounted' })).toThrow(/required/);
  // The existing portable WebKit budgets do not acquire a Chromium/CDP dependency.
  expect(() => requireHardwareRenderer('webkit', { ...hardware, device: null, compositing: null })).not.toThrow();
});
