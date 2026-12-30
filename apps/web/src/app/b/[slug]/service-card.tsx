import { ImageIcon } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { isResizable } from '@/lib/photos';
import { publicRentalLine, rentalPrices } from '@/lib/public-rental';
import { shortMoney } from '@/lib/accommodation';
import { publicStayLine } from '@/lib/public-stay';
import { publicServiceLine, tripCardPrice } from '@/lib/services';
import { isCatalogRental, isCatalogStay, type CatalogItem } from '@/lib/service-types';
import { notBookableMessage } from './price-list';

/**
 * A published trip on the business's page or website (wireframe "Business website", 2026-12-13):
 * its cover photo, name, kind and length, description, the price it starts from, and a link to
 * its dates. The full price list, fees and deposit are on the trip's own page. A rental's card
 * shows its prices by the day and the hour (ADR-0021), and a room's or a house's by the night
 * (ADR-0022).
 */
export function ServiceCard({
  slug,
  service,
  currency,
  businessName,
  mediaOrigin,
}: {
  slug: string;
  service: CatalogItem;
  currency: string;
  businessName: string;
  /** The bucket's public origin, whose photos Next.js may resize (ADR-0018). */
  mediaOrigin: string | undefined;
}) {
  const rental = isCatalogRental(service) ? service : null;
  const stay = isCatalogStay(service) ? service : null;
  const trip = isCatalogRental(service) || isCatalogStay(service) ? null : service;
  const onRequest = trip?.confirmationMode === 'ON_REQUEST';
  const cover = service.photos[0];
  const price = trip && tripCardPrice(trip, currency);
  return (
    <article
      className="flex h-full flex-col overflow-hidden rounded-xl border bg-card text-card-foreground"
      data-testid="trip-card"
    >
      {/* On the website, the site's tint; on the plain booking page, the muted grey. */}
      <div className="relative aspect-[4/3] border-b bg-[var(--site-tint,var(--color-muted))]">
        {cover ? (
          <Image
            src={cover.url}
            // Decorative: the trip's name is the card's heading.
            alt=""
            fill
            sizes="(min-width: 1024px) 320px, (min-width: 640px) 45vw, 100vw"
            unoptimized={!isResizable(cover.url, mediaOrigin)}
            className="object-cover"
          />
        ) : (
          <ImageIcon
            aria-hidden="true"
            className="absolute inset-0 m-auto size-8 text-muted-foreground/60"
          />
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-4">
        <h3 className="flex flex-wrap items-center gap-2 text-base font-semibold break-words">
          {service.name}
          {onRequest && <Badge variant="secondary">On request</Badge>}
        </h3>
        <p className="text-xs text-muted-foreground">
          {rental && publicRentalLine(rental)}
          {stay && publicStayLine(stay)}
          {trip && publicServiceLine(trip)}
        </p>
        {service.description && (
          <p className="line-clamp-3 text-sm break-words text-muted-foreground">
            {service.description}
          </p>
        )}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
          {rental && (
            <p className="grid text-sm">
              {rentalPrices(rental, currency).map((p) => (
                <span key={p.unit}>
                  <span className="font-semibold">{p.amount}</span>
                  <span className="text-muted-foreground"> {p.unit}</span>
                </span>
              ))}
            </p>
          )}
          {stay && (
            <p className="text-sm">
              <span className="font-semibold">{shortMoney(stay.nightlyPrice, currency)}</span>
              <span className="text-muted-foreground"> a night</span>
            </p>
          )}
          {price && (
            <p className="text-sm">
              <span className="font-semibold">{price.amount}</span>
              {price.unit && <span className="text-muted-foreground"> {price.unit}</span>}
            </p>
          )}
          {service.bookableOnline && (
            <Button asChild size="sm">
              <Link href={`/b/${slug}/services/${service.id}`}>See dates</Link>
            </Button>
          )}
        </div>
        {!service.bookableOnline && (
          <p className="text-sm">{notBookableMessage(service, businessName)}</p>
        )}
      </div>
    </article>
  );
}
