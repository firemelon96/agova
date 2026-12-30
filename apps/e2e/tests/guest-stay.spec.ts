import type { Page } from '@playwright/test';
import { createBusiness } from '../setup/business';
import { WEB_ORIGIN } from '../setup/settings';
import { asOwner, bookRoom, dateIn, openBooking, pickDay, publishRoom } from './actions';
import { expect, test } from './fixtures';
import { checkoutIdOf, connectPayMongo, sendWebhook, servePaymentPage } from './paymongo';

// Guests booking rooms and houses by the night on the hosted page (ADR-0022).

async function fillForm(page: Page) {
  await page.getByLabel('Name', { exact: true }).fill('Ana Cruz');
  await page.getByLabel('Mobile number').fill('0917 123 4567');
}

test('a guest books a room with a deposit, seeing when it is returned', async ({
  page,
  staffPage,
}) => {
  const business = await createBusiness('Garden Stays');
  const organizationId = await asOwner(staffPage, business);
  await connectPayMongo(staffPage, organizationId);
  const serviceId = await publishRoom(staffPage, organizationId, 'Garden room', 1, {
    depositPercent: 50,
    refundDays: 14,
  });
  // Someone stays from the fifth day: a guest can still leave that morning.
  await bookRoom(staffPage, organizationId, serviceId, {
    checkIn: dateIn(5).iso,
    checkOut: dateIn(6).iso,
    guest: 'Ben Santos',
  });
  await servePaymentPage(page);

  const hint = page.getByTestId('nights-hint');
  await page.goto(`/b/${business.slug}`);
  await page.getByRole('link', { name: 'See dates' }).click();
  await expect(page.getByRole('button', { name: 'Book this room' })).toBeDisabled();
  await pickDay(page, dateIn(5).iso);
  await expect(page.locator(`[data-day="${dateIn(5).iso}"] button`)).toHaveAccessibleName(
    /night taken, check-out only/,
  );
  await expect(hint).toContainText('is taken. Choose another check-in.');
  await pickDay(page, dateIn(3).iso);
  await expect(hint).toHaveText('Now choose the day you leave.');
  await pickDay(page, dateIn(6).iso);
  await expect(hint).toContainText('A night in between is taken.');
  await pickDay(page, dateIn(5).iso);
  await expect(page.getByTestId('stay-nights')).toHaveText('2 nights');
  await expect(page.getByTestId('total')).toHaveText('₱6,000.00');
  await page.getByRole('button', { name: 'One more: Adults' }).click();
  await expect(page.getByTestId('total')).toHaveText('₱7,000.00');
  await expect(page.getByTestId('deposit-now')).toHaveText(
    '₱3,500.00 deposit now, the rest at check-in',
  );
  await page.getByRole('button', { name: 'One more: Children' }).click();
  await expect(page.getByRole('alert').first()).toContainText('sleeps up to 3');
  await page.getByRole('button', { name: 'One fewer: Children' }).click();
  await page.getByRole('link', { name: 'Book this room' }).click();

  await expect(page.getByTestId('stay-summary')).toContainText('3 adults');
  await expect(page.getByTestId('refund-terms')).toContainText('is not returned if you cancel');
  // Back and forth keeps the nights.
  await page.getByRole('link', { name: 'Change nights or guests' }).click();
  await expect(page.getByTestId('total')).toHaveText('₱7,000.00');
  await page.getByRole('link', { name: 'Book this room' }).click();
  await fillForm(page);
  await page.getByRole('button', { name: 'Pay ₱3,500.00 deposit' }).click();
  await expect(page.getByRole('heading', { name: 'Pay PHP 3500.00' })).toBeVisible();
  const checkoutId = checkoutIdOf(page);
  await page.getByRole('link', { name: 'Pay', exact: true }).click();
  await expect(page.getByTestId('booking-status')).toHaveText('Confirming your deposit');
  expect(await sendWebhook(checkoutId)).toBe(200);
  await expect(page.getByTestId('booking-status')).toHaveText('Confirmed', { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: /^See you on \w+day, Ana$/ })).toBeVisible();
  await expect(page.getByTestId('stay-check-in')).toHaveText(`${dateIn(3).label} · from 14:00`);
  await expect(page.getByTestId('to-pay')).toContainText('₱3,500.00');

  // Staff are told what cancelling means for the deposit: check-in is less than 14 days away.
  await openBooking(staffPage, organizationId);
  await staffPage.getByRole('button', { name: 'Cancel booking' }).click();
  const dialog = staffPage.getByRole('dialog', { name: 'Cancel this booking?' });
  await expect(dialog.getByTestId('refund-due')).toContainText(
    'If the guest cancels, you keep it.',
  );
  await dialog.getByLabel('Reason').fill('Burst pipe');
  await dialog.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(staffPage.getByTestId('refund-due')).toContainText(
    'only if your business cancelled',
  );
  await page.reload();
  await expect(page.getByTestId('booking-status')).toHaveText('Cancelled');
  await expect(page.getByTestId('deposit-refund')).toContainText(
    'returned in full if Garden Stays',
  );
});

test('a room booked by one guest closes its house for the next', async ({ page, staffPage }) => {
  const business = await createBusiness('Palm Stays');
  const organizationId = await asOwner(staffPage, business);
  // An entire house is booked online only with a deposit.
  await connectPayMongo(staffPage, organizationId);
  const none = { depositPercent: null };
  const roomId = await publishRoom(staffPage, organizationId, 'Queen bedroom', 1, none);
  const houseId = await publishRoom(staffPage, organizationId, 'Palm House', 1, {
    depositPercent: 50,
    refundDays: 14,
    guestsPerRoom: 8,
    adultsIncluded: 6,
    details: {
      placeType: 'HOUSE',
      bedrooms: [],
      bathrooms: null,
      floorArea: null,
      amenities: [],
      otherAmenities: [],
      houseRules: { smoking: 'NO', pets: null, parties: null, quietHours: null, other: '' },
    },
  });
  const linked = await staffPage.request.post(
    `/api/v1/organizations/${organizationId}/services/${houseId}/house-rooms`,
    { data: { roomServiceId: roomId }, headers: { origin: WEB_ORIGIN } },
  );
  expect(linked.ok()).toBe(true);

  // Both guests choose the same nights before either has booked.
  const nights = `checkIn=${dateIn(3).iso}&checkOut=${dateIn(5).iso}&adults=2&children=0`;
  await page.goto(`/b/${business.slug}/services/${houseId}?${nights}`);
  await expect(page.getByText('No smoking')).toBeVisible();
  await expect(page.getByTestId('house-rooms')).toContainText('Queen bedroom');
  await page.getByRole('link', { name: 'Book this house' }).click();
  await fillForm(page);
  const other = await page.context().newPage();
  await other.goto(`/b/${business.slug}/book?stay=${roomId}&${nights}`);
  await fillForm(other);
  await other.getByRole('button', { name: 'Book now' }).click();
  await expect(other.getByTestId('booking-status')).toHaveText('Confirmed');
  await other.close();

  await page.getByRole('button', { name: /^Pay .* deposit$/ }).click();
  const form = page.getByRole('form', { name: 'Book this house' });
  await expect(form.getByRole('alert')).toContainText(/house/i);
  // The house's own page shows the nights taken, and the old choice cannot be booked.
  await page.getByRole('link', { name: 'Change nights or guests' }).click();
  await expect(page.getByTestId('nights-hint')).toContainText('has just been taken');
  await expect(page.getByRole('button', { name: 'Book this house' })).toBeDisabled();
});
