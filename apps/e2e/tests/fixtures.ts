import { randomInt } from 'node:crypto';
import { test as base, expect } from '@playwright/test';

/**
 * Every test comes from its own address, as separate visitors do, so the rate limits stay on
 * without tests using up each other's. It fails if a page logs an error in the console.
 */
export const test = base.extend<{ consoleErrors: string[] }>({
  // 10.0.0.0/8: private addresses, so never a real visitor's.
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the braces
  extraHTTPHeaders: async ({}, use) => {
    const part = () => randomInt(1, 255);
    await use({ 'x-forwarded-for': `10.${part()}.${part()}.${part()}` });
  },
  consoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (err) => errors.push(err.message));
      page.on('console', (message) => {
        if (message.type() !== 'error') return;
        // The browser's own line for a refused request (4xx), which the page explains itself.
        if (/^Failed to load resource: .* status of 4\d\d/.test(message.text())) return;
        errors.push(message.text());
      });
      await use(errors);
      expect(errors, 'errors in the browser console').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
