import { createBusiness } from '../setup/business';
import { asOwner, dateIn, pickDay } from './actions';
import { expect, test } from './fixtures';

// Setting up accommodation (ADR-0022): the New accommodation drawer, then the listing's page.

test('an owner lists a room, then adds its beds, amenities and a season price', async ({
  page,
}) => {
  const organizationId = await asOwner(page, await createBusiness('Garden Stays'));
  await page.goto(`/o/${organizationId}/services`);
  await page.getByTestId('new-service').click();
  await page.getByTestId('new-service-accommodation').click();
  const drawer = page.getByRole('dialog');
  await drawer.getByLabel('Name').fill('Garden room');
  await drawer.getByLabel('Rooms like this').fill('2');
  await drawer.getByLabel('Per night').fill('3,000');
  await drawer.getByLabel('Adults included').fill('2');
  await drawer.getByLabel('Most guests').fill('3');
  await drawer.getByLabel('Fee per extra adult').fill('500');
  await expect(drawer).toContainText('3 adults pay ₱3,000 + ₱500 = ₱3,500 a night');
  await drawer.getByRole('button', { name: 'Create accommodation' }).click();
  await expect(drawer).toContainText('Enter the address.');
  await drawer.getByLabel('Address').fill('Corong-Corong, El Nido');
  await drawer.getByRole('button', { name: 'Create accommodation' }).click();

  await expect(page.getByTestId('service-name')).toHaveText('Garden room');
  await expect(page.getByTestId('service-status')).toHaveText('Draft');
  await expect(page.getByText('2 rooms, booked by the night.')).toBeVisible();

  await page.getByRole('button', { name: 'Add a bedroom' }).click();
  const bedroom = page.getByRole('dialog');
  await bedroom.getByRole('button', { name: 'Done' }).click();
  await expect(bedroom).toContainText('Add a bed.');
  await bedroom.getByLabel('Queen beds').fill('1');
  await bedroom.getByLabel('Own bathroom').click();
  await bedroom.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByTestId('bedrooms-summary')).toHaveText('1 bedroom · 1 bed');
  await page.getByLabel('Wi-Fi').click();
  await page.getByLabel('Pets').click();
  await page.getByRole('option', { name: 'Ask first' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes saved')).toBeVisible();

  const seasons = page.getByTestId('season-prices');
  await seasons.getByRole('button', { name: 'Add a season' }).click();
  const dialog = page.getByRole('dialog', { name: 'Season price' });
  await dialog.getByLabel('Name').fill('Holy Week');
  await dialog.getByRole('button', { name: /^First night/ }).click();
  await pickDay(page, dateIn(3).iso);
  await dialog.getByRole('button', { name: /^Last night/ }).click();
  await pickDay(page, dateIn(5).iso);
  await dialog.getByLabel('Price per night (PHP)').fill('4,000');
  await expect(dialog).toContainText('3 nights at ₱4,000 instead of ₱3,000.');
  await dialog.getByRole('button', { name: 'Save season' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(seasons).toContainText('3 nights');
  await expect(seasons).toContainText('₱4,000 a night');

  // It is all there when the page is opened again.
  await page.reload();
  await expect(page.getByTestId('bedrooms-summary')).toHaveText('1 bedroom · 1 bed');
  await expect(page.getByLabel('Wi-Fi')).toBeChecked();
  await expect(page.getByLabel('Pets')).toHaveText('Ask first');

  await seasons.getByRole('button', { name: 'Remove Holy Week' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove season' }).click();
  await expect(seasons).toContainText('None yet.');

  await page.goto(`/o/${organizationId}/services`);
  await expect(page.getByTestId('services-row')).toContainText('2 rooms');
});
