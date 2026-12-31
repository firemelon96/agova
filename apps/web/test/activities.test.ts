import { tourActivitySchema } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import { activityFilters, activityLabel } from '../src/lib/activities';

describe('activityFilters', () => {
  const trips = (...activities: Parameters<typeof activityFilters>[0][number]['activity'][]) =>
    activities.map((activity) => ({ activity }));

  it('lists each activity once, in the contract’s order', () => {
    expect(activityFilters(trips('DIVING', null, 'ISLAND_HOPPING', 'DIVING'))).toEqual([
      'ISLAND_HOPPING',
      'DIVING',
    ]);
  });

  it('offers nothing with fewer than two activities', () => {
    expect(activityFilters([])).toEqual([]);
    expect(activityFilters(trips(null, null))).toEqual([]);
    expect(activityFilters(trips('DIVING', 'DIVING', null))).toEqual([]);
  });

  it('names every activity', () => {
    for (const activity of tourActivitySchema.options) expect(activityLabel(activity)).toBeTruthy();
  });
});
