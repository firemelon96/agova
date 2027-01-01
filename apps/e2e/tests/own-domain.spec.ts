import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { createBusiness, setPlan } from '../setup/business';
import { asOwner } from './actions';
import { expect, test } from './fixtures';

// The Website page's "Domain" tab (ADR-0017 decision 8). The API and its records are real; what
// DNS says is not: "Check now" is answered here, so no test depends on the internet.

interface Answer {
  domain: { status: string; offAt: string | null; records: { status: string; found: string[] }[] };
}

/** Answers "Check now" with the business's real domain in this state. */
async function answerCheck(
  page: Page,
  path: string,
  status: string,
  records: [status: string, ...found: string[]][],
) {
  await page.unroute('**/domain/check');
  const answer = (await (await page.request.get(path)).json()) as Answer;
  answer.domain.status = status;
  answer.domain.offAt = status === 'OFF' ? '2027-01-12T03:00:00.000Z' : null;
  answer.domain.records.forEach((record, i) => {
    const [state = 'OK', ...found] = records[i] ?? [];
    Object.assign(record, { status: state, found });
  });
  await page.route('**/domain/check', (route) => route.fulfill({ json: answer }));
}

async function openWebsite(page: Page, plan: 'website' | 'booking-page') {
  const organizationId = await asOwner(page, await createBusiness('Domain Tours'));
  if (plan === 'website') await setPlan(organizationId, 'website');
  await page.goto(`/o/${organizationId}/website?tab=domain`);
  return { organizationId, path: `/api/v1/organizations/${organizationId}/domain` };
}

test('an owner adds a domain, fixes its records, and removes it', async ({ page }) => {
  const { path } = await openWebsite(page, 'website');
  const name = `tours-${randomUUID().slice(0, 8)}.com`;

  await page.getByLabel('Your domain').fill('not a domain');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Enter a domain such as yourbusiness.com')).toBeVisible();

  await page.getByLabel('Your domain').fill(`https://www.${name}/`);
  await expect(page.getByRole('note')).toContainText('replaces that website');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByTestId('domain-status-badge')).toHaveText('Waiting for your records');
  const row = (type: string) =>
    page.getByTestId('domain-records-table').getByRole('row').filter({ hasText: type });
  await expect(row('TXT')).toContainText(/_kumpas.*kumpas-verify=[0-9a-f]{32}/);
  await expect(row('CNAME')).toContainText('Not checked yet');

  // It is still there after a reload.
  await page.reload();
  await expect(page.getByRole('heading', { name })).toBeVisible();

  const check = page.getByRole('button', { name: 'Check now' });
  await answerCheck(page, path, 'PENDING', [['OK'], ['WRONG', '198.51.100.7'], ['MISSING']]);
  await check.click();
  await expect(page.getByText('1 of 3 found. 1 needs a change.')).toBeVisible();
  await expect(row('203.0.113.10')).toContainText('Now: 198.51.100.7.');

  // Cloudflare's proxy hides the address the owner typed.
  await answerCheck(page, path, 'PENDING', [['OK'], ['WRONG', '104.21.67.78'], ['MISSING']]);
  await check.click();
  await expect(row('203.0.113.10')).toContainText('turn the orange cloud off (DNS only)');

  await answerCheck(page, path, 'OFF', [['OK'], ['WRONG', '198.51.100.7'], ['OK']]);
  await check.click();
  await expect(page.getByRole('alert').filter({ hasText: 'can’t reach' })).toBeVisible();

  await answerCheck(page, path, 'LIVE', []);
  await check.click();
  await expect(page.getByTestId('domain-status-badge')).toHaveText('Live');
  await expect(page.getByRole('link', { name: `https://${name}` })).toBeVisible();
  await expect(check).toHaveCount(0);
  const main = page.getByRole('group', { name: 'Main address' });
  await expect(main.getByRole('radio', { name: `www.${name}` })).not.toBeChecked();

  await page.getByRole('button', { name: 'Remove' }).click();
  await page
    .getByRole('dialog', { name: `Remove ${name}?` })
    .getByRole('button', { name: 'Remove domain' })
    .click();
  await expect(page.getByLabel('Your domain')).toBeVisible();
  expect(await (await page.request.get(path)).json()).toEqual({ available: true, domain: null });
});

test('an owner who keeps their website uses a part of the domain', async ({ page }) => {
  const { path } = await openWebsite(page, 'website');
  const name = `tours-${randomUUID().slice(0, 8)}.com.ph`;
  await page.getByLabel('Your domain').fill(name);
  await page.getByRole('radio', { name: /I want to keep it/ }).check();
  await expect(page.getByRole('note')).toHaveCount(0);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: `book.${name}` })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Add these 2 records' })).toBeVisible();

  await answerCheck(page, path, 'VERIFIED', []);
  await page.getByRole('button', { name: 'Check now' }).click();
  await expect(page.getByTestId('domain-status-badge')).toHaveText('Verified, being set up');
  await expect(page.getByText('The Kumpas team is adding')).toBeVisible();

  // On a phone the records are cards, and nothing is wider than the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByTestId('domain-records-table')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Copy the TXT name' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('there is no Domain tab off the Website plan', async ({ page }) => {
  await openWebsite(page, 'booking-page');
  await expect(page.getByRole('tab', { name: 'Business details' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('tab', { name: 'Domain' })).toHaveCount(0);
});
