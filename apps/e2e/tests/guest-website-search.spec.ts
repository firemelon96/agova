import { createBusiness, setPlan } from '../setup/business';
import { asOwner, dateIn, publishTour, publishWebsite } from './actions';
import { expect, test } from './fixtures';

test('a guest picks a day and a group at the top of the website', async ({ page }) => {
  const business = await createBusiness('Search Tours');
  const organizationId = await asOwner(page, business);
  await setPlan(organizationId, 'website');
  await publishWebsite(page, organizationId, 'Boat tours in El Nido');

  // Nothing to book yet, so nothing to search.
  const search = page.getByTestId('trip-search');
  await page.goto(`/b/${business.slug}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Boat tours in El Nido');
  await expect(search).toHaveCount(0);

  await publishTour(page, organizationId, 'Tour A', { activity: 'ISLAND_HOPPING' });
  await page.goto(`/b/${business.slug}`);
  await expect(page.getByTestId('website-cover')).toContainText('Book online and pay on the day.');
  const day = (days: number) => search.getByRole('button', { name: dateIn(days).label });
  await expect(day(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(search.getByRole('button', { name: 'Earlier days' })).toBeDisabled();
  await day(3).click();
  await expect(day(3)).toHaveAttribute('aria-pressed', 'true');
  await expect(day(1)).toHaveAttribute('aria-pressed', 'false');

  await expect(search.getByRole('status')).toHaveText('2');
  await search.getByRole('button', { name: 'More adults' }).click();
  await expect(search.getByRole('status')).toHaveText('3');

  // The chosen day is kept while looking at later ones.
  await search.getByRole('button', { name: 'Later days' }).click();
  await expect(day(7)).toBeVisible();
  await expect(day(3)).toHaveCount(0);
  await search.getByRole('link', { name: /^See tours for / }).click();
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeInViewport();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
