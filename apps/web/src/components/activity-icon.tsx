import type { TourActivity } from '@agova/validation';
import {
  Bird,
  Compass,
  createLucideIcon,
  Fish,
  FishingHook,
  Landmark,
  Mountain,
  Sailboat,
  Shell,
  Waves,
  type LucideIcon,
} from 'lucide-react';

/** A diving mask, drawn like the Lucide icons, which have none. */
const DivingMask = createLucideIcon('diving-mask', [
  ['path', { d: 'M3 7h18v5a5 5 0 0 1-5 5h-1l-3-4-3 4H8a5 5 0 0 1-5-5z', key: 'mask' }],
]);

const ICONS: Record<TourActivity, LucideIcon> = {
  ISLAND_HOPPING: Sailboat,
  DIVING: DivingMask,
  SNORKELLING: Fish,
  FREEDIVING: Shell,
  TREKKING: Mountain,
  WILDLIFE: Bird,
  CITY_AND_CULTURE: Landmark,
  FISHING: FishingHook,
  WATER_SPORTS: Waves,
  EXPEDITION: Compass,
};

/** The activity's picture. Decorative: its name always stands beside it. */
export function ActivityIcon({
  activity,
  className,
}: {
  activity: TourActivity;
  className?: string;
}) {
  const Icon = ICONS[activity];
  return <Icon aria-hidden="true" className={className} />;
}
