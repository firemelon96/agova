import type { Page } from '@playwright/test';
import { acceptInvitation } from '../setup/accounts';
import { createBusiness, visitorAddress } from '../setup/business';
import { WEB_ORIGIN } from '../setup/settings';
import { asOwner, dateIn, pickDay, publishRental, rentOut, signIn } from './actions';
import { expect, test } from './fixtures';

// Rental items out of use, such as for a repair (ADR-0021 decisions 13 to 19).

/** Adds a member of staff, who sets a password from the invitation and signs in. */
async function asStaff(owner: Page, page: Page, organizationId: string, email: string) {
  const res = await owner.request.post(`/api/v1/organizations/${organizationId}/members`, {
    data: { name: 'Joy Ramos', email, role: 'STAFF' },
    headers: { origin: WEB_ORIGIN },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const password = 'a made-up staff password';
  await acceptInvitation(email, password, visitorAddress());
  await signIn(page, { email, password });
  await expect(page).toHaveURL(/\/o\/[0-9a-f-]{36}$/);
}

test('staff take an item out of use, guests can’t book it, and it goes back in use', async ({
  page,
  staffPage,
  browser,
}) => {
  const business = await createBusiness('Repair Rentals');
  const organizationId = await asOwner(page, business);
  const serviceId = await publishRental(page, organizationId, 'Scooter', 1);
  await asStaff(page, staffPage, organizationId, `staff-${business.slug}@example.test`);

  await staffPage.goto(`/o/${organizationId}/services/${serviceId}`);
  const card = staffPage.getByTestId('out-of-use');
  await expect(card).toContainText('None out of use now.');
  await card.getByRole('button', { name: 'Take out of use' }).click();
  const dialog = staffPage.getByRole('dialog');
  await dialog.getByLabel('Note (optional)').fill('Flat tyre');
  await dialog.getByRole('button', { name: 'Take 1 out of use' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card.getByTestId('out-of-use-now')).toHaveText(
    '1 of 1 out of use now. None can be rented.',
  );
  await expect(card).toContainText('Flat tyre');

  // A guest finds none free, and isn't told why.
  const guestContext = await browser.newContext({
    extraHTTPHeaders: { 'x-forwarded-for': visitorAddress() },
  });
  const guest = await guestContext.newPage();
  const free = guest.getByTestId('rental-free');
  const pickPeriod = async () => {
    await guest.goto(`/b/${business.slug}/services/${serviceId}`);
    await guest.getByTestId('pickup-date').click();
    await pickDay(guest, dateIn(3).iso);
    await guest.getByTestId('pickup-time').click();
    await guest.getByRole('option', { name: '09:00' }).click();
  };
  await pickPeriod();
  await expect(free).toContainText('None free for your dates.');
  expect(await guest.content()).not.toContain('Flat tyre');

  await card.getByRole('button', { name: /^Back in use/ }).click();
  await expect(card).toContainText('None out of use now.');
  await pickPeriod();
  await expect(free).toHaveText('1 free for your dates.');
  await guestContext.close();
});

test('bookings in the way are listed and kept, and Bookings shows what is out', async ({
  page,
}) => {
  const organizationId = await asOwner(page, await createBusiness('Busy Repairs'));
  const serviceId = await publishRental(page, organizationId, 'Scooter', 2);
  const bookingId = await rentOut(page, organizationId, serviceId, dateIn(4).iso);

  await page.goto(`/o/${organizationId}/services/${serviceId}`);
  const card = page.getByTestId('out-of-use');
  await card.getByRole('button', { name: 'Take out of use' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('How many').fill('2');
  await dialog.getByRole('button', { name: 'Take 2 out of use' }).click();
  const clash = dialog.getByTestId('outage-clash');
  await expect(clash).toContainText('Only 1 item is free from');
  await expect(clash).toContainText('Ben Santos');
  await expect(clash.getByRole('link', { name: /Ben Santos/ })).toHaveAttribute(
    'href',
    `/o/${organizationId}/bookings/${bookingId}`,
  );

  // Stopping the day before the booking works.
  await clash.getByRole('button', { name: /the last day out$/ }).click();
  await expect(dialog.getByRole('button', { name: /^Last day out/ })).toContainText(
    dateIn(3).label,
  );
  await dialog.getByRole('button', { name: 'Take 2 out of use' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toContainText('2 of 2 out of use now.');

  await page.goto(`/o/${organizationId}/bookings?view=week&type=rentals`);
  await expect(page.getByTestId('outage-bar')).toContainText('Out of use × 2');
  await page
    .getByRole('button', { name: /^Scooter, .*0 free, 2 out of use/ })
    .first()
    .click();
  await expect(page.getByTestId('day-outage')).toContainText('Out of use × 2');

  await page.goto(`/o/${organizationId}/bookings/${bookingId}`);
  await expect(page.getByTestId('booking-status')).toHaveText('Confirmed');
});
