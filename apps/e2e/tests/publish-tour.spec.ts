import { createBusiness } from '../setup/business';
import { asOwner } from './actions';
import { expect, test } from './fixtures';

test('an owner creates a tour and publishes it to the booking page', async ({ page }) => {
  const business = await createBusiness('Publishing Tours');
  const organizationId = await asOwner(page, business);

  await page.goto(`/o/${organizationId}/services`);
  await page.getByTestId('new-service').first().click();
  await page.getByRole('menuitem', { name: /^Tour/ }).click();

  const drawer = page.getByRole('dialog');
  await drawer.getByLabel('Name', { exact: true }).fill('Island hopping');
  await drawer.getByRole('textbox', { name: 'Hours', exact: true }).fill('8');
  await drawer.getByRole('textbox', { name: 'Seats', exact: true }).fill('10');
  await drawer.getByRole('textbox', { name: 'Adult', exact: true }).fill('1500');
  await drawer.getByRole('button', { name: 'Add period' }).click();
  await drawer.getByLabel('Period', { exact: true }).fill('Morning');
  await drawer.getByLabel('Starts at').fill('08:00');
  await drawer.getByRole('button', { name: 'Create service' }).click();

  await expect(page.getByTestId('service-name')).toHaveText('Island hopping');
  await expect(page.getByTestId('service-status')).toHaveText('Draft');

  // A draft is not on the booking page yet.
  const servicePage = page.url();
  await page.goto(`/b/${business.slug}`);
  await expect(page.getByText(business.name).first()).toBeVisible();
  await expect(page.getByTestId('trip-card')).toHaveCount(0);

  await page.goto(servicePage);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByTestId('service-status')).toHaveText('Published');

  await page.goto(`/b/${business.slug}`);
  const card = page.getByTestId('trip-card');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Island hopping');
  await expect(card).toContainText('₱1,500');
});
