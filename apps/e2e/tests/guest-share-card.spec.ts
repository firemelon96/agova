import type { Page } from '@playwright/test';
import { createBusiness, giveLiveDomain, setPlan } from '../setup/business';
import { WEB_PORT } from '../setup/settings';
import { asOwner, publishTour } from './actions';
import { expect, test } from './fixtures';

// The card a shared link shows when there is no photo for it (ADR-0006 decision 6).

const picture = (page: Page) =>
  page.locator('meta[property="og:image"]').first().getAttribute('content');

/** Opens a page and fetches the picture its link would show. */
async function sharedPicture(page: Page, url: string) {
  await page.goto(url);
  const address = (await picture(page)) ?? '';
  const size = await page.evaluate(async (src) => {
    const response = await fetch(new URL(src).pathname + new URL(src).search);
    const image = await createImageBitmap(await response.blob());
    return [response.status, response.headers.get('content-type'), image.width, image.height];
  }, address);
  expect(size).toEqual([200, 'image/png', 1200, 630]);
  return new URL(address);
}

test('links without a photo show a card, on both plans and on the business’s domain', async ({
  page,
  staffPage,
}) => {
  const business = await createBusiness('Señor Card Tours');
  const organizationId = await asOwner(staffPage, business);
  const serviceId = await publishTour(staffPage, organizationId, 'Island hopping');
  const base = `/b/${business.slug}`;

  const ofBusiness = await sharedPicture(page, base);
  expect(ofBusiness.pathname).toBe(`${base}/share-card`);
  const ofTrip = await sharedPicture(page, `${base}/services/${serviceId}`);
  expect(ofTrip.searchParams.get('trip')).toBe(serviceId);

  // Nothing for what guests can't open.
  const unknown = '019a0000-0000-7000-8000-000000000001';
  for (const path of [
    `${base}/share-card?trip=${unknown}`,
    `${base}/share-card?trip=x`,
    '/b/no-such-business/share-card',
  ]) {
    expect((await page.request.get(path)).status(), path).toBe(404);
  }

  await setPlan(organizationId, 'website');
  const host = await giveLiveDomain(organizationId);
  const onDomain = await sharedPicture(page, `http://${host}:${WEB_PORT}/services/${serviceId}`);
  expect([onDomain.hostname, onDomain.pathname]).toEqual([host, '/share-card']);
});
