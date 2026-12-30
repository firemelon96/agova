import { createBusiness, giveWebsitePlan } from '../setup/business';
import {
  addPickUp,
  asOwner,
  dateIn,
  openBooking,
  placeField,
  publishTransfer,
  publishWebsite,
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
  const pickup = placeField(form, 'Pick up in Puerto Princesa');
  await expect(page.getByTestId('pay-now')).toHaveText('₱1,400.00');
  await form.getByLabel('Name', { exact: true }).fill('Ana Cruz');
  await form.getByLabel('Mobile number').fill('0917 123 4567');
  await form.getByRole('button', { name: 'Book now' }).click();
  await expect(pickup).toHaveAttribute('aria-invalid', 'true');

  await pickup.fill('Bayside Inn, Rizal Avenue');
  await placeField(form, 'Drop off in El Nido').fill('Main terminal');
  await form.getByRole('button', { name: 'Book now' }).click();

  await expect(page.getByTestId('booking-status')).toHaveText('Confirmed');
  await expect(page.getByRole('heading', { name: 'You’re on the 08:00 trip, Ana' })).toBeVisible();
  await expect(page.getByTestId('ticket')).toContainText('About 13:30');
  await expect(page.getByTestId('to-pay')).toHaveText('₱1,400.00');
  await expect(page.getByTestId('before-you-ride')).toContainText('Bayside Inn, Rizal Avenue');
  // The business has no transfer the other way.
  await expect(page.getByRole('link', { name: 'Book the way back' })).toHaveCount(0);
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
  await expect(page.getByTestId('ticket')).toContainText('Whole vehicle, 1 person');
  await expect(page.getByTestId('pay-now')).toHaveText('₱3,000.00');
  await expect(page.getByTestId('pay-terms')).toContainText('We hold the vehicle for 15 minutes');
  await expect(page.getByText(/private trip/i)).toHaveCount(0);
  await placeField(page, 'Pick up in Puerto Princesa').fill('Bayside Inn');
  await page.getByLabel('Name', { exact: true }).fill('Ana Cruz');
  await page.getByLabel('Mobile number').fill('0917 123 4567');
  await page.getByRole('button', { name: 'Pay ₱3,000.00' }).click();

  await expect(page.getByRole('heading', { name: 'Pay PHP 3000.00' })).toBeVisible();
  const checkoutId = checkoutIdOf(page);
  await page.getByRole('link', { name: 'Pay', exact: true }).click();
  await expect(page.getByTestId('booking-status')).toHaveText('Confirming your deposit');
  expect(await sendWebhook(checkoutId)).toBe(200);
  await page.reload();
  await expect(page.getByTestId('booking-status')).toHaveText('Confirmed');
  await expect(page.getByTestId('group')).toHaveText('Whole vehicle, 1 person');
  await expect(page.getByTestId('deposit-paid')).toHaveText('₱3,000.00');
  await expect(page.getByTestId('to-pay')).toHaveText('₱3,000.00');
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
  await expect(page.getByTestId('ticket')).toContainText('Whole vehicle, 1 person');
  await page.getByRole('link', { name: 'Change the trip or seats' }).click();
  await expect(page.getByTestId('pay-now')).toHaveText('₱3,000.00');
  await expect(page.getByRole('radio', { name: /Whole vehicle/ })).toBeChecked();

  await page.getByRole('link', { name: 'Swap: travel the other way' }).click();
  await expect(page).toHaveURL(new RegExp(back));
  await expect(page.getByRole('heading', { name: 'Van to Puerto Princesa' })).toBeVisible();
  await expect(trips.getByRole('button', { name: second.label })).toHaveText('12');

  // This way takes no deposit, so the whole vehicle is not booked online: shared seats instead.
  await expect(page.getByRole('radio', { name: /Shared seats/ })).toBeChecked();
  await expect(page.getByTestId('pay-now')).toHaveText('₱700.00');

  // Booked, the ticket offers the way back, from the day of this trip on.
  await addPickUp(page);
  await placeField(page, 'Pick up in El Nido').fill('Cadlao Resort');
  await page.getByLabel('Name', { exact: true }).fill('Ana Cruz');
  await page.getByLabel('Mobile number').fill('0917 123 4567');
  await page.getByRole('button', { name: 'Book now' }).click();
  await expect(page.getByTestId('booking-status')).toHaveText('Confirmed');
  await expect(page.getByRole('heading', { name: 'Coming back to El Nido?' })).toBeVisible();
  await page.getByRole('link', { name: 'Book the way back' }).click();
  await expect(page).toHaveURL(new RegExp(out));
});

test('a link to a trip that no longer fits the group offers no form', async ({
  page,
  staffPage,
}) => {
  const business = await createBusiness('Small Vans');
  const organizationId = await asOwner(staffPage, business);
  const date = dateIn(3);
  const id = await publishTransfer(staffPage, organizationId, 'Van to El Nido', {
    date: date.iso,
    defaultCapacity: 4,
  });
  await page.goto(`/b/${business.slug}/services/${id}?date=${date.iso}`);
  await page.getByRole('button', { name: 'One more adult' }).click();
  await addPickUp(page);
  await expect(page.getByRole('form', { name: 'Book this transfer' })).toBeVisible();
  await staffBookTransfer(staffPage, organizationId, id, date.iso);
  await page.reload();
  await expect(page.getByText('This trip has too few seats to book online')).toBeVisible();
  await expect(page.getByRole('form', { name: 'Book this transfer' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Change the trip or seats' }).click();
  await expect(page.getByTestId('transfer-picker')).toBeVisible();
});

test('on a published website, every page of the booking keeps the business’s look', async ({
  page,
  staffPage,
}) => {
  const business = await createBusiness('Coral Vans');
  const organizationId = await asOwner(staffPage, business);
  await giveWebsitePlan(organizationId);
  const date = dateIn(3).iso;
  const id = await publishTransfer(staffPage, organizationId, 'Van to El Nido', { date });
  await publishWebsite(staffPage, organizationId, 'coral');
  const coral = 'rgb(190, 18, 60)';
  const serif = /Lora/;
  const ticketTime = page.getByTestId('ticket').getByText('08:00', { exact: true }).first();

  await page.goto(`/b/${business.slug}/services/${id}?date=${date}`);
  await expect(page.getByTestId('website')).toBeVisible();
  const next = page.getByTestId('ticket').getByRole('link', { name: 'Add your pick-up' });
  await expect(next).toHaveCSS('background-color', coral);
  await expect(page.getByRole('heading', { name: 'Who is going?' })).toHaveCSS(
    'font-family',
    serif,
  );
  await next.click();

  await expect(page.getByRole('button', { name: 'Book now' })).toHaveCSS('background-color', coral);
  await expect(ticketTime).toHaveCSS('font-family', serif);
  await placeField(page, 'Pick up in Puerto Princesa').fill('Bayside Inn');
  await page.getByLabel('Name', { exact: true }).fill('Ana Cruz');
  await page.getByLabel('Mobile number').fill('0917 123 4567');
  await page.getByRole('button', { name: 'Book now' }).click();

  await expect(page.getByTestId('booking-status')).toHaveText('Confirmed');
  await expect(page.getByTestId('website')).toBeVisible();
  await expect(ticketTime).toHaveCSS('font-family', serif);
  // The rose tint that goes with coral.
  await expect(page.getByTestId('booking-status-card')).toHaveCSS(
    'background-color',
    'rgb(255, 241, 242)',
  );
});
