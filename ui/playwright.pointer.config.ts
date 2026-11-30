import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Keep the full suite's Chromium/CDP helpers unchanged. This benchmark uses
// page.route and browser-standard timers/observers in either engine.
export default defineConfig({
  ...base,
  testIgnore: [],
  testMatch: ['**/perf-pointer.spec.ts', '**/viewer-performance.spec.ts'],
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
