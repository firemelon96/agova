import type { Page } from '@playwright/test';
import { createBusiness } from '../setup/business';
import { asOwner, bookTour, dateIn, openBooking, pickDay, publishTour } from './actions';
import { expect, test } from './fixtures';

/** A business with a published tour, on New booking. */
async function newBooking(page: Page) {
  const organizationId = await asOwner(page, await createBusiness('Front Desk'));
  await publishTour(page, organizationId, 'Island hopping');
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
  await newBooking(page);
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

// A known fault on main, fixed on feat/rentals (d143ee0). `fail` expects it: once the fix is here, this
// test is reported, and `.fail` is to be removed.
test.fail('the Bookings filters come from the server with their text', async ({ page }) => {
  // Filled in only later, they wrapped to a second row and moved the list under a click.
  const organizationId = await asOwner(page, await createBusiness('Steady List'));
  const res = await page.request.get(`/o/${organizationId}/bookings?view=list`);
  const html = await res.text();
  expect(html).toMatch(/data-slot="select-value"[^>]*>All services</);
  expect(html).toMatch(/data-slot="select-value"[^>]*>Active \(pending, confirmed\)</);
});
