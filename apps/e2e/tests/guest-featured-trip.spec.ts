import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createBusiness, setPlan } from '../setup/business';
import { E2E_DIR, WEB_ORIGIN } from '../setup/settings';
import { asOwner, publishTour, publishWebsite } from './actions';
import { expect, test } from './fixtures';

const still = readFileSync(resolve(E2E_DIR, 'fixtures/poster.jpg'));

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

  // Without a photo or video there is nothing to show at the website's top, so it leads the list.
  await setPlan(organizationId, 'website');
  await publishWebsite(page, organizationId, 'Dive in El Nido');
  await guest.goto(`/b/${business.slug}`);
  const featured = guest.getByTestId('website-featured');
  await expect(guest.getByRole('heading', { level: 1, name: 'Dive in El Nido' })).toBeVisible();
  await expect(featured).toHaveCount(0);
  await expect(cards.first()).toContainText('Scuba diving');

  // With one, it is the large picture, leads to its page, and the list stays by name.
  const photo = await page.request.post(
    `/api/v1/organizations/${organizationId}/services/${second}/photos`,
    {
      headers: { origin: WEB_ORIGIN },
      multipart: { photo: { name: 'p.jpg', mimeType: 'image/jpeg', buffer: still } },
    },
  );
  expect(photo.ok(), await photo.text()).toBe(true);
  await guest.goto(`/b/${business.slug}`);
  await expect(guest.getByTestId('website-cover-photo')).toBeVisible();
  await expect(featured).toContainText('Scuba diving');
  await expect(featured).toContainText('From ₱1,500');
  await expect(cards.first()).toContainText('Island hopping');
  const overflow = await guest.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  await featured.click();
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
