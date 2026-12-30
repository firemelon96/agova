import { createBusiness } from '../setup/business';
import {
  addPickUp,
  asOwner,
  dateIn,
  openBooking,
  publishTransfer,
  scheduleTrip,
  staffBookTransfer,
} from './actions';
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
  const leaves = page.getByRole('button', { name: `${date.label}` });

  await page.goto(transferPage);
  await expect(page.getByRole('heading', { name: 'Van to El Nido' })).toBeVisible();
  await expect(page.getByTestId('route')).toContainText('Leaves 08:00');
  await expect(page.getByTestId('route')).toContainText('Arrives about 13:30');
  await expect(leaves).toHaveText('12');
  // The trip is chosen already; the group is asked here, and the form starts from it.
  await page.getByRole('button', { name: 'One more adult' }).click();
  await expect(page.getByTestId('pay-now')).toHaveText('₱1,400.00');
  await expect(page.getByRole('img', { name: '0 of 12 seats taken, 2 for you' })).toBeVisible();
  // Without a deposit, the whole vehicle is booked with the business (ADR-0014 decision 6).
  await expect(page.getByRole('radio', { name: /Whole vehicle/ })).toBeDisabled();
  await addPickUp(page);

  // Without a pick-up place nothing is booked.
  const form = page.getByRole('form', { name: 'Book this transfer' });
  const pickup = form.getByLabel('Pick up in Puerto Princesa');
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
  await expect(leaves).toHaveText('10');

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
  await page.getByRole('radio', { name: /Whole vehicle/ }).check({ force: true });
  await expect(page.getByTestId('pay-now')).toHaveText('₱3,000.00');
  await addPickUp(page);
  for (const section of [
    '1. How you travel',
    '2. Who is coming',
    '3. Pick-up and drop-off',
    '4. Your details',
  ]) {
    await expect(page.getByRole('group', { name: section })).toBeVisible();
  }
  await expect(page.getByRole('radio', { name: /Whole vehicle for your group/ })).toBeChecked();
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
  await expect(page.getByTestId('no-trips')).toBeVisible();
  await expect(page.getByTestId('ticket').getByRole('link')).toHaveCount(0);

  await openBooking(staffPage, organizationId);
  await expect(staffPage.getByText(/whole vehicle \(12 seats\)/)).toBeVisible();
});

test('a group moves to a trip with room, swaps the route, and keeps its choices', async ({
  page,
  staffPage,
}) => {
  const business = await createBusiness('Two Way Vans');
  const organizationId = await asOwner(staffPage, business);
  await connectPayMongo(staffPage, organizationId);
  const [first, second] = [dateIn(2), dateIn(4)];
  const out = await publishTransfer(staffPage, organizationId, 'Van to El Nido', {
    date: first.iso,
    depositPercent: 50,
  });
  await scheduleTrip(staffPage, organizationId, out, second.iso);
  const back = await publishTransfer(staffPage, organizationId, 'Van to Puerto Princesa', {
    date: second.iso,
    routeFrom: 'El Nido',
    routeTo: 'Puerto Princesa',
  });
  await staffBookTransfer(staffPage, organizationId, out, first.iso);

  await page.goto(`/b/${business.slug}/services/${out}`);
  const trips = page.getByTestId('timetable');
  await expect(trips.getByRole('button', { name: first.label })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // Someone is on the first trip: the whole vehicle is offered on the next free one.
  await expect(page.getByText('Other guests are already on this trip.')).toBeVisible();
  await page.getByRole('button', { name: /^Use .* at 08:00$/ }).click();
  await expect(trips.getByRole('button', { name: second.label })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByTestId('pay-now')).toHaveText('₱3,000.00');

  // Going on and back finds the same trip and way.
  await addPickUp(page);
  await expect(page.getByTestId('total')).toHaveText('₱6,000.00');
  await page.getByRole('link', { name: 'Van to El Nido' }).first().click();
  await expect(page.getByTestId('pay-now')).toHaveText('₱3,000.00');
  await expect(page.getByRole('radio', { name: /Whole vehicle/ })).toBeChecked();

  await page.getByRole('link', { name: 'Swap: travel the other way' }).click();
  await expect(page).toHaveURL(new RegExp(back));
  await expect(page.getByRole('heading', { name: 'Van to Puerto Princesa' })).toBeVisible();
  await expect(trips.getByRole('button', { name: second.label })).toHaveText('12');
});
