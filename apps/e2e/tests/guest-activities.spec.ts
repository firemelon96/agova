import { createBusiness } from '../setup/business';
import { asOwner, publishTour } from './actions';
import { expect, test } from './fixtures';

test('guests see what a trip is and filter by activity', async ({ page, browser }) => {
  const business = await createBusiness('Activity Tours');
  const organizationId = await asOwner(page, business);
  const dive = await publishTour(page, organizationId, 'Fun dives');
  await publishTour(page, organizationId, 'Lagoon tour', { activity: 'ISLAND_HOPPING' });
  await publishTour(page, organizationId, 'City walk');

  const guest = await browser.newPage();
  const cards = guest.getByTestId('trip-card');
  const filter = guest.getByTestId('trip-filter');

  // One activity gives nothing to choose between.
  await guest.goto(`/b/${business.slug}`);
  await expect(cards).toHaveCount(3);
  await expect(filter).toHaveCount(0);

  // The owner says what the trip is, on its page.
  await page.goto(`/o/${organizationId}/services/${dive}`);
  await page.getByRole('combobox', { name: 'Activity' }).click();
  await page.getByRole('option', { name: 'Diving', exact: true }).click();
  await page.getByRole('button', { name: 'Add fact' }).click();
  await page.getByLabel('Fact 1', { exact: true }).fill('Open Water licence needed');
  await page.getByRole('button', { name: 'Add fact' }).click();
  await page.getByLabel('Fact 2', { exact: true }).fill('3 dives');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes saved')).toBeVisible();

  await guest.goto(`/b/${business.slug}`);
  await filter.getByRole('button', { name: 'Diving' }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('Fun dives');
  await expect(cards).toContainText('Open Water licence needed · 3 dives');
  await filter.getByRole('button', { name: 'All' }).click();
  await expect(cards).toHaveCount(3);

  await cards.filter({ hasText: 'Fun dives' }).getByRole('link', { name: 'See dates' }).click();
  await expect(guest.getByTestId('trip-activity')).toHaveText('Diving');
  await expect(guest.getByRole('heading', { name: 'Good to know' })).toBeVisible();
  await expect(guest.getByTestId('key-facts').getByRole('listitem')).toHaveText([
    'Open Water licence needed',
    '3 dives',
  ]);

  // The widget opens over the business's own site, and stays as it was.
  await guest.goto(`/embed/b/${business.slug}/services/${dive}`);
  await expect(guest.getByRole('heading', { name: 'Fun dives' })).toBeVisible();
  await expect(guest.getByTestId('trip-activity')).toHaveCount(0);
  await expect(guest.getByTestId('key-facts')).toHaveCount(0);
  await guest.close();
});
