import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { createBusiness, setPlan, type Business } from '../setup/business';
import { E2E_DIR, WEB_ORIGIN } from '../setup/settings';
import { asOwner, publishTour, publishWebsite } from './actions';
import { expect, test } from './fixtures';

// A video as the owner's browser prepares it (highlight-video.spec.ts tests that), so
// these tests start from a saved one. The still is a plain picture of the same size.
const clip = readFileSync(resolve(E2E_DIR, '../api/test/fixtures/highlight.mp4'));
const still = readFileSync(resolve(E2E_DIR, 'fixtures/poster.jpg'));

async function tripWithVideo(page: Page) {
  const business = await createBusiness('Watch Tours');
  const organizationId = await asOwner(page, business);
  await setPlan(organizationId, 'website');
  const serviceId = await publishTour(page, organizationId, 'Scuba diving', {
    keyFacts: ['No licence needed'],
  });
  const services = `/api/v1/organizations/${organizationId}/services/${serviceId}`;
  const headers = { origin: WEB_ORIGIN };
  const saved = await page.request.post(`${services}/video`, {
    headers,
    multipart: {
      video: { name: 'v.mp4', mimeType: 'video/mp4', buffer: clip },
      poster: { name: 'p.jpg', mimeType: 'image/jpeg', buffer: still },
    },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  const featured = await page.request.post(`${services}/feature`, { headers, data: {} });
  expect(featured.ok(), await featured.text()).toBe(true);
  await publishWebsite(page, organizationId, 'Dive in El Nido');
  return { business, serviceId };
}

/** Counts what the page loads of any video. */
function watchVideoRequests(page: Page) {
  const seen: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('.mp4')) seen.push(r.url());
  });
  return seen;
}

const isPlaying = (video: Locator) =>
  video.evaluate((v: HTMLVideoElement) => !v.paused && v.currentTime > 0 && v.muted);

const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);

const site = (business: Business) => `/b/${business.slug}`;

test('a guest watches a trip and goes to its dates', async ({ page }) => {
  const { business, serviceId } = await tripWithVideo(page);
  const loaded = watchVideoRequests(page);
  await page.goto(`${site(business)}/services/${serviceId}`);
  const tile = page.getByRole('button', { name: 'Watch the video, 2 seconds' });
  await expect(tile).toBeVisible();
  await noSideScroll(page);
  expect(loaded).toEqual([]);

  await tile.click();
  const player = page.getByRole('dialog', { name: 'Scuba diving' });
  await expect(player).toContainText('From ₱1,500');
  const video = player.getByLabel('Video of Scuba diving');
  await expect.poll(() => isPlaying(video)).toBe(true);
  await player.getByRole('button', { name: 'Pause' }).click();
  await expect(player.getByRole('button', { name: 'Play' })).toBeVisible();

  // Closing leads back to the tile; "See dates" to the dates.
  await player.getByRole('button', { name: 'Close' }).click();
  await expect(player).toBeHidden();
  await expect(tile).toBeFocused();
  await tile.click();
  await player.getByRole('button', { name: 'See dates' }).click();
  await expect(player).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Choose a date' })).toBeInViewport();
});

test('the featured trip plays by itself on a computer, and waits for a tap on a phone', async ({
  page,
  isMobile,
}) => {
  const { business, serviceId } = await tripWithVideo(page);
  const loaded = watchVideoRequests(page);
  await page.goto(site(business));
  const featured = page.getByTestId('website-featured-video');
  await featured.scrollIntoViewIfNeeded();
  const watch = featured.getByRole('button', { name: /^Watch the video of Scuba diving/ });
  await noSideScroll(page);

  if (isMobile) {
    await expect(watch).toBeVisible();
    expect(loaded).toEqual([]);
    await watch.click();
    const player = page.getByRole('dialog', { name: 'Scuba diving' });
    await expect(player).toContainText('No licence needed');
    await expect.poll(() => isPlaying(player.locator('video'))).toBe(true);
    await player.getByRole('link', { name: 'See dates' }).click();
    await expect(page).toHaveURL(new RegExp(`/services/${serviceId}#availability$`));
    return;
  }
  const video = featured.locator('video');
  await expect.poll(() => isPlaying(video)).toBe(true);
  await expect(watch).toHaveCount(0);
  await featured.getByRole('button', { name: 'Pause the video' }).click();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await expect(featured.getByRole('button', { name: 'Play the video' })).toBeVisible();
});

test('nothing plays by itself for a guest who asks for less movement or less data', async ({
  page,
}) => {
  const { business } = await tripWithVideo(page);
  const loaded = watchVideoRequests(page);
  const featured = page.getByTestId('website-featured-video');
  const watch = featured.getByRole('button', { name: /^Watch the video/ });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(site(business));
  await featured.scrollIntoViewIfNeeded();
  await expect(watch).toBeVisible();

  // Off the page first: there, the video would now rightly start.
  await page.goto('about:blank');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'connection', { value: { saveData: true } });
  });
  await page.goto(site(business));
  await featured.scrollIntoViewIfNeeded();
  await expect(watch).toBeVisible();
  await expect(featured.locator('video')).toHaveCount(0);
  expect(loaded).toEqual([]);
});

test('the booking widget never shows the video', async ({ page }) => {
  const { business, serviceId } = await tripWithVideo(page);
  await page.goto(`/embed/b/${business.slug}/services/${serviceId}`);
  await expect(page.getByRole('heading', { name: 'Choose a date' })).toBeVisible();
  await expect(page.getByTestId('watch-video')).toHaveCount(0);
});
