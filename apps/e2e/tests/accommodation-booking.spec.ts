import type { Locator, Page } from '@playwright/test';
import { createBusiness } from '../setup/business';
import { asOwner, dateIn, pickDay, publishRoom } from './actions';
import { expect, test } from './fixtures';

// Staff booking rooms by the night, closed nights and rooms out of use (ADR-0022).

/** New booking on the listing's page, with its nights picked: `from` and `to` days from today. */
async function startStay(page: Page, from: number, to: number): Promise<Locator> {
  await page.getByRole('main').getByRole('button', { name: 'New booking' }).click();
  const dialog = page.getByRole('dialog', { name: 'New booking: accommodation' });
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

  const dialog = await startStay(page, 3, 5);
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
  await page.goto(`/o/${organizationId}/services/${serviceId}`);
  const next = await startStay(page, 4, 6);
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

  let dialog = await startStay(page, 2, 5);
  await expect(dialog.getByTestId('stay-free')).toContainText(
    /Closed on the night of .* and 1 more/,
  );
  await dialog.getByRole('button', { name: 'Close' }).first().click();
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

  dialog = await startStay(page, 2, 5);
  await expect(dialog.getByTestId('stay-free')).toContainText('1 room is free for all 3 nights');
  await dialog.getByRole('button', { name: 'Close' }).first().click();

  await out.getByRole('button', { name: /^Remove/ }).click();
  await expect(out.getByRole('listitem')).toHaveCount(0);
});
