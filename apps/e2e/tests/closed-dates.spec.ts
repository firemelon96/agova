import { createBusiness } from '../setup/business';
import { asOwner, dateIn, publishTour } from './actions';
import { expect, test } from './fixtures';

test('only a closed date is marked: cancelling leaves the calendar as it was', async ({ page }) => {
  const organizationId = await asOwner(page, await createBusiness('Closing Tours'));
  const serviceId = await publishTour(page, organizationId, 'Island hopping');
  await page.goto(`/o/${organizationId}/services/${serviceId}`);

  const day = page.locator(`td[data-day="${dateIn(3).iso}"]:not([data-outside])`);
  const marked = page.locator('td[data-selected="true"]');
  const dialog = page.getByRole('dialog');
  const pick = () => day.getByRole('button').click();
  await expect(marked).toHaveCount(0);

  // Not closed after all, by the button and by Escape.
  await pick();
  await expect(dialog).toContainText('Close this date?');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(marked).toHaveCount(0);
  await pick();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(marked).toHaveCount(0);

  // Closed: marked and listed.
  await pick();
  await dialog.getByLabel('Note for staff (optional)').fill('Typhoon');
  await dialog.getByRole('button', { name: 'Close date' }).click();
  await expect(page.getByTestId('closed-dates')).toContainText('Typhoon');
  await expect(day).toHaveAttribute('data-selected', 'true');

  // Not opened again after all: still marked. Then opened: not marked.
  await pick();
  await expect(dialog).toContainText('Open this date again?');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(day).toHaveAttribute('data-selected', 'true');
  await pick();
  await dialog.getByRole('button', { name: 'Open date' }).click();
  await expect(page.getByText('None: open every day the tour runs.')).toBeVisible();
  await expect(marked).toHaveCount(0);
});
