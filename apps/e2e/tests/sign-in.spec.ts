import { createBusiness } from '../setup/business';
import { signIn } from './actions';
import { expect, test } from './fixtures';

test('signs in to the business, shows the account, and signs out', async ({ page }) => {
  const { name, owner } = await createBusiness('Sign-in Tours');
  await signIn(page, owner);
  await expect(page).toHaveURL(/\/o\/[0-9a-f-]{36}$/);
  await expect(page.getByText(name).first()).toBeVisible();

  await page.goto('/account');
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible();
  await expect(page.getByTestId('account-name')).toHaveText(owner.name);
  await expect(page.getByTestId('account-email')).toHaveText(owner.email);

  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/sign-in');

  // Signed out for good: the account page asks to sign in again.
  await page.goto('/account');
  await expect(page).toHaveURL('/sign-in');
});

test('refuses a wrong password and stays on the page', async ({ page }) => {
  const { owner } = await createBusiness('Wrong Password Tours');
  await signIn(page, { email: owner.email, password: 'not the right password' });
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
