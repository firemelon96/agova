import type { PublicCatalogResponse } from '@agova/validation';
import { ServiceTypeIcon } from '@/components/service-type-badge';
import { catalogItems, groupByType, type CatalogItem } from '@/lib/service-types';
import { ServiceCard } from './service-card';

/**
 * What the business offers for booking, as photo cards in a section per type, in the dashboard's
 * order (Services by type boards, owner decisions 2026-12-22). With one type, its section is the
 * list, named after the type; with several, a heading and a row of chips that jump to each type.
 * Each type's section has its own anchor (`#tours`, `#transfers`, `#rentals`, `#accommodation`).
 */
export function TripList({
  slug,
  catalog,
  heading = 'What you can book',
  headingClassName = 'text-lg font-semibold',
  typeHeadingClassName = 'text-lg font-semibold',
  mediaOrigin,
}: {
  slug: string;
  catalog: PublicCatalogResponse;
  /** The heading over several types: "What you can book", or the website's "Book with us". */
  heading?: string;
  headingClassName?: string;
  /** Each type's heading when there are several. */
  typeHeadingClassName?: string;
  /** The bucket's public origin, whose photos Next.js may resize (ADR-0018). */
  mediaOrigin: string | undefined;
}) {
  const { organization } = catalog;
  const groups = groupByType(catalogItems(catalog));
  if (groups.length === 0) {
    return (
      <p className="text-muted-foreground">
        {organization.name} has nothing open for online booking yet.
      </p>
    );
  }
  const cards = (list: CatalogItem[]) => (
    // As wide as the page allows: three across on the website, two on the booking page.
    <ul className="grid gap-5 sm:grid-cols-[repeat(auto-fill,minmax(280px,1fr))]">
      {list.map((service) => (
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
  );

  const only = groups.length === 1 ? groups[0] : undefined;
  if (only) {
    const id = only.type.slug;
    return (
      <section id={id} aria-labelledby={`${id}-heading`} className="grid scroll-mt-4 gap-4">
        <h2 id={`${id}-heading`} className={headingClassName}>
          {only.type.plural}
        </h2>
        {cards(only.services)}
      </section>
    );
  }

  return (
    <section aria-labelledby="book-heading" className="grid gap-8" data-testid="service-types">
      <div className="grid gap-4">
        <h2 id="book-heading" className={headingClassName}>
          {heading}
        </h2>
        <nav aria-label="Jump to a type of service" className="flex flex-wrap gap-2">
          {groups.map(({ type, services: ofType }) => (
            <a
              key={type.slug}
              href={`#${type.slug}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border bg-card px-3.5 text-sm font-medium text-card-foreground hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <ServiceTypeIcon kind={type.kind} />
              {type.plural}
              <span className="text-xs text-muted-foreground">{ofType.length}</span>
            </a>
          ))}
        </nav>
      </div>
      {groups.map(({ type, services: ofType }) => (
        <section
          key={type.slug}
          id={type.slug}
          aria-labelledby={`${type.slug}-heading`}
          className="grid scroll-mt-4 gap-4"
        >
          <h3
            id={`${type.slug}-heading`}
            className={`flex items-center gap-2 ${typeHeadingClassName}`}
          >
            <ServiceTypeIcon kind={type.kind} className="size-5" />
            {type.plural}
          </h3>
          {cards(ofType)}
        </section>
      ))}
    </section>
  );
}
