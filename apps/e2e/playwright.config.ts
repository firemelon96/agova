import { defineConfig, devices } from '@playwright/test';
import { OWN_DOMAINS, WEB_ORIGIN } from './setup/settings';

/**
 * Browser tests, run on a development machine only: `pnpm test:e2e` at the repository root.
 * The setup starts its own database, API and web app, and stops them afterwards.
 */
export default defineConfig({
  testDir: 'tests',
  globalSetup: './setup/global-setup.ts',
  // Every test makes its own business, so none depends on another.
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  // A test that fails by chance is a fault to fix, so nothing is retried.
  retries: 0,
  // The longest flows take 10 seconds, and three times that on a busy machine. Each step keeps
  // Playwright's own 5 second limit.
  timeout: 60_000,
  workers: 2,
  reporter: 'list',
  use: {
    baseURL: WEB_ORIGIN,
    // The installed Google Chrome: Playwright's own Chromium no longer supports macOS 13.
    channel: 'chrome',
    locale: 'en-PH',
    timezoneId: 'Asia/Manila',
    launchOptions: {
      args: [
        // Businesses' own domains (own-domain-pages.spec.ts): made-up names, all this machine.
        `--host-resolver-rules=MAP *.${OWN_DOMAINS} localhost`,
        // As over https on the server: a plain http page lacks what the booking form needs.
        `--unsafely-treat-insecure-origin-as-secure=*.${OWN_DOMAINS}`,
      ],
    },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: devices['Desktop Chrome'] },
    // Guests book mostly on phones, and many owners first see Kumpas on one; the business's own
    // screens are tested on a desktop.
    {
      name: 'phone',
      use: devices['Pixel 7'],
      testMatch: ['guest-*.spec.ts', 'marketing-*.spec.ts'],
    },
  ],
});
