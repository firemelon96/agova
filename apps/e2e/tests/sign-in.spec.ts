import type { Page } from '@playwright/test';
import { OWNER } from '../setup/settings';
import { expect, test } from './fixtures';

async function signIn(page: Page, password: string = OWNER.password) {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test('signs in to the business, shows the account, and signs out', async ({ page }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/o\/[0-9a-f-]{36}$/);
  await expect(page.getByText(OWNER.business).first()).toBeVisible();

  await page.goto('/account');
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible();
  await expect(page.getByTestId('account-name')).toHaveText(OWNER.name);
  await expect(page.getByTestId('account-email')).toHaveText(OWNER.email);

  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/sign-in');

  // Signed out for good: the account page asks to sign in again.
  await page.goto('/account');
  await expect(page).toHaveURL('/sign-in');
});

test('refuses a wrong password and stays on the page', async ({ page }) => {
  await signIn(page, 'not the right password');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Invalid email or password');
  await expect(page).toHaveURL('/sign-in');
});

for (const path of ['/account', '/start', '/o/00000000-0000-4000-8000-000000000000']) {
  test(`sends a signed-out visitor from ${path} to sign in`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL('/sign-in');
    await expect(page.getByRole('heading', { name: 'Sign in to Kumpas' })).toBeVisible();
  });
}
