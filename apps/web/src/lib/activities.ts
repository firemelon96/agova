import { tourActivitySchema, type TourActivity } from '@agova/validation';

const LABELS: Record<TourActivity, string> = {
  ISLAND_HOPPING: 'Island hopping',
  DIVING: 'Diving',
  SNORKELLING: 'Snorkelling',
  FREEDIVING: 'Freediving',
  TREKKING: 'Trekking',
  WILDLIFE: 'Wildlife',
  CITY_AND_CULTURE: 'City and culture',
  FISHING: 'Fishing',
  WATER_SPORTS: 'Water sports',
  EXPEDITION: 'Expedition',
};

export function activityLabel(activity: TourActivity): string {
  return LABELS[activity];
}

/**
 * The activities guests can filter a list of trips by, in the contract's order. Empty with fewer
 * than two: there is nothing to choose between.
 */
export function activityFilters(
  services: readonly { activity: TourActivity | null }[],
): TourActivity[] {
  const used = new Set(services.map((service) => service.activity));
  const listed = tourActivitySchema.options.filter((activity) => used.has(activity));
  return listed.length > 1 ? listed : [];
}
