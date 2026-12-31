import type { PublicCatalogResponse } from '@agova/validation';
import { activityFilters } from '@/lib/activities';
import { ServiceCard } from './service-card';
import { TripFilter } from './trip-filter';

/** The business's trips open for booking, as photo cards, or a note that there are none yet. */
export function TripList({
  slug,
  catalog,
  headingClassName = 'text-lg font-semibold',
  featuredFirst = false,
  mediaOrigin,
}: {
  slug: string;
  catalog: PublicCatalogResponse;
  headingClassName?: string;
  /**
   * Lists the featured trip first and outlines it, on the booking page: the website shows it large
   * above the list instead, which stays by name (ADR-0017 decision 9).
   */
  featuredFirst?: boolean;
  /** The bucket's public origin, whose photos Next.js may resize (ADR-0018). */
  mediaOrigin: string | undefined;
}) {
  const { organization, services } = catalog;
  if (services.length === 0) {
    return (
      <p className="text-muted-foreground">
        {organization.name} has no trips open for online booking yet.
      </p>
    );
  }
  const listed = featuredFirst
    ? [...services].sort((a, b) => Number(b.featured) - Number(a.featured))
    : services;
  // Without any photo, as on the booking page plan, the activities head the cards instead of
  // empty picture frames.
  const strips =
    services.every((service) => service.photos.length === 0) &&
    services.some((service) => service.activity !== null);
  return (
    <section aria-labelledby="trips-heading" className="grid gap-4">
      <h2 id="trips-heading" className={headingClassName}>
        Trips
      </h2>
      <TripFilter
        activities={activityFilters(services)}
        trips={listed.map((service) => ({
          id: service.id,
          activity: service.activity,
          card: (
            <ServiceCard
              slug={slug}
              service={service}
              outlined={featuredFirst && service.featured}
              strip={strips}
              currency={organization.currency}
              businessName={organization.name}
              mediaOrigin={mediaOrigin}
            />
          ),
        }))}
      />
    </section>
  );
}
