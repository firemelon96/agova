import type { Page } from '@playwright/test';
import { createBusiness } from '../setup/business';
import {
  asOwner,
  bookTour,
  dateIn,
  openBooking,
  pickDay,
  publishRental,
  publishTour,
  rentOut,
} from './actions';
import { expect, test } from './fixtures';

/** A business with a tour and a rental, so New booking asks which. */
async function businessWithBoth(page: Page) {
  const organizationId = await asOwner(page, await createBusiness('Front Desk'));
  await publishTour(page, organizationId, 'Island hopping');
  await publishRental(page, organizationId, 'Kayak', 3);
  await page.goto(`/o/${organizationId}/bookings`);
  await page.getByRole('main').getByTestId('new-booking').click();
}

async function fillGuest(page: Page) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill('Ana Cruz');
  await dialog.getByLabel('Phone').fill('0917 123 4567');
  await dialog.getByLabel('Came from').click();
  await page.getByRole('option', { name: 'Walk-in' }).click();
}

test('staff add a tour booking', async ({ page }) => {
  await businessWithBoth(page);
  await page.getByTestId('new-booking-tours').click();
  const date = dateIn(3);
  const dialog = page.getByRole('dialog');
  const next = dialog.getByTestId('step-continue');

  await dialog.getByRole('radio', { name: /Island hopping/ }).check();
  await next.click();
  await dialog.getByRole('button', { name: /^Date/ }).click();
  await pickDay(page, date.iso);
  await expect(dialog.getByRole('radio', { name: /08:00/ })).toBeChecked();
  await next.click();
  await dialog.getByLabel('Adults').fill('2');
  await dialog.getByLabel('Children').fill('1');
  await fillGuest(page);
  await next.click();
  await expect(dialog.getByTestId('total')).toHaveText('₱3,750.00');
  await next.click();
  await expect(dialog.getByTestId('booking-review')).toContainText('Island hopping');
  await dialog.getByTestId('step-confirm').click();
  await dialog.getByRole('link', { name: 'Open booking' }).click();

  await expect(page.getByRole('heading', { name: 'Ana Cruz' })).toBeVisible();
  await expect(page.getByTestId('booking-status')).toHaveText('Confirmed');
  await expect(page.getByTestId('payment-status')).toHaveText('Unpaid');
});

test('staff add a rental booking, and cannot rent out more than is free', async ({ page }) => {
  await businessWithBoth(page);
  await page.getByTestId('new-booking-rentals').click();
  const dialog = page.getByRole('dialog');
  const next = dialog.getByTestId('step-continue');

  // Picking the rental goes on to the next step by itself.
  await dialog.getByRole('radio', { name: /Kayak/ }).click();
  await dialog.getByTestId('rental-date').click();
  await pickDay(page, dateIn(3).iso);
  await dialog.getByLabel('Pick-up time').click();
  await page.getByRole('option', { name: '09:00' }).click();
  await dialog.getByRole('button', { name: 'One more: items' }).click();
  await expect(dialog.getByTestId('rental-free')).toContainText('3 free for the whole time');
  await next.click();
  await fillGuest(page);
  await next.click();
  await expect(dialog.getByTestId('booking-review')).toContainText('Kayak');
  await dialog.getByTestId('step-confirm').click();
  await expect(dialog.getByRole('link', { name: 'Open booking' })).toBeVisible();

  // Two of the three are out: another two for the same time don't fit.
  await dialog.getByRole('button', { name: 'Add another' }).click();
  await dialog.getByRole('radio', { name: /Kayak/ }).click();
  await dialog.getByTestId('rental-date').click();
  await pickDay(page, dateIn(3).iso);
  await dialog.getByLabel('Pick-up time').click();
  await page.getByRole('option', { name: '09:00' }).click();
  await dialog.getByRole('button', { name: 'One more: items' }).click();
  await expect(dialog.getByTestId('rental-free')).toContainText('Only 1 free');
  await next.click();
  await expect(dialog.getByRole('alert')).toContainText('Only 1 free');
});

test('staff correct the guest and notes of a tour booking', async ({ page }) => {
  const organizationId = await asOwner(page, await createBusiness('Tour Desk'));
  const serviceId = await publishTour(page, organizationId, 'Island hopping');
  await bookTour(page, organizationId, serviceId, dateIn(3).iso);
  await openBooking(page, organizationId, 'Ben Santos');
  await page.getByRole('button', { name: 'Edit booking' }).click();

  const dialog = page.getByRole('dialog', { name: 'Edit booking' });
  await expect(dialog).toContainText('Island hopping');
  await dialog.getByLabel('Phone').fill('12');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog.getByLabel('Phone')).toHaveAttribute('aria-invalid', 'true');
  await dialog.getByLabel('Name', { exact: true }).fill('Bea Santos');
  await dialog.getByLabel('Phone').fill('0918 555 0142');
  await dialog.getByLabel('Notes').fill('Two vegetarians');
  await dialog.getByRole('button', { name: 'Save changes' }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Bea Santos' })).toBeVisible();
  await expect(page.getByText('Two vegetarians')).toBeVisible();
  await expect(page.getByTestId('booking-status')).toHaveText('Confirmed');
});

test('staff correct the guest and notes of a rental booking', async ({ page }) => {
  const organizationId = await asOwner(page, await createBusiness('Rental Desk'));
  const serviceId = await publishRental(page, organizationId, 'Scooter', 1);
  await rentOut(page, organizationId, serviceId, dateIn(3).iso);
  await page.goto(`/o/${organizationId}/bookings?view=list`);
  await page
    .getByRole('main')
    .getByRole('link', { name: /Ben Santos/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Edit booking' }).click();

  const dialog = page.getByRole('dialog', { name: 'Edit booking' });
  await expect(dialog).toContainText('Scooter · Ref.');
  await expect(dialog.getByLabel(/Pick up/)).toHaveCount(0);
  await dialog.getByLabel('Phone').fill('12');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog.getByLabel('Phone')).toHaveAttribute('aria-invalid', 'true');
  await dialog.getByLabel('Name', { exact: true }).fill('Bea Santos');
  await dialog.getByLabel('Phone').fill('0918 555 0142');
  await dialog.getByLabel('Notes').fill('Two helmets');
  await dialog.getByRole('button', { name: 'Save changes' }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Bea Santos' })).toBeVisible();
  await expect(page.getByText('Two helmets')).toBeVisible();
  await expect(page.getByTestId('booking-status')).toHaveText('Confirmed');
});

test('the Bookings filters come from the server with their text', async ({ page }) => {
  // Filled in only later, they wrapped to a second row and moved the list under a click.
  const organizationId = await asOwner(page, await createBusiness('Steady List'));
  const res = await page.request.get(`/o/${organizationId}/bookings?view=list`);
  const html = await res.text();
  expect(html).toMatch(/data-slot="select-value"[^>]*>All services</);
  expect(html).toMatch(/data-slot="select-value"[^>]*>Active \(pending, confirmed\)</);
});
