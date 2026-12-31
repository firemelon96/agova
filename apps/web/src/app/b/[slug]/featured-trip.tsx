import type { PublicService } from '@agova/validation';
import { Star } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { ActivityIcon } from '@/components/activity-icon';
import { Button } from '@/components/ui/button';
import { activityLabel } from '@/lib/activities';
import { isResizable } from '@/lib/photos';
import { formatTourDuration, tourTypeLabel, tripCardPrice } from '@/lib/services';
import { guestBase } from '@/lib/own-domain';
import { KeyFacts } from './key-facts';
import { notBookableMessage } from './price-list';
import { siteHeading } from './site-heading';
import { FeaturedVideo } from './trip-video';

/**
 * The business's featured trip, large above its other trips on the website (ADR-0017 decision 9,
 * board "Website home with a featured trip"). The background is a dark shade of the site's own
 * colour, so white text reads on every colour. The trip also stays in the list below.
 */
export async function FeaturedTrip({
  slug,
  service,
  currency,
  businessName,
  mediaOrigin,
}: {
  slug: string;
  service: PublicService;
  currency: string;
  businessName: string;
  /** The bucket's public origin, whose photos Next.js may resize (ADR-0018). */
  mediaOrigin: string | undefined;
}) {
  const { video } = service;
  // The video takes the photo's place.
  const photo = video ? undefined : service.photos[0];
  const price = tripCardPrice(service, currency);
  const tripHref = `${await guestBase(slug)}/services/${service.id}`;
  return (
    <section
      aria-labelledby="featured-heading"
      className="bg-[color-mix(in_srgb,var(--site-brand)_35%,black)] text-white"
      data-testid="website-featured"
    >
      <div
        className={`mx-auto grid w-full max-w-5xl gap-8 px-4 py-10 sm:px-6 sm:py-16 ${video ? 'md:grid-cols-[minmax(0,1fr)_300px] md:items-center md:gap-12 lg:gap-18' : photo ? 'md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:items-center md:gap-12 lg:grid-cols-[minmax(0,1fr)_420px]' : ''}`}
      >
        {video && (
          <FeaturedVideo
            name={service.name}
            video={video}
            price={price && [price.amount, price.unit].filter(Boolean).join(' ')}
            fact={service.keyFacts[0] ?? null}
            mediaOrigin={mediaOrigin}
            dates={service.bookableOnline ? `${tripHref}#availability` : null}
            className="aspect-[4/5] rounded-2xl md:order-last md:aspect-[9/16]"
          />
        )}
        {photo && (
          <div className="relative aspect-[4/3] overflow-hidden rounded-2xl md:order-last md:aspect-[4/5]">
            <Image
              src={photo.url}
              // Decorative: the trip's name is the heading beside it.
              alt=""
              fill
              sizes="(min-width: 1024px) 420px, (min-width: 768px) 50vw, 100vw"
              unoptimized={!isResizable(photo.url, mediaOrigin)}
              className="object-cover"
              data-testid="website-featured-photo"
            />
          </div>
        )}
        <div className="grid min-w-0 justify-items-start gap-5">
          <p className="inline-flex items-center gap-1.5 rounded-full bg-[var(--site-tint)] px-3 py-1 text-sm font-semibold text-slate-900">
            <Star aria-hidden="true" className="size-3.5" />
            Featured trip
          </p>
          <h2
            id="featured-heading"
            className={`${siteHeading} max-w-full text-3xl break-words sm:text-5xl`}
          >
            {service.name}
          </h2>
          <p className="flex flex-wrap items-center gap-x-2 font-medium text-white/90">
            {service.activity && (
              <>
                <ActivityIcon activity={service.activity} className="size-5" />
                {activityLabel(service.activity)} ·{' '}
              </>
            )}
            {tourTypeLabel(service.tourType)} · {formatTourDuration(service)}
          </p>
          {service.description && (
            <p className="line-clamp-5 max-w-2xl min-w-0 text-base break-words text-white/90 sm:text-lg">
              {service.description}
            </p>
          )}
          {service.keyFacts.length > 0 && <KeyFacts facts={service.keyFacts} />}
          <div className="flex w-full flex-wrap items-center gap-x-6 gap-y-4">
            {price && (
              <p>
                <span className={`${siteHeading} text-2xl sm:text-3xl`}>{price.amount}</span>
                {price.unit && <span> {price.unit}</span>}
              </p>
            )}
            {service.bookableOnline && (
              <Button
                asChild
                size="lg"
                // The light edge shows the button on every colour, charcoal included.
                className="h-12 w-full border border-white/50 px-7 text-base focus-visible:ring-white sm:w-auto"
              >
                <Link href={tripHref}>See dates</Link>
              </Button>
            )}
          </div>
          {!service.bookableOnline && <p>{notBookableMessage(service, businessName)}</p>}
        </div>
      </div>
    </section>
  );
}
