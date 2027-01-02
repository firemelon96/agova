import type { PublicCatalogResponse, PublicService, WebsiteContent } from '@agova/validation';
import { SCHEDULE_AHEAD_MAX_DAYS } from '@agova/validation';
import Image from 'next/image';
import Link from 'next/link';
import { addDays, todayIn } from '@/lib/departures';
import { videoLength } from '@/lib/highlight-video';
import { guestBase } from '@/lib/own-domain';
import { isResizable } from '@/lib/photos';
import { tripCardPrice } from '@/lib/services';
import { cn } from '@/lib/utils';
import {
  introSentence,
  paymentLine,
  type HomePicture,
  type HomePictures,
} from '@/lib/website-home';
import { TripSearch } from './trip-search';
import { FeaturedVideo } from './trip-video';

/**
 * The top of the website (ADR-0017 decision 9, board "Business website home, built to be found"):
 * who the business is and the search, beside the featured trip or the cover photo. On phones the
 * search comes before the pictures, which scroll sideways. Without pictures the heading and the
 * search share the full width.
 */
export async function HomeHero({
  slug,
  content,
  catalog,
  pictures,
  mediaOrigin,
}: {
  slug: string;
  content: WebsiteContent;
  catalog: PublicCatalogResponse;
  pictures: HomePictures | null;
  /** The bucket's public origin, whose photos Next.js may resize (ADR-0018). */
  mediaOrigin: string | undefined;
}) {
  const { organization } = catalog;
  // With the Trips section off, the site shows no trips at all.
  const services = content.trips.enabled ? catalog.services : [];
  const bookable = services.filter((service) => service.bookableOnline);
  const intro = content.cover.tagline || introSentence(organization.name, services);
  const payment = paymentLine(services);
  const today = todayIn(organization.timezone);
  return (
    <section
      aria-labelledby="cover-heading"
      className={cn(
        'mx-auto grid w-full max-w-[1248px] gap-x-12 gap-y-[18px] px-4 pt-6 pb-12 sm:px-6 lg:pt-9 lg:pb-16',
        pictures
          ? pictures.side.length > 0 || pictures.main
            ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,560px)]'
            : 'lg:grid-cols-[minmax(0,1fr)_320px]'
          : bookable.length > 0 && 'lg:grid-cols-2 lg:items-start lg:gap-x-14 lg:py-16',
      )}
      data-testid="website-cover"
    >
      <div className={cn('min-w-0', pictures ? 'grid content-start gap-[22px]' : 'contents')}>
        <div className="grid min-w-0 content-start gap-[18px] lg:gap-[22px]">
          <h1
            id="cover-heading"
            className="[font-family:var(--site-heading)] text-[37px] leading-[1.06] font-bold tracking-[-0.035em] text-balance break-words lg:text-[54px]"
          >
            {content.cover.headline}
          </h1>
          {(intro || payment) && (
            <div className="grid gap-2.5 text-[17px] leading-[27px] text-slate-700 lg:text-[19px] lg:leading-[30px]">
              {intro && <p className="break-words">{intro}</p>}
              {payment && <p className="font-semibold text-foreground">{payment}</p>}
            </div>
          )}
        </div>
        {bookable.length > 0 && (
          <TripSearch
            trips={bookable.map(({ operatingWeekdays, closedDates }) => ({
              operatingWeekdays,
              closedDates,
            }))}
            today={today}
            last={addDays(today, SCHEDULE_AHEAD_MAX_DAYS)}
          />
        )}
      </div>
      {pictures && (
        <Pictures
          pictures={pictures}
          base={await guestBase(slug)}
          currency={organization.currency}
          mediaOrigin={mediaOrigin}
        />
      )}
    </section>
  );
}

const tile = 'relative w-[250px] shrink-0 snap-start overflow-hidden rounded-2xl bg-muted';

function Pictures({
  pictures: { featured, main, side },
  base,
  currency,
  mediaOrigin,
}: {
  pictures: HomePictures;
  base: string;
  currency: string;
  mediaOrigin: string | undefined;
}) {
  const video = featured?.video;
  const alone = side.length === 0;
  const price = featured && tripCardPrice(featured, currency);
  return (
    <figure className="-mx-4 flex min-w-0 flex-col sm:-mx-6 lg:mx-0">
      <div className="flex h-[446px] snap-x snap-mandatory scroll-px-4 gap-2 overflow-x-auto px-4 sm:scroll-px-6 sm:px-6 lg:h-auto lg:min-h-[600px] lg:flex-1 lg:gap-2.5 lg:overflow-visible lg:px-0">
        <div
          className={cn(
            tile,
            'lg:w-80',
            // One photo fills the space; a video keeps its portrait shape.
            alone && !video && 'w-full lg:w-full',
          )}
        >
          {featured && video ? (
            <FeaturedVideo
              name={featured.name}
              video={video}
              price={price && [price.amount, price.unit].filter(Boolean).join(' ')}
              fact={featured.keyFacts[0] ?? null}
              mediaOrigin={mediaOrigin}
              dates={
                featured.bookableOnline ? `${base}/services/${featured.id}#availability` : null
              }
              className="size-full"
            />
          ) : (
            main && (
              <Photo
                picture={main}
                first
                sizes={
                  alone ? '(min-width: 1024px) 560px, 100vw' : '(min-width: 1024px) 320px, 250px'
                }
                mediaOrigin={mediaOrigin}
              />
            )
          )}
          {featured && <FeaturedLabel featured={featured} base={base} price={price} />}
        </div>
        {!alone && (
          <div className="contents lg:flex lg:min-w-0 lg:flex-1 lg:flex-col lg:gap-2.5">
            {side.map((picture) => (
              <div key={picture.image.id} className={cn(tile, 'lg:w-auto lg:flex-1')}>
                <Photo picture={picture} sizes="250px" mediaOrigin={mediaOrigin} />
              </div>
            ))}
          </div>
        )}
      </div>
      {video && (
        <figcaption className="mx-4 mt-2 text-[15px] leading-[22px] text-slate-600 sm:mx-6 lg:mx-0 lg:mt-2.5">
          Video: {videoLength(video.durationMs)}, no sound.
        </figcaption>
      )}
    </figure>
  );
}

function Photo({
  picture: { image, alt },
  first = false,
  sizes,
  mediaOrigin,
}: {
  picture: HomePicture;
  /** The page's largest picture: fetched at once. */
  first?: boolean;
  sizes: string;
  mediaOrigin: string | undefined;
}) {
  return (
    <Image
      src={image.url}
      alt={alt}
      fill
      sizes={sizes}
      {...(first ? { preload: true, loading: 'eager' as const } : {})}
      unoptimized={!isResizable(image.url, mediaOrigin)}
      className="object-cover"
      data-testid={first ? 'website-cover-photo' : undefined}
    />
  );
}

function FeaturedLabel({
  featured,
  base,
  price,
}: {
  featured: PublicService;
  base: string;
  price: ReturnType<typeof tripCardPrice>;
}) {
  return (
    <Link
      href={`${base}/services/${featured.id}`}
      className="absolute inset-x-3 top-3 z-10 rounded-xl bg-white px-3.5 py-2.5 text-[15px] leading-[21px] text-slate-900 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring"
      data-testid="website-featured"
    >
      <span className="block text-sm font-semibold text-[var(--site-brand)]">Featured trip</span>
      <b className="line-clamp-2 font-semibold break-words">{featured.name}</b>
      {price && (
        <span className="block text-slate-600">
          {[price.amount, price.unit].filter(Boolean).join(' ')}
        </span>
      )}
    </Link>
  );
}
