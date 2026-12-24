import { createBusiness } from '../setup/business';
import { asOwner, dateIn, openBooking, publishTransfer } from './actions';
import { expect, test } from './fixtures';
import { checkoutIdOf, connectPayMongo, sendWebhook, servePaymentPage } from './paymongo';

test('a guest books seats on a transfer and says where to be picked up', async ({
  page,
  staffPage,
}) => {
  const business = await createBusiness('Shared Vans');
  const organizationId = await asOwner(staffPage, business);
  const date = dateIn(3);
  const serviceId = await publishTransfer(staffPage, organizationId, 'Van to El Nido', {
    date: date.iso,
  });
  const transferPage = `/b/${business.slug}/services/${serviceId}?date=${date.iso}`;
  const departures = page.getByTestId('public-departures');

  await page.goto(transferPage);
  await expect(page.getByRole('heading', { name: 'Van to El Nido' })).toBeVisible();
  await expect(page.getByTestId('pickup-note')).toBeVisible();
  await expect(departures).toContainText('12 seats left');
  await departures.getByRole('link').click();

  // Without a pick-up place nothing is booked.
  const form = page.getByRole('form', { name: 'Book this transfer' });
  const pickup = form.getByLabel('Pick up in Puerto Princesa');
  await form.getByRole('button', { name: 'One more adult' }).click();
  await expect(page.getByTestId('total')).toHaveText('₱1,400.00');
  await form.getByLabel('Full name').fill('Ana Cruz');
  await form.getByLabel('Mobile number').fill('0917 123 4567');
  await form.getByRole('button', { name: 'Book now' }).click();
  await expect(pickup).toHaveAttribute('aria-invalid', 'true');

  await pickup.fill('Bayside Inn, Rizal Avenue');
  await form.getByLabel('Drop off in El Nido (optional)').fill('Main terminal');
  await form.getByRole('button', { name: 'Book now' }).click();

  await expect(page.getByTestId('booking-status')).toHaveText('Confirmed');
  await expect(page.getByTestId('route')).toHaveText('Puerto Princesa to El Nido');
  await expect(page.getByTestId('pickup')).toHaveText('Bayside Inn, Rizal Avenue');
  await expect(page.getByTestId('dropoff')).toHaveText('Main terminal');
  await page.goto(transferPage);
  await expect(departures).toContainText('10 seats left');

  await openBooking(staffPage, organizationId);
  await expect(staffPage.getByText('Bayside Inn, Rizal Avenue')).toBeVisible();
});

test('a guest books the whole vehicle with a deposit', async ({ page, staffPage }) => {
  const business = await createBusiness('Private Vans');
  const organizationId = await asOwner(staffPage, business);
  await connectPayMongo(staffPage, organizationId);
  const date = dateIn(3);
  const serviceId = await publishTransfer(staffPage, organizationId, 'Van to El Nido', {
    date: date.iso,
    depositPercent: 50,
  });
  await servePaymentPage(page);
  const transferPage = `/b/${business.slug}/services/${serviceId}?date=${date.iso}`;

  await page.goto(transferPage);
  await page.getByTestId('public-departures').getByRole('link').click();
  for (const section of [
    '1. How you travel',
    '2. Who is coming',
    '3. Pick-up and drop-off',
    '4. Your details',
  ]) {
    await expect(page.getByRole('group', { name: section })).toBeVisible();
  }
  await page.getByRole('radio', { name: /Whole vehicle for your group/ }).check();
  await expect(page.getByTestId('total')).toHaveText('₱6,000.00');
  await expect(page.getByTestId('deposit-now')).toContainText('₱3,000.00');
  await expect(page.getByText(/private trip/i)).toHaveCount(0);
  await page.getByLabel('Pick up in Puerto Princesa').fill('Bayside Inn');
  await page.getByLabel('Full name').fill('Ana Cruz');
  await page.getByLabel('Mobile number').fill('0917 123 4567');
  await page.getByRole('button', { name: 'Book and pay ₱3,000.00' }).click();

  await expect(page.getByRole('heading', { name: 'Pay PHP 3000.00' })).toBeVisible();
  const checkoutId = checkoutIdOf(page);
  await page.getByRole('link', { name: 'Pay', exact: true }).click();
  await expect(page.getByTestId('booking-status')).toHaveText('Confirming your deposit');
  expect(await sendWebhook(checkoutId)).toBe(200);
  await page.reload();
  await expect(page.getByTestId('booking-status')).toHaveText('Confirmed');
  await expect(page.getByText('Whole vehicle', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/private trip/i)).toHaveCount(0);

  // Nobody else can book a seat on it.
  await page.goto(transferPage);
  await expect(page.getByRole('heading', { name: 'Van to El Nido' })).toBeVisible();
  await expect(page.getByTestId('public-departures').getByRole('link')).toHaveCount(0);

  await openBooking(staffPage, organizationId);
  await expect(staffPage.getByText(/whole vehicle \(12 seats\)/)).toBeVisible();
});
