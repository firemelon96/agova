import type { Page } from '@playwright/test';
import { createBusiness } from '../setup/business';
import { asOwner, dateIn, openBooking, pickDay, publishRental, rentOut } from './actions';
import { expect, test } from './fixtures';

/** Picks a day's rental from 09:00 on the rental's page. */
async function pickPeriod(page: Page, iso: string) {
  await page.getByTestId('pickup-date').click();
  await pickDay(page, iso);
  await page.getByTestId('pickup-time').click();
  await page.getByRole('option', { name: '09:00' }).click();
}

async function fillForm(page: Page) {
  await page.getByLabel('Name', { exact: true }).fill('Ana Cruz');
  await page.getByLabel('Mobile number').fill('0917 123 4567');
}

test('a guest rents the last item, and those dates are then refused', async ({
  page,
  staffPage,
}) => {
  const business = await createBusiness('Guest Rentals');
  const organizationId = await asOwner(staffPage, business);
  const serviceId = await publishRental(staffPage, organizationId, 'Scooter', 1);
  const [from, middle, back] = [dateIn(3), dateIn(4), dateIn(5)];
  const rentalPage = `/b/${business.slug}/services/${serviceId}`;
  const free = page.getByTestId('rental-free');

  await page.goto(rentalPage);
  await pickPeriod(page, from.iso);
  await page.getByTestId('rental-length').click();
  await page.getByRole('option', { name: '2 days', exact: true }).click();
  await expect(free).toHaveText('1 free for your dates.');
  await expect(page.getByTestId('rental-return')).toContainText(back.label);
  await expect(page.getByTestId('total')).toHaveText('₱1,000.00');
  await page.getByRole('link', { name: 'Book', exact: true }).click();

  await expect(page.getByRole('form', { name: 'Book this rental' })).toBeVisible();
  await fillForm(page);
  await page.getByRole('button', { name: 'Book now' }).click();
  await expect(page.getByTestId('booking-status')).toHaveText('Confirmed');
  await expect(page.getByTestId('rental-pickup')).toHaveText(`${from.label}, 09:00`);
  await expect(page.getByTestId('rental-return')).toHaveText(`${back.label}, 09:00 (2 days)`);

  // A day inside the period is refused; from the return on, the item is free again.
  await page.goto(rentalPage);
  await pickPeriod(page, middle.iso);
  await expect(free).toContainText('None free for your dates.');
  await expect(page.getByRole('button', { name: 'Book', exact: true })).toBeDisabled();
  await page.getByTestId('pickup-date').click();
  await pickDay(page, back.iso);
  await expect(free).toHaveText('1 free for your dates.');

  await openBooking(staffPage, organizationId);
  await expect(staffPage.getByTestId('booking-status')).toHaveText('Confirmed');
});

test('an item taken while the guest fills in the form is not booked twice', async ({
  page,
  staffPage,
}) => {
  const business = await createBusiness('Busy Rentals');
  const organizationId = await asOwner(staffPage, business);
  const serviceId = await publishRental(staffPage, organizationId, 'Scooter', 1);
  const { iso } = dateIn(3);

  await page.goto(`/b/${business.slug}/services/${serviceId}`);
  await pickPeriod(page, iso);
  await page.getByRole('link', { name: 'Book', exact: true }).click();
  await fillForm(page);
  await rentOut(staffPage, organizationId, serviceId, iso);

  await page.getByRole('button', { name: 'Book now' }).click();
  const form = page.getByRole('form', { name: 'Book this rental' });
  await expect(form.getByRole('alert')).toContainText(/free/i);
  await expect(page).toHaveURL(/\/book\?/);
});
