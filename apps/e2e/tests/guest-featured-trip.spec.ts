import { createBusiness, setPlan } from '../setup/business';
import { asOwner, publishTour, publishWebsite } from './actions';
import { expect, test } from './fixtures';

test('an owner features a trip, and guests see it first', async ({ page, browser }) => {
  const business = await createBusiness('Featured Tours');
  const organizationId = await asOwner(page, business);
  const first = await publishTour(page, organizationId, 'Island hopping');
  const second = await publishTour(page, organizationId, 'Scuba diving');
  const services = `/o/${organizationId}/services`;

  // Nothing is featured yet, so there is nothing to ask.
  await page.goto(`${services}/${first}`);
  await page.getByRole('button', { name: 'Feature this trip' }).click();
  await expect(page.getByTestId('service-featured')).toBeVisible();

  // Taking the place of another trip asks first.
  await page.goto(`${services}/${second}`);
  await page.getByRole('button', { name: 'Feature this trip' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Island hopping is shown first on your booking page now');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('service-featured')).toHaveCount(0);
  await page.getByRole('button', { name: 'Feature this trip' }).click();
  await dialog.getByRole('button', { name: 'Feature this trip' }).click();
  await expect(page.getByTestId('service-featured')).toBeVisible();

  // The booking page lists it first, though the other comes first by name.
  const guest = await browser.newPage();
  await guest.goto(`/b/${business.slug}`);
  const cards = guest.getByTestId('trip-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('Scuba diving');
  await expect(cards.first()).toContainText('Featured');
  await expect(cards.last()).not.toContainText('Featured');

  // The website shows it large above the trips, and leads to its dates.
  await setPlan(organizationId, 'website');
  await publishWebsite(page, organizationId, 'Dive in El Nido');
  await guest.goto(`/b/${business.slug}`);
  const featured = guest.getByTestId('website-featured');
  await expect(featured.getByRole('heading', { name: 'Scuba diving' })).toBeVisible();
  await expect(featured).toContainText('₱1,500');
  await expect(cards.first()).toContainText('Island hopping');
  const overflow = await guest.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  await featured.getByRole('link', { name: 'See dates' }).click();
  await expect(guest).toHaveURL(new RegExp(`/services/${second}$`));

  // Stopping takes it off the website.
  await page.goto(`${services}/${second}`);
  await page.getByRole('button', { name: 'Stop featuring' }).click();
  await expect(page.getByTestId('service-featured')).toHaveCount(0);
  await guest.goto(`/b/${business.slug}`);
  await expect(cards).toHaveCount(2);
  await expect(featured).toHaveCount(0);
  await guest.close();
});
