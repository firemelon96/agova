import { createBusiness } from '../setup/business';
import { WEB_ORIGIN } from '../setup/settings';
import { asOwner, dateIn, publishRental, rentOut } from './actions';
import { expect, test } from './fixtures';

test('a member of one business sees and changes nothing of another', async ({
  page,
  staffPage,
}) => {
  // Business B, with a guest's booking.
  const businessB = await createBusiness('Bravo Rentals');
  const b = await asOwner(staffPage, businessB);
  const serviceId = await publishRental(staffPage, b, 'Bravo scooter', 1);
  const bookingId = await rentOut(staffPage, b, serviceId, dateIn(3).iso);
  const a = await asOwner(page, await createBusiness('Alpha Tours'));

  const secrets = [
    'Bravo Rentals',
    'Bravo scooter',
    'Ben Santos',
    '765 4321',
    businessB.owner.email,
  ];
  // Its own owner does see them, so looking for them below means something.
  await staffPage.goto(`/o/${b}/bookings/${bookingId}`);
  await expect(staffPage.getByRole('heading', { name: 'Ben Santos' })).toBeVisible();
  for (const secret of secrets) expect(await staffPage.content()).toContain(secret);

  // B's pages, and B's booking and rental under A's own address.
  for (const path of [
    `/o/${b}`,
    `/o/${b}/bookings`,
    `/o/${b}/bookings?view=list`,
    `/o/${b}/bookings/new`,
    `/o/${b}/bookings/${bookingId}`,
    `/o/${b}/departures`,
    `/o/${b}/services`,
    `/o/${b}/services/new`,
    `/o/${b}/services/${serviceId}`,
    `/o/${b}/public-page`,
    `/o/${b}/website`,
    `/o/${b}/website/preview`,
    `/o/${b}/members`,
    `/o/${b}/payments`,
    `/o/${a}/bookings/${bookingId}`,
    `/o/${a}/services/${serviceId}`,
  ]) {
    await page.goto(path);
    await expect(page.getByText('This page could not be found.'), path).toBeVisible();
    const html = await page.content();
    for (const secret of secrets) expect(html, `${path} shows ${secret}`).not.toContain(secret);
  }

  // The API refuses the same person, whatever a page would have sent.
  const guest = { name: 'Mallory', phone: '0917 000 0000', email: null };
  for (const organization of [a, b]) {
    const booking = `/api/v1/organizations/${organization}/bookings/${bookingId}`;
    const headers = { origin: WEB_ORIGIN };
    const answers = [
      await page.request.get(booking),
      await page.request.patch(booking, { headers, data: { guest, sourceNote: '', notes: '' } }),
      await page.request.post(`${booking}/cancel`, { headers, data: { reason: 'Not mine' } }),
    ];
    expect(answers.map((res) => res.status())).toEqual([404, 404, 404]);
  }

  // Nothing changed for B.
  await staffPage.reload();
  await expect(staffPage.getByRole('heading', { name: 'Ben Santos' })).toBeVisible();
  await expect(staffPage.getByTestId('booking-status')).toHaveText('Confirmed');
});
