import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { emailsWith } from '../setup/accounts';
import { CONTACT_EMAIL } from '../setup/settings';
import { expect, test } from './fixtures';

/** An address of this test's own, to find its email by: they all go to CONTACT_EMAIL. */
const ownAddress = () => `ana-${randomUUID().slice(0, 8)}@example.test`;
const requestsFrom = (email: string) => emailsWith(`Reply-To: ${email}`);
const alerts = (page: Page) => page.getByRole('main').getByRole('alert');

async function fillIn(page: Page, email: string) {
  await page.getByLabel('Full name').fill('Ana Reyes');
  await page.getByLabel('Mobile number').fill('0917 555 0123');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Business name').fill('Coron Bay Dives');
  await page.getByLabel('Town or city').fill('Coron, Palawan');
  await page.getByRole('radio', { name: /^Not yet/ }).check();
  await page.getByLabel('Kumpas may use these details').check();
}
const send = (page: Page) => page.getByRole('button', { name: 'Send request' }).click();

test('a request reaches the Kumpas team by email', async ({ page }) => {
  const email = ownAddress();
  await page.goto('/request-access?plan=website');
  await fillIn(page, email);

  // The link follows the name until the person writes their own.
  const link = page.getByLabel('Your booking page link');
  await expect(link).toHaveValue('coron-bay-dives');
  await link.fill('coron-dives');
  await page.getByLabel('Business name').fill('Coron Bay Divers');
  await expect(link).toHaveValue('coron-dives');
  await page.getByRole('checkbox', { name: 'Diving' }).check();
  await send(page);

  const heading = page.getByRole('heading', { name: 'Request sent' });
  await expect(heading).toBeFocused();
  await expect(page.getByText('Thanks, Ana.')).toContainText(email);
  await expect(page.getByText('getkumpas.com/b/coron-dives')).toBeVisible();

  const [request, ...others] = await requestsFrom(email);
  expect(others).toEqual([]);
  for (const line of [
    `To: ${CONTACT_EMAIL}`,
    'Subject: Access request: Coron Bay Divers',
    'Plan: Website',
    'Owner: Ana Reyes',
    'Mobile: 0917 555 0123',
    'Booking page link: /b/coron-dives',
    'Town or city: Coron, Palawan',
    'Offers: Diving',
    'PayMongo account: Not yet',
  ]) {
    expect(request?.split('\n')).toContain(line);
  }
});

test('missing answers are marked, consent among them, and nothing is sent', async ({ page }) => {
  let sent = false;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/v1/access-requests')) sent = true;
  });
  await page.goto('/request-access');
  // The person's own to give: neither starts answered.
  await expect(page.getByRole('radio', { name: /^Yes/ })).not.toBeChecked();
  await expect(page.getByLabel('Kumpas may use these details')).not.toBeChecked();

  await send(page);
  await expect(page.getByLabel('Full name')).toBeFocused();
  await expect(alerts(page).filter({ hasText: 'Enter your town or city.' })).toBeVisible();
  await expect(alerts(page).filter({ hasText: 'Choose one.' })).toBeVisible();

  await fillIn(page, ownAddress());
  await page.getByLabel('Kumpas may use these details').uncheck();
  await send(page);
  await expect(alerts(page)).toHaveText('Tick this so we may set up your account.');
  expect(sent).toBe(false);
});

test('a request that could not be sent keeps the answers and can be sent again', async ({
  page,
  consoleErrors,
}) => {
  const email = ownAddress();
  await page.route(
    '**/api/v1/access-requests',
    (route) => route.fulfill({ status: 503, json: {} }),
    { times: 1 },
  );
  await page.goto('/request-access');
  await fillIn(page, email);
  await send(page);
  await expect(alerts(page)).toHaveText(
    'Your request could not be sent. Please try again in a few minutes, or email us.',
  );
  await expect(alerts(page).getByRole('link', { name: 'email us' })).toHaveAttribute(
    'href',
    new RegExp(`^mailto:${CONTACT_EMAIL}`),
  );
  await expect(page.getByLabel('Full name')).toHaveValue('Ana Reyes');
  // The browser's own line for the refusal above, the only one allowed.
  expect(consoleErrors.splice(0)).toEqual([expect.stringContaining('status of 503')]);

  await send(page);
  await expect(page.getByRole('heading', { name: 'Request sent' })).toBeVisible();
  expect(await requestsFrom(email)).toHaveLength(1);
});
