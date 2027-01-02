'use client';

import type { TourActivity } from '@agova/validation';
import { useState, type ReactNode } from 'react';
import { activityLabel } from '@/lib/activities';
import { cn } from '@/lib/utils';

/**
 * The business's trips with buttons to show one activity (ADR-0014 decision 10). The cards come
 * drawn from the server; without scripts every trip stays listed. A trip without an activity is
 * under "All" only.
 */
export function TripFilter({
  activities,
  trips,
}: {
  /** The buttons; none when empty (activityFilters). */
  activities: readonly TourActivity[];
  trips: readonly { id: string; activity: TourActivity | null; card: ReactNode }[];
}) {
  const [chosen, setChosen] = useState<TourActivity | null>(null);
  const shown = chosen === null ? trips : trips.filter((trip) => trip.activity === chosen);
  return (
    <>
      <ActivityButtons activities={activities} chosen={chosen} onChoose={setChosen} />
      {activities.length > 0 && (
        <p role="status" className="sr-only">
          {chosen !== null &&
            `${shown.length} ${shown.length === 1 ? 'trip' : 'trips'}, ${activityLabel(chosen)}`}
        </p>
      )}
      {/* As wide as the page allows: three across on the website, two on the booking page. */}
      <ul className="grid gap-5 sm:grid-cols-[repeat(auto-fill,minmax(280px,1fr))]">
        {shown.map((trip) => (
          <li key={trip.id}>{trip.card}</li>
        ))}
      </ul>
    </>
  );
}

/** The buttons to show one activity, or all; nothing without a choice to make. */
export function ActivityButtons({
  activities,
  chosen,
  onChoose,
  className,
}: {
  activities: readonly TourActivity[];
  chosen: TourActivity | null;
  onChoose: (activity: TourActivity | null) => void;
  className?: string;
}) {
  if (activities.length === 0) return null;
  return (
    <div
      role="group"
      aria-label="Show trips by activity"
      className={cn('flex flex-wrap gap-2', className)}
      data-testid="trip-filter"
    >
      {[null, ...activities].map((activity) => (
        <button
          key={activity ?? 'ALL'}
          type="button"
          aria-pressed={chosen === activity}
          onClick={() => onChoose(activity)}
          className={cn(
            'min-h-11 cursor-pointer rounded-full border px-4 text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
            chosen === activity
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-input bg-card hover:border-primary',
          )}
        >
          {activity === null ? 'All' : activityLabel(activity)}
        </button>
      ))}
    </div>
  );
}
