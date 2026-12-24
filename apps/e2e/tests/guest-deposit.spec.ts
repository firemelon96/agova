import type { Page } from '@playwright/test';
import { createBusiness } from '../setup/business';
import { CHECKOUT_ORIGIN } from '../setup/settings';
import { asOwner, dateIn, publishTour } from './actions';
import { expect, test } from './fixtures';
import { checkoutIdOf, connectPayMongo, sendWebhook, servePaymentPage } from './paymongo';

/** A guest books one adult seat with a 50% deposit, up to the payment page. */
async function bookWithDeposit(page: Page, staffPage: Page) {
  const business = await createBusiness('Deposit Tours');
  const organizationId = await asOwner(staffPage, business);
  await connectPayMongo(staffPage, organizationId);
  const serviceId = await publishTour(staffPage, organizationId, 'Island hopping', {
    depositPercent: 50,
  });
  await servePaymentPage(page);

  await page.goto(`/b/${business.slug}/services/${serviceId}?date=${dateIn(3).iso}`);
  await page.getByTestId('public-departures').getByRole('link').click();
  await expect(page.getByTestId('deposit-now')).toContainText('₱750.00');
  await page.getByLabel('Full name').fill('Ana Cruz');
  await page.getByLabel('Mobile number').fill('0917 123 4567');
  await page.getByRole('button', { name: 'Book and pay ₱750.00' }).click();
  await expect(page.getByRole('heading', { name: 'Pay PHP 750.00' })).toBeVisible();
  return { organizationId, checkoutId: checkoutIdOf(page) };
}

/** The business opens Ana's booking from its list. */
async function openBooking(staffPage: Page, organizationId: string) {
  await staffPage.goto(`/o/${organizationId}/bookings?view=list`);
  await staffPage
    .getByRole('main')
    .getByRole('link', { name: /Ana Cruz/ })
    .first()
    .click();
  await expect(staffPage.getByRole('heading', { name: 'Ana Cruz' })).toBeVisible();
}

test('a paid deposit confirms the booking only once PayMongo says so', async ({
  page,
  staffPage,
}) => {
  const { organizationId, checkoutId } = await bookWithDeposit(page, staffPage);
  await page.getByRole('link', { name: 'Pay', exact: true }).click();

  // Back before the webhook: coming back proves nothing, so the page doesn't say it is paid.
  const status = page.getByTestId('booking-status');
  await expect(status).toHaveText('Confirming your deposit');
  await expect(page.getByText('Deposit paid online')).toHaveCount(0);

  // A webhook with a wrong signature is refused and changes nothing.
  expect(await sendWebhook(checkoutId, { forged: true })).toBe(401);
  await page.reload();
  await expect(status).toHaveText('Confirming your deposit');

  // The real one confirms it, and the page updates by itself (it asks every 10 seconds).
  expect(await sendWebhook(checkoutId)).toBe(200);
  await expect(status).toHaveText('Confirmed', { timeout: 20_000 });
  await expect(page.getByText('Deposit paid online')).toBeVisible();

  await openBooking(staffPage, organizationId);
  await expect(staffPage.getByTestId('booking-status')).toHaveText('Confirmed');
  await expect(staffPage.getByTestId('payment-status')).toHaveText('Partly paid');
});

test('leaving the payment page keeps the booking unpaid, and it can still be paid', async ({
  page,
  staffPage,
}) => {
  const { organizationId, checkoutId } = await bookWithDeposit(page, staffPage);
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(page.getByTestId('booking-status')).toHaveText('Waiting for your deposit');

  await openBooking(staffPage, organizationId);
  await expect(staffPage.getByTestId('hold')).toContainText('₱750.00');
  await expect(staffPage.getByTestId('payment-status')).toHaveText('Unpaid');

  // The same checkout again, not a second one.
  await page.getByRole('link', { name: 'Pay deposit ₱750.00' }).click();
  await expect(page).toHaveURL(`${CHECKOUT_ORIGIN}/${checkoutId}`);
});
