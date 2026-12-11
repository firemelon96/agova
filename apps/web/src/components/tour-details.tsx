import type { Inclusion, InclusionCategory, ItineraryDay } from '@agova/validation';

const CATEGORY_LABELS: Record<InclusionCategory, string> = {
  ACCOMMODATION: 'Accommodation',
  TRANSFER: 'Transfers',
  MEAL: 'Meals',
  ACTIVITY: 'Activities',
  OTHER: 'Also included',
};
const CATEGORY_ORDER: InclusionCategory[] = [
  'ACCOMMODATION',
  'TRANSFER',
  'MEAL',
  'ACTIVITY',
  'OTHER',
];

/**
 * A package's day-by-day itinerary and what it includes (ADR-0014 decision 7): information for
 * guests (and staff), nothing booked separately. Nothing is shown when the tour has neither.
 */
export function TourDetails({
  service,
}: {
  service: { itinerary: readonly ItineraryDay[]; inclusions: readonly Inclusion[] };
}) {
  const { itinerary, inclusions } = service;
  const groups = CATEGORY_ORDER.map((category) => ({
    category,
    items: inclusions.filter((i) => i.category === category),
  })).filter((g) => g.items.length > 0);
  if (itinerary.length === 0 && groups.length === 0) return null;

  return (
    <div className="grid gap-6">
      {itinerary.length > 0 && (
        <section aria-labelledby="itinerary-heading" className="grid gap-3">
          <h3 id="itinerary-heading" className="font-semibold">
            Itinerary
          </h3>
          <ol className="grid gap-4" data-testid="itinerary">
            {itinerary.map((day) => (
              <li key={day.day} className="grid gap-1 border-l-2 pl-3">
                <p className="text-sm font-medium break-words">
                  Day {day.day}: {day.title}
                </p>
                {day.description && (
                  <p className="text-sm break-words whitespace-pre-line text-muted-foreground">
                    {day.description}
                  </p>
                )}
                {day.destinations.length > 0 && (
                  <p className="text-sm break-words">
                    <span className="font-medium">Places: </span>
                    {day.destinations.join(', ')}
                  </p>
                )}
                {day.activities.length > 0 && (
                  <p className="text-sm break-words">
                    <span className="font-medium">Activities: </span>
                    {day.activities.join(', ')}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      {groups.length > 0 && (
        <section aria-labelledby="included-heading" className="grid gap-3">
          <h3 id="included-heading" className="font-semibold">
            What is included
          </h3>
          <dl className="grid gap-3 text-sm" data-testid="inclusions">
            {groups.map((group) => (
              <div key={group.category} className="grid gap-1">
                <dt className="font-medium">{CATEGORY_LABELS[group.category]}</dt>
                {group.items.map((item, i) => (
                  <dd key={i} className="break-words text-muted-foreground">
                    {item.description}
                  </dd>
                ))}
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}
