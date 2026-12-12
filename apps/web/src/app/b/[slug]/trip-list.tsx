import type { PublicCatalogResponse } from '@agova/validation';
import { ServiceCard } from './service-card';

/** The business's trips open for booking, or a note that there are none yet. */
export function TripList({
  slug,
  catalog,
  headingClassName = 'text-lg font-semibold',
}: {
  slug: string;
  catalog: PublicCatalogResponse;
  headingClassName?: string;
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
      <ul className="grid gap-4">
        {services.map((service) => (
          <li key={service.id}>
            <ServiceCard
              slug={slug}
              service={service}
              currency={organization.currency}
              businessName={organization.name}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
