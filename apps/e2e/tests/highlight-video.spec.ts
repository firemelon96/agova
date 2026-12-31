import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { createBusiness, setPlan } from '../setup/business';
import { E2E_DIR, WEB_ORIGIN } from '../setup/settings';
import { asOwner, publishTour } from './actions';
import { expect, test } from './fixtures';

// phone-clip.mp4 is filmed as phones do: sideways with a note to turn it, with sound, and with
// the place it was filmed. sideways-clip.mp4 really is sideways.
const fixture = (name: string) => resolve(E2E_DIR, 'fixtures', name);

async function openTrip(page: Page, plan: 'website' | 'booking-page') {
  const business = await createBusiness('Video Tours');
  const organizationId = await asOwner(page, business);
  if (plan === 'website') await setPlan(organizationId, 'website');
  const serviceId = await publishTour(page, organizationId, 'Scuba diving');
  await page.goto(`/o/${organizationId}/services/${serviceId}`);
  return `/api/v1/organizations/${organizationId}/services/${serviceId}/video`;
}

test('an owner adds a phone video, picks its frame, and removes it', async ({ page }) => {
  const path = await openTrip(page, 'website');
  const section = page.getByRole('region', { name: 'Highlight video' });

  // A sideways clip is refused before anything is sent.
  const picked = page.waitForEvent('filechooser');
  await section.getByRole('button', { name: /Choose a video/ }).click();
  await (await picked).setFiles(fixture('sideways-clip.mp4'));
  await expect(section.getByRole('alert')).toContainText('This video is sideways.');
  await expect(section.getByRole('button', { name: 'Choose another video' })).toBeVisible();

  // Something that is not a video.
  await section.getByTestId('video-input').setInputFiles({
    name: 'notes.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.from('not a video'),
  });
  await expect(section.getByRole('alert')).toContainText('could not be read as a video');

  // The phone's clip is prepared here and saved.
  await section.getByTestId('video-input').setInputFiles(fixture('phone-clip.mp4'));
  await expect(section.getByTestId('video-summary')).toContainText('2 seconds', {
    timeout: 30_000,
  });
  await expect(section.getByRole('alert')).toHaveCount(0);

  // It stays, upright and without the clip's sound or place, and plays under the page's policy.
  await page.reload();
  const player = section.getByLabel('Highlight video of Scuba diving');
  const shown = await player.evaluate(async (video: HTMLVideoElement) => {
    await video.play();
    return { width: video.videoWidth, height: video.videoHeight, poster: video.poster };
  });
  expect(shown).toMatchObject({ width: 720, height: 1280 });
  const stored = (await (await page.request.get(`${path}/file`)).body()).toString('latin1');
  expect(stored).not.toContain('+11.1950');
  expect(stored).not.toContain('mp4a');

  // Another frame.
  await section.getByRole('button', { name: 'Choose another frame' }).click();
  const dialog = page.getByRole('dialog', { name: 'Choose another frame' });
  await expect(dialog.getByRole('button', { name: 'Use this frame' })).toBeEnabled();
  await dialog.getByRole('slider', { name: 'Moment in the video' }).press('Home');
  await dialog.getByRole('button', { name: 'Use this frame' }).click();
  await expect(dialog).toBeHidden();
  await expect(player).not.toHaveAttribute('poster', shown.poster);

  await section.getByRole('button', { name: 'Remove video' }).click();
  await page
    .getByRole('dialog', { name: 'Remove this video?' })
    .getByRole('button', { name: 'Remove video' })
    .click();
  await expect(section.getByRole('button', { name: /Choose a video/ })).toBeVisible();
  expect(await (await page.request.get(path)).json()).toEqual({ video: null });
});

test('an owner can stop while the video is being prepared or sent', async ({ page }) => {
  const path = await openTrip(page, 'website');
  const section = page.getByRole('region', { name: 'Highlight video' });
  // Held at the door, so the page is still working when the owner stops it.
  await page.route(`**${path}`, () => undefined);
  await section.getByTestId('video-input').setInputFiles(fixture('phone-clip.mp4'));
  await expect(section.getByRole('progressbar')).toBeVisible();
  await expect(section).toContainText('Keep this page open.');
  await section.getByRole('button', { name: 'Cancel' }).click();
  await expect(section.getByRole('button', { name: /Choose a video/ })).toBeVisible();
  await expect(section.getByRole('alert')).toHaveCount(0);
});

test('the largest video and picture reach the API whole', async ({ page }) => {
  const path = await openTrip(page, 'website');
  const res = await page.request.post(path, {
    headers: { origin: WEB_ORIGIN },
    multipart: {
      video: { name: 'v.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(10 * 1024 * 1024 - 1) },
      poster: { name: 'p.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(512 * 1024 - 1) },
    },
  });
  // Read to its end and refused for what it is, not cut on the way.
  expect(res.status()).toBe(400);
  expect(await res.text()).toContain('This video could not be read.');
});

test('the booking page plan does not offer a video', async ({ page }) => {
  await openTrip(page, 'booking-page');
  await expect(page.getByTestId('service-name')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Highlight video' })).toHaveCount(0);
});
