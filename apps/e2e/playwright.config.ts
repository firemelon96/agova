import { defineConfig, devices } from '@playwright/test';
import { WEB_ORIGIN } from './setup/settings';

/**
 * Browser tests, run on a development machine only: `pnpm test:e2e` at the repository root.
 * The setup starts its own database, API and web app, and stops them afterwards.
 */
export default defineConfig({
  testDir: 'tests',
  globalSetup: './setup/global-setup.ts',
  forbidOnly: Boolean(process.env['CI']),
  // A test that fails by chance is a fault to fix, so nothing is retried.
  retries: 0,
  workers: 2,
  reporter: 'list',
  use: {
    baseURL: WEB_ORIGIN,
    // The installed Google Chrome: Playwright's own Chromium no longer supports macOS 13.
    channel: 'chrome',
    locale: 'en-PH',
    timezoneId: 'Asia/Manila',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'desktop', use: devices['Desktop Chrome'] }],
});
