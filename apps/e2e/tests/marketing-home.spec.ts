import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const nameField = (page: Page) => page.getByLabel('What is your business called?').first();

test('a typed business name shows its link and fills in the request form', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'Online booking system for tour operators in Palawan',
    }),
  ).toBeVisible();

  await nameField(page).fill('Señor Piña & Sons');
  await expect(page.getByText('getkumpas.com/b/senor-pina-sons').first()).toBeVisible();
  // The second field, at the foot of the page, has it too.
  await expect(page.getByLabel('What is your business called?').last()).toHaveValue(
    'Señor Piña & Sons',
  );

  await page.getByRole('main').getByRole('button', { name: 'Request free access' }).first().click();
  await expect(page).toHaveURL(/\/request-access\?business=/);
  await expect(page.getByLabel('Business name')).toHaveValue('Señor Piña & Sons');
  await expect(page.getByLabel('Your booking page link')).toHaveValue('senor-pina-sons');
});

test("a plan's button opens the form with that plan chosen", async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Request free access, Website plan' }).click();
  await expect(page.getByRole('radio', { name: /^Website/ })).toBeChecked();

  await page.goto('/pricing');
  await page
    .getByRole('link', { name: 'Request free access, Booking page and widget plan' })
    .click();
  await expect(page.getByRole('radio', { name: /^Booking page and widget/ })).toBeChecked();
});

test('each video is fetched and played only on Play', async ({ page }) => {
  const fetched = new Set<string>();
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/videos/')) fetched.add(pathname);
  });
  const video = page.locator('video');
  // It starts without sound. Chrome takes a second or more to start its audio for the first video
  // with a sound track, and longer on a busy machine.
  const expectPlaying = async () => {
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime > 0), { timeout: 20_000 })
      .toBe(true);
    await expect(video).toHaveJSProperty('muted', true);
  };

  await page.goto('/');
  const first = page.getByRole('button', { name: 'Play: add a Book button to your website' });
  await first.scrollIntoViewIfNeeded();
  await page.waitForLoadState('networkidle');
  expect([...fetched]).toEqual([]);

  await first.click();
  await expectPlaying();
  expect([...fetched]).toEqual(['/videos/book-button.mp4']);

  await page.getByRole('button', { name: 'I need a website' }).click();
  await expect(video).toHaveCount(0);
  await expect(page.getByText('Your website is live')).toBeVisible();
  await page.getByRole('button', { name: 'Play: get a website that takes bookings' }).click();
  await expectPlaying();
  expect([...fetched]).toEqual(['/videos/book-button.mp4', '/videos/website.mp4']);
});

test("the header's links stop below the header, from any page", async ({ page, isMobile }) => {
  test.skip(isMobile, 'Phones show only the logo and Sign in.');
  const nav = page.getByRole('navigation', { name: 'Main' });
  /** How far a section starts below the header's lower edge. */
  const gap = (id: string) =>
    page.evaluate((section) => {
      const top = document.getElementById(section)?.getBoundingClientRect().top ?? NaN;
      const header = document.querySelector('header')?.getBoundingClientRect().bottom ?? NaN;
      return Math.abs(Math.round(top - header));
    }, id);

  await page.goto('/');
  await nav.getByRole('link', { name: 'Plans' }).click();
  await expect.poll(() => gap('plans')).toBeLessThanOrEqual(1);
  await page.goto('/pricing');
  await nav.getByRole('link', { name: 'How it works' }).click();
  await expect(page).toHaveURL('/#how');
  await expect.poll(() => gap('how')).toBeLessThanOrEqual(1);
});

test("on a phone, a request button follows once the first one's gone", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Wide screens keep the button in the header.');
  await page.goto('/');
  const bar = page.getByTestId('phone-bar');
  await expect(bar).toBeHidden();
  await page
    .getByRole('heading', { name: 'Fewer messages. No double bookings.' })
    .scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 1000);
  await expect(bar).toBeInViewport();
  await bar.getByRole('link', { name: 'Request free access' }).click();
  await expect(page).toHaveURL('/request-access');
});

test('the phone button follows when a busy browser reports the scroll late', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Wide screens keep the button in the header.');
  // "In view" and "gone" then arrive in one call, the oldest first.
  await page.addInitScript(() => {
    const Native = window.IntersectionObserver;
    window.IntersectionObserver = class extends Native {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        const waiting: IntersectionObserverEntry[] = [];
        super((entries, observer) => {
          waiting.push(...entries);
          if (waiting.some((entry) => !entry.isIntersecting)) callback(waiting.splice(0), observer);
        }, options);
      }
    };
  });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.mouse.wheel(0, 2500);
  await expect(page.getByTestId('phone-bar')).toBeVisible();
});

test('tells search engines what the page is', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Online Booking System for Tour Operators in Palawan | Kumpas');
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute(
    'href',
    /^https:\/\/getkumpas\.com\/?$/,
  );
  const data = await page.locator('script[type="application/ld+json"]').textContent();
  expect(JSON.parse(data ?? '')).toMatchObject({ '@context': 'https://schema.org' });
  const image = await page.locator('meta[property="og:image"]').getAttribute('content');
  const answer = await page.request.get(new URL(image ?? '').pathname);
  expect(answer.headers()['content-type']).toBe('image/png');

  await page.goto('/how-it-works');
  await expect(page).toHaveURL('/#how');
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });

  test('everything can be read, and the name field still opens the form', async ({ page }) => {
    await page.goto('/');
    // The picture ends as if it had played, and both videos' steps and closed answers are there.
    await expect(page.getByText('₱1,080 deposit paid')).toBeAttached();
    await expect(page.getByText('Your website is live')).toBeAttached();
    await expect(page.getByText('Trips without a deposit are paid on the day')).toBeAttached();

    await nameField(page).fill('Coron Bay Dives');
    await nameField(page).press('Enter');
    await expect(page.getByLabel('Business name')).toHaveValue('Coron Bay Dives');
  });
});

test('both pages with plans say how many trips a business may have', async ({ page }) => {
  for (const path of ['/', '/pricing']) {
    await page.goto(path);
    await expect(page.getByText('Up to 50 trips. Need more? Just ask.').first()).toBeVisible();
  }
});
