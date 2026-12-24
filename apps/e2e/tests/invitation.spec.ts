import { invitationLink } from '../setup/accounts';
import { inviteBusiness } from '../setup/business';
import { signIn } from './actions';
import { expect, test } from './fixtures';

test('an invited owner sets a password from the email and opens the business', async ({ page }) => {
  const { name, owner } = await inviteBusiness('Invited Tours');
  const link = await invitationLink(owner.email);

  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Set your password' })).toBeVisible();
  // The single-use token does not stay in the address bar.
  await expect(page).toHaveURL('/reset-password');

  await page.getByLabel('New password', { exact: true }).fill(owner.password);
  await page.getByLabel('Confirm new password').fill('something else entirely');
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(page.getByLabel('Confirm new password')).toHaveAttribute('aria-invalid', 'true');

  await page.getByLabel('Confirm new password').fill(owner.password);
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(page.getByText('Your password is set. Sign in to continue.')).toBeVisible();

  await signIn(page, owner);
  await expect(page).toHaveURL(/\/o\/[0-9a-f-]{36}$/);
  await expect(page.getByText(name).first()).toBeVisible();
});

test('an invitation link works only once', async ({ page }) => {
  const { owner } = await inviteBusiness('Used Link Tours');
  const link = await invitationLink(owner.email);
  await page.goto(link);
  await page.getByLabel('New password', { exact: true }).fill(owner.password);
  await page.getByLabel('Confirm new password').fill(owner.password);
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(page).toHaveURL(/\/sign-in/);

  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Invitation link not valid' })).toBeVisible();
});
