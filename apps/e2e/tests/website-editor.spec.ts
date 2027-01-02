import { createBusiness, setPlan } from '../setup/business';
import { asOwner, publishTour } from './actions';
import { expect, test } from './fixtures';

test('an owner writes the new home page’s texts and picks trips to compare', async ({ page }) => {
  const business = await createBusiness('Editor Tours');
  const organizationId = await asOwner(page, business);
  await setPlan(organizationId, 'website');
  for (const name of ['Tour A', 'Tour B', 'Tour C', 'Tour D', 'Tour E', 'Tour F']) {
    await publishTour(page, organizationId, name);
  }
  await page.goto(`/o/${organizationId}/website`);
  const introduction = 'Editor Tours runs boat tours from Corong-Corong beach in El Nido, Palawan.';
  await page.getByLabel('Introduction').fill(introduction);
  await page.getByLabel('Since').fill('2012, family-run');
  await page.getByLabel('Group size').fill('Up to 20 guests on a boat');
  await page.getByLabel('Your advice').fill('First time in El Nido? Take Tour A.');
  await page.getByLabel('How to find you').fill('Ten minutes by tricycle from town.');

  // Five at most; taking one off makes room again.
  const picks = page.getByRole('group', { name: 'Trips to compare' });
  for (const name of ['Tour C', 'Tour A', 'Tour B', 'Tour D', 'Tour E']) {
    await picks.getByRole('checkbox', { name }).click();
  }
  await expect(picks.getByRole('status')).toHaveText('5 of 5 picked');
  await expect(picks.getByRole('checkbox', { name: 'Tour F' })).toBeDisabled();
  await picks.getByRole('checkbox', { name: 'Tour B' }).click();
  await expect(picks.getByRole('checkbox', { name: 'Tour F' })).toBeEnabled();

  await page.getByTestId('website-publish').click();
  await expect(page.getByTestId('website-status-badge')).toHaveText('Published');

  // Kept after a fresh load.
  await page.reload();
  await expect(page.getByLabel('Since')).toHaveValue('2012, family-run');
  await expect(page.getByLabel('How to find you')).toHaveValue(
    'Ten minutes by tricycle from town.',
  );
  await expect(picks.getByRole('status')).toHaveText('4 of 5 picked');
  await expect(picks.getByRole('checkbox', { name: 'Tour C' })).toBeChecked();
  await expect(picks.getByRole('checkbox', { name: 'Tour B' })).not.toBeChecked();

  await page.goto(`/b/${business.slug}`);
  await expect(page.getByTestId('website-cover')).toContainText(introduction);
});
