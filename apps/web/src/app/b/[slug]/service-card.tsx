import type { PublicService } from '@agova/validation';
import { ImageIcon, Map, Star } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { ActivityIcon } from '@/components/activity-icon';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { activityLabel } from '@/lib/activities';
import { isResizable } from '@/lib/photos';
import { formatTourDuration, tourTypeLabel, tripCardPrice } from '@/lib/services';
import { guestBase } from '@/lib/own-domain';
import { notBookableMessage } from './price-list';

/**
 * A published trip on the business's page or website (wireframe "Business website", 2026-12-13):
 * its cover photo, name, kind and length, description, the price it starts from, and a link to
 * its dates. The full price list, fees and deposit are on the trip's own page.
 */
export async function ServiceCard({
  slug,
  service,
  currency,
  businessName,
  outlined = false,
  strip = false,
  mediaOrigin,
}: {
  slug: string;
  service: PublicService;
  currency: string;
  businessName: string;
  /** Drawn with a stronger edge, for the featured trip on the booking page. */
  outlined?: boolean;
  /** Headed by the activity's name in place of the photo frame, where no trip has photos. */
  strip?: boolean;
  /** The bucket's public origin, whose photos Next.js may resize (ADR-0018). */
  mediaOrigin: string | undefined;
}) {
  const onRequest = service.confirmationMode === 'ON_REQUEST';
  const cover = service.photos[0];
  const price = tripCardPrice(service, currency);
  return (
    <article
      className={`flex h-full flex-col overflow-hidden rounded-xl bg-card text-card-foreground ${outlined ? 'border-2 border-primary' : 'border'}`}
      data-testid="trip-card"
    >
      {/* On the website, the site's tint; on the plain booking page, the muted grey. */}
      {strip ? (
        <p className="flex items-center gap-2.5 border-b bg-[var(--site-tint,var(--color-accent))] px-4 py-3 text-sm font-semibold text-primary">
          {service.activity ? (
            <ActivityIcon activity={service.activity} className="size-5 shrink-0" />
          ) : (
            <Map aria-hidden="true" className="size-5 shrink-0" />
          )}
          {service.activity ? activityLabel(service.activity) : tourTypeLabel(service.tourType)}
        </p>
      ) : (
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
          {service.activity && (
            <span className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1 text-sm font-semibold">
              <ActivityIcon activity={service.activity} className="size-4 text-primary" />
              {activityLabel(service.activity)}
            </span>
          )}
        </div>
      )}
      <div className="flex flex-1 flex-col gap-1.5 p-4">
        <h3 className="flex flex-wrap items-center gap-2 text-base font-semibold break-words">
          {service.name}
          {service.featured && (
            <Badge variant="secondary">
              <Star aria-hidden="true" />
              Featured
            </Badge>
          )}
          {onRequest && <Badge variant="secondary">On request</Badge>}
        </h3>
        <p className="text-xs text-muted-foreground">
          {tourTypeLabel(service.tourType)} · {formatTourDuration(service)}
        </p>
        {service.description && (
          <p className="line-clamp-3 text-sm break-words text-muted-foreground">
            {service.description}
          </p>
        )}
        {service.keyFacts.length > 0 && (
          // The first two; the trip's page has them all.
          <p className="text-sm font-medium break-words">
            {service.keyFacts.slice(0, 2).join(' · ')}
          </p>
        )}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
          {price && (
            <p className="text-sm">
              <span className="font-semibold">{price.amount}</span>
              {price.unit && <span className="text-muted-foreground"> {price.unit}</span>}
            </p>
          )}
          {service.bookableOnline && (
            <Button asChild size="sm">
              <Link href={`${await guestBase(slug)}/services/${service.id}`}>See dates</Link>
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
