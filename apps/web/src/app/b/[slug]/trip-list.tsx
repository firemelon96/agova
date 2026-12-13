import type { PublicCatalogResponse } from '@agova/validation';
import { ServiceCard } from './service-card';

/** The business's trips open for booking, as photo cards, or a note that there are none yet. */
export function TripList({
  slug,
  catalog,
  headingClassName = 'text-lg font-semibold',
  mediaOrigin,
}: {
  slug: string;
  catalog: PublicCatalogResponse;
  headingClassName?: string;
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
  return (
    <section aria-labelledby="trips-heading" className="grid gap-4">
      <h2 id="trips-heading" className={headingClassName}>
        Trips
      </h2>
      {/* As wide as the page allows: three across on the website, two on the booking page. */}
      <ul className="grid gap-5 sm:grid-cols-[repeat(auto-fill,minmax(280px,1fr))]">
        {services.map((service) => (
          <li key={service.id}>
            <ServiceCard
              slug={slug}
              service={service}
              currency={organization.currency}
              businessName={organization.name}
              mediaOrigin={mediaOrigin}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
