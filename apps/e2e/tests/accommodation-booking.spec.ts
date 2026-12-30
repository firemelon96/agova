import type { Locator, Page } from '@playwright/test';
import { createBusiness } from '../setup/business';
import { asOwner, bookRoom, dateIn, pickDay, publishRoom, publishTour } from './actions';
import { expect, test } from './fixtures';

// Staff booking rooms by the night, closed nights and rooms out of use (ADR-0022).

const HOUSE_DETAILS = {
  placeType: 'HOUSE',
  bedrooms: [],
  bathrooms: null,
  floorArea: null,
  amenities: [],
  otherAmenities: [],
  houseRules: { smoking: null, pets: null, parties: null, quietHours: null, other: '' },
};

/**
 * New booking from Bookings for the listing called `name`, with its nights picked: `from` and `to`
 * days from today. A listing's own page has no such button.
 */
async function startStay(
  page: Page,
  organizationId: string,
  name: string,
  from: number,
  to: number,
): Promise<Locator> {
  await page.goto(`/o/${organizationId}/bookings`);
  await page.getByRole('main').getByRole('button', { name: 'New booking' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New booking: accommodation' });
  await dialog.getByRole('radio', { name }).click();
  await dialog.getByRole('button', { name: /^Check-in/ }).click();
  await pickDay(page, dateIn(from).iso);
  await dialog.getByRole('button', { name: /^Check-out/ }).click();
  await pickDay(page, dateIn(to).iso);
  return dialog;
}

test('staff book a room by the night, and the last one can’t be booked again', async ({ page }) => {
  const organizationId = await asOwner(page, await createBusiness('Night Stays'));
  const serviceId = await publishRoom(page, organizationId, 'Garden room', 1);
  await page.goto(`/o/${organizationId}/services/${serviceId}`);
  await expect(page.getByTestId('service-name')).toHaveText('Garden room');
  await expect(page.getByRole('button', { name: 'New booking' })).toHaveCount(0);

  const dialog = await startStay(page, organizationId, 'Garden room', 3, 5);
  await expect(dialog.getByTestId('stay-free')).toContainText('1 room is free for all 2 nights');
  await expect(dialog.getByTestId('stay-nights')).toHaveText('By 11:00 · 2 nights');
  await dialog.getByRole('button', { name: 'One more: adults' }).click();
  await dialog.getByRole('button', { name: 'One more: adults' }).click();
  await expect(dialog.getByTestId('stay-total')).toHaveText('₱7,000');
  await dialog.getByTestId('step-continue').click();
  await dialog.getByLabel('Name').fill('Grace Lim');
  await dialog.getByLabel('Phone').fill('0918 765 4321');
  await dialog.getByLabel('Came from').click();
  await page.getByRole('option', { name: 'Walk-in' }).click();
  await dialog.getByTestId('step-continue').click();
  await expect(dialog).toContainText('Grace Lim');
  await dialog.getByTestId('step-confirm').click();
  await expect(dialog.getByTestId('step-heading')).toHaveText('Booking added');
  await dialog.getByRole('link', { name: 'Open booking' }).click();

  await expect(page.getByRole('heading', { name: 'Grace Lim' })).toBeVisible();
  await expect(page.getByTestId('booking-status')).toHaveText('Confirmed');
  await expect(page.getByTestId('price-by-night')).toContainText('₱7,000');

  // The guest leaves on the fifth day: that night is free, the one before is not.
  const next = await startStay(page, organizationId, 'Garden room', 4, 6);
  await expect(next.getByTestId('stay-free')).toContainText('No room is free for all 2 nights');
  await next.getByTestId('step-continue').click();
  await expect(next.getByRole('alert')).toContainText('No room is free');
  await next.getByRole('button', { name: /^Check-in/ }).click();
  await pickDay(page, dateIn(5).iso);
  await expect(next.getByTestId('stay-free')).toContainText('1 room is free for this night');
});

test('closed nights and rooms out of use can’t be booked', async ({ page }) => {
  const organizationId = await asOwner(page, await createBusiness('Quiet Stays'));
  const serviceId = await publishRoom(page, organizationId, 'Garden room', 2);
  await page.goto(`/o/${organizationId}/services/${serviceId}`);

  const closed = page.getByTestId('closed-nights');
  await closed.getByRole('button', { name: 'Close nights' }).click();
  const close = page.getByRole('dialog', { name: 'Close nights' });
  await close.getByRole('button', { name: /^First night/ }).click();
  await pickDay(page, dateIn(3).iso);
  await close.getByRole('button', { name: /^Last night/ }).click();
  await pickDay(page, dateIn(4).iso);
  await close.getByLabel('Note (optional)').fill('Family visit');
  await close.getByRole('button', { name: 'Close nights' }).click();
  await expect(close).toHaveCount(0);
  await expect(closed.getByRole('listitem')).toHaveCount(2);
  await expect(closed).toContainText('Family visit');

  let dialog = await startStay(page, organizationId, 'Garden room', 2, 5);
  await expect(dialog.getByTestId('stay-free')).toContainText(
    /Closed on the night of .* and 1 more/,
  );
  await dialog.getByRole('button', { name: 'Close' }).first().click();
  await page.goto(`/o/${organizationId}/services/${serviceId}`);
  for (const left of [1, 0]) {
    await closed
      .getByRole('button', { name: /^Open again/ })
      .first()
      .click();
    await expect(closed.getByRole('listitem')).toHaveCount(left);
  }

  const out = page.getByTestId('out-of-use');
  await out.getByRole('button', { name: 'Take out of use' }).click();
  const take = page.getByRole('dialog', { name: 'Take rooms out of use' });
  await take.getByRole('button', { name: /^First night/ }).click();
  await pickDay(page, dateIn(3).iso);
  await take.getByLabel('Note (optional)').fill('Sold on another site');
  await take.getByRole('button', { name: 'Take 1 out of use' }).click();
  await expect(take).toHaveCount(0);
  await expect(out).toContainText('Sold on another site');

  dialog = await startStay(page, organizationId, 'Garden room', 2, 5);
  await expect(dialog.getByTestId('stay-free')).toContainText('1 room is free for all 3 nights');
  await page.goto(`/o/${organizationId}/services/${serviceId}`);
  await out.getByRole('button', { name: /^Remove/ }).click();
  await expect(out.getByRole('listitem')).toHaveCount(0);
});

test('Bookings shows the rooms by week, month, day and list, beside the tours', async ({
  page,
}) => {
  const organizationId = await asOwner(page, await createBusiness('Busy Stays'));
  await publishTour(page, organizationId, 'Island tour');
  const serviceId = await publishRoom(page, organizationId, 'Garden room', 2);
  const [from, to] = [dateIn(7).iso, dateIn(9).iso];
  await bookRoom(page, organizationId, serviceId, {
    checkIn: from,
    checkOut: to,
    guest: 'Mia Tan',
  });
  await bookRoom(page, organizationId, serviceId, {
    checkIn: to,
    checkOut: dateIn(10).iso,
    guest: 'Leo Cruz',
  });

  const bookings = `/o/${organizationId}/bookings`;
  await page.goto(`${bookings}?view=week&date=${from}&type=accommodation`);
  const week = page.getByTestId('week-accommodation');
  await expect(week.getByTestId('stay-bar').filter({ hasText: 'Mia Tan' })).toBeVisible();
  await expect(
    week.getByTestId('stay-free-cell').filter({ hasText: '1 free' }).first(),
  ).toBeVisible();

  // The day one leaves and the other arrives.
  await page.goto(`${bookings}?view=month&month=${to.slice(0, 7)}`);
  const day = page.getByTestId('calendar-day').filter({ hasText: '1/2 rooms' });
  await expect(day.first()).toBeVisible();
  await page.goto(`${bookings}?view=month&month=${to.slice(0, 7)}&type=accommodation`);
  const label = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(to));
  await page.getByRole('button', { name: new RegExp(`^${label}`) }).click();
  const sheet = page.getByTestId('day-accommodation');
  await expect(sheet.getByRole('link', { name: /Mia Tan/ })).toContainText('Leaves');
  await expect(sheet.getByRole('link', { name: /Leo Cruz/ })).toContainText('Arrives');

  await page.goto(`${bookings}?view=list&type=accommodation`);
  await expect(page.getByTestId('bookings-row')).toHaveCount(2);
  await page.goto(`/o/${organizationId}`);
  await expect(page.getByTestId('kpi-upcoming')).toBeVisible();
  await expect(page.getByRole('row', { name: /Mia Tan/ })).toContainText('2 nights');
  await page.getByTestId('new-booking').click();
  await expect(page.getByTestId('new-booking-accommodation')).toBeVisible();
});

test('an entire house and its rooms are never sold for the same night', async ({ page }) => {
  const organizationId = await asOwner(page, await createBusiness('House Stays'));
  await publishRoom(page, organizationId, 'Queen room', 1);
  const familyId = await publishRoom(page, organizationId, 'Family room', 1);
  const houseId = await publishRoom(page, organizationId, 'Palm House', 1, {
    guestsPerRoom: 8,
    adultsIncluded: 6,
    nightlyPrice: 900_000,
    details: HOUSE_DETAILS,
  });

  // The house is made of the two rooms.
  await page.goto(`/o/${organizationId}/services/${houseId}`);
  const rooms = page.getByTestId('house-rooms');
  for (const name of ['Queen room', 'Family room']) {
    await rooms.getByRole('button', { name: 'Add a room' }).click();
    const add = page.getByRole('dialog', { name: 'Add a room' });
    await add.getByLabel('Room').click();
    await page.getByRole('option', { name }).click();
    await add.getByRole('button', { name: 'Add room' }).click();
    await expect(add).toHaveCount(0);
    await expect(rooms.getByRole('listitem').filter({ hasText: name })).toBeVisible();
  }
  await expect(page.getByText('Rented whole, or by the room.')).toBeVisible();
  await expect(page.getByTestId('out-of-use')).toHaveCount(0);

  // One room booked closes the house, and not the other room.
  const [from, to] = [dateIn(3).iso, dateIn(4).iso];
  await bookRoom(page, organizationId, familyId, {
    checkIn: from,
    checkOut: to,
    guest: 'Ana Reyes',
  });
  let dialog = await startStay(page, organizationId, 'Palm House', 3, 5);
  await expect(dialog.getByTestId('stay-free')).toContainText(
    'The house is not free for all 2 nights',
  );
  await dialog.getByRole('button', { name: /^Check-in/ }).click();
  await pickDay(page, dateIn(4).iso);
  await expect(dialog.getByTestId('stay-free')).toContainText('The house is free for');
  await dialog.getByRole('button', { name: 'Close' }).first().click();

  // The house booked closes its rooms.
  await bookRoom(page, organizationId, houseId, {
    checkIn: to,
    checkOut: dateIn(6).iso,
    guest: 'Mark Santos',
  });
  await page.goto(`/o/${organizationId}/services/${houseId}`);
  await rooms.getByRole('link', { name: 'Open Family room' }).click();
  await expect(page.getByTestId('room-of-house')).toContainText('Part of Palm House');
  dialog = await startStay(page, organizationId, 'Family room', 4, 5);
  await expect(dialog.getByTestId('stay-free')).toContainText('No room is free for this night');
  await dialog.getByRole('button', { name: 'Close' }).first().click();

  // Its rooms can't change meanwhile.
  await page.goto(`/o/${organizationId}/services/${houseId}`);
  await rooms.getByRole('button', { name: 'Remove Queen room' }).click();
  const remove = page.getByRole('dialog', { name: /^Remove Queen room/ });
  await remove.getByRole('button', { name: 'Remove room' }).click();
  await expect(remove).toContainText('The house has a booking not over yet');

  // The week shows the house's stay on the house and on its rooms.
  await page.goto(`/o/${organizationId}/bookings?view=week&date=${to}&type=accommodation`);
  const week = page.getByTestId('week-accommodation');
  await expect(week.getByTestId('stay-bar').filter({ hasText: 'Mark Santos' })).toHaveCount(3);
});
