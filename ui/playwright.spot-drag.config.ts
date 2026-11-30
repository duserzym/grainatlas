import { defineConfig } from '@playwright/test';
import config from './playwright.config';

// Opt-in, serial, engine-neutral. The supervisor starts the already-built static UI.
// PERF_BASE_URL=http://127.0.0.1:4173 PERF_LABEL=after pnpm exec playwright test -c playwright.spot-drag.config.ts
export default defineConfig({
  ...config,
  testIgnore: [],
  testMatch: '**/perf-spot-drag.spec.ts',
  outputDir: '../target/spot-drag-results',
  workers: 1,
  fullyParallel: false,
  webServer: undefined,
  use: { ...config.use, baseURL: process.env.PERF_BASE_URL ?? 'http://127.0.0.1:4173' },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
