import { createBusiness } from '../setup/business';
import { asOwner, dateIn, publishTour } from './actions';
import { expect, test } from './fixtures';

test('a guest books a tour, and the business sees it and cancels it', async ({
  page,
  staffPage,
}) => {
  const business = await createBusiness('Guest Tours');
  const organizationId = await asOwner(staffPage, business);
  const serviceId = await publishTour(staffPage, organizationId, 'Island hopping');
  const date = dateIn(3);
  const tourPage = `/b/${business.slug}/services/${serviceId}?date=${date.iso}`;
  const departures = page.getByTestId('public-departures');

  // From the booking page to the tour, a date and its start time.
  await page.goto(`/b/${business.slug}`);
  await page.getByTestId('trip-card').getByRole('link').first().click();
  await expect(page.getByRole('heading', { name: 'Island hopping' })).toBeVisible();
  await page.getByRole('link', { name: `${date.label}, open` }).click();
  await expect(page.getByRole('heading', { name: date.label })).toBeVisible();
  await expect(departures).toContainText('10 seats left');
  await departures.getByRole('link', { name: `Island hopping on ${date.label}` }).click();

  // Without a name or number nothing is booked, and the form says what is missing.
  const book = page.getByRole('button', { name: 'Book now' });
  await book.click();
  await expect(page.getByLabel('Full name')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Mobile number')).toHaveAttribute('aria-invalid', 'true');

  // One adult to start with: two adults and a child.
  await page.getByRole('button', { name: 'One more adult' }).click();
  await page.getByRole('button', { name: 'One more child' }).click();
  await expect(page.getByTestId('total')).toHaveText('₱3,750.00');
  await page.getByLabel('Full name').fill('Ana Cruz');
  await page.getByLabel('Mobile number').fill('0917 123 4567');
  await book.click();

  await expect(page.getByTestId('booking-status')).toHaveText('Confirmed');
  await expect(page.getByRole('heading', { name: 'You’re booked, Ana' })).toBeVisible();
  const reference = await page.getByTestId('reference').innerText();
  const bookingLink = page.url();
  await page.goto(tourPage);
  await expect(departures).toContainText('7 seats left');

  // The business finds it in its bookings and cancels it.
  await staffPage.goto(`/o/${organizationId}/bookings?view=list`);
  await staffPage
    .getByRole('main')
    .getByRole('link', { name: /Ana Cruz/ })
    .first()
    .click();
  await expect(staffPage.getByRole('heading', { name: 'Ana Cruz' })).toBeVisible();
  await expect(staffPage.getByText(reference).first()).toBeVisible();
  await expect(staffPage.getByTestId('booking-status')).toHaveText('Confirmed');
  await staffPage.getByRole('button', { name: 'Cancel booking' }).click();
  const dialog = staffPage.getByRole('dialog');
  await expect(dialog).toContainText('3 seats go back on sale');
  await dialog.getByLabel('Reason').fill('Rough sea');
  await dialog.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(staffPage.getByTestId('booking-status')).toHaveText('Cancelled');

  // The guest's link says so, and the seats can be booked again.
  await page.goto(bookingLink);
  await expect(page.getByTestId('booking-status')).toHaveText('Cancelled');
  await page.goto(tourPage);
  await expect(departures).toContainText('10 seats left');
});
