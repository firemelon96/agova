import { test as base, expect, type Page } from '@playwright/test';
import { visitorAddress } from '../setup/business';

/** Collects what a page logs as an error in the browser console. */
function watchConsole(page: Page, errors: string[]) {
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    // The browser's own line for a refused request (4xx), which the page explains itself.
    if (/^Failed to load resource: .* status of 4\d\d/.test(message.text())) return;
    errors.push(message.text());
  });
}

interface Fixtures {
  consoleErrors: string[];
  /** A second visitor with their own cookies, such as the business while `page` is a guest. */
  staffPage: Page;
}

/**
 * Every test comes from its own address, as separate visitors do, so the rate limits stay on
 * without tests using up each other's. It fails if a page logs an error in the console.
 */
export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the braces
  extraHTTPHeaders: async ({}, use) => {
    await use({ 'x-forwarded-for': visitorAddress() });
  },
  consoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      watchConsole(page, errors);
      await use(errors);
      expect(errors, 'errors in the browser console').toEqual([]);
    },
    { auto: true },
  ],
  staffPage: async ({ browser, consoleErrors }, use) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    watchConsole(page, consoleErrors);
    await use(page);
    await context.close();
  },
});

export { expect };
