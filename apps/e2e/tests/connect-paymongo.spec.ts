import { createBusiness } from '../setup/business';
import { asOwner } from './actions';
import { expect, test } from './fixtures';
import { madeUpKeys } from './paymongo';

test('an owner connects PayMongo, and the secret key is never shown again', async ({ page }) => {
  const organizationId = await asOwner(page, await createBusiness('Connecting Tours'));
  const { publicKey, secretKey } = madeUpKeys();

  await page.goto(`/o/${organizationId}/payments`);
  await expect(page.getByTestId('gateway-not-connected')).toBeVisible();
  await page.getByLabel('Public key').fill(publicKey);
  await page.getByLabel('Secret key').fill(secretKey);
  await page.getByRole('button', { name: 'Connect PayMongo' }).click();

  const connected = page.getByTestId('gateway-connected');
  await expect(connected).toContainText('Test mode');
  await expect(connected).toContainText(publicKey);
  await expect(connected).toContainText(`•••• ${secretKey.slice(-4)}`);
  await page.reload();
  await expect(connected).toBeVisible();
  expect(await page.content()).not.toContain(secretKey);
});
