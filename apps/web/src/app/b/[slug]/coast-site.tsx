import {
  SCHEDULE_AHEAD_MAX_DAYS,
  type PublicCatalogResponse,
  type PublicService,
  type WebsiteContent,
  type WebsiteImages,
} from '@agova/validation';
import { ChevronDown, Quote } from 'lucide-react';
import Image from 'next/image';
import type { ReactNode } from 'react';
import { hasContactDetails, hasPolicies } from '@/lib/business-profile';
import { isResizable } from '@/lib/photos';
import { homePictures, type SearchTrip } from '@/lib/website-home';
import { addDays, todayIn } from '@/lib/departures';
import { guestBase } from '@/lib/own-domain';
import { BookingPolicies, BusinessContact } from './business-details';
import { HomeHero } from './home-hero';
import { BusinessFooter, SiteFrame, SiteHeader } from './site-chrome';
import { siteHeading } from './site-heading';
import { TripList } from './trip-list';
import { TripResults, TripSearchBar } from './trip-results';
import { TripSearchProvider } from './trip-search-provider';

// The "coast" preset (ADR-0017 decision 3): a business's website at /b/<slug>. Everything the
// business wrote is shown as text, never as markup, and is never turned into links; colours and
// fonts come only from the fixed maps, never from stored values.

const sectionHeading = `${siteHeading} text-2xl sm:text-3xl`;

function Section({
  id,
  title,
  tinted = false,
  children,
}: {
  id: string;
  title: string;
  tinted?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      className={`scroll-mt-4 ${tinted ? 'bg-[var(--site-tint)]' : ''}`}
      data-testid={`website-${id}`}
    >
      <div className="mx-auto grid w-full max-w-[1248px] gap-6 px-4 py-12 sm:px-6 sm:py-16">
        <h2 id={`${id}-heading`} className={sectionHeading}>
          {title}
        </h2>
        {children}
      </div>
    </section>
  );
}

export interface CoastSiteProps {
  slug: string;
  content: WebsiteContent;
  catalog: PublicCatalogResponse;
  /** The logo, cover and about photo of the same copy as `content` (ADR-0018 decision 8). */
  images: WebsiteImages;
  /** The bucket's public origin, whose photos Next.js may resize (ADR-0018). */
  mediaOrigin?: string;
  /** Shown above the site, such as the dashboard's preview notice. */
  banner?: ReactNode;
}

export async function CoastSite({
  slug,
  content,
  catalog,
  images,
  mediaOrigin,
  banner,
}: CoastSiteProps) {
  const { organization } = catalog;
  const { profile } = organization;

  const about = content.about.enabled && content.about.body !== '';
  const quotes = content.quotes.enabled ? content.quotes.items : [];
  const questions = content.faq.enabled ? content.faq.items : [];
  // Both come from the business details (Website, Business details) and show only when those hold something.
  const policies = content.policies.enabled && hasPolicies(profile);
  const contact = content.contact.enabled && hasContactDetails(profile);
  // With the Trips section off, the site shows no trips at all.
  const services = content.trips.enabled ? catalog.services : [];
  const pictures = homePictures(services, images.cover);
  const featuredFirst = !pictures?.featured;
  const bookable = services.filter((service) => service.bookableOnline);
  const searchable = bookable.length > 0;
  const base = await guestBase(slug);
  const today = todayIn(organization.timezone);
  // Shown sections under the trips alternate plain and tinted backgrounds, starting tinted.
  const shown = [
    about && 'about',
    quotes.length > 0 && 'quotes',
    questions.length > 0 && 'faq',
  ].filter(Boolean);
  const tinted = (id: string) => shown.indexOf(id) % 2 === 0;

  const page = (
    <>
      {banner}
      <SiteHeader
        slug={slug}
        name={organization.name}
        trips={content.trips.enabled}
        faq={questions.length > 0}
        logo={images.logo}
        wide
        mediaOrigin={mediaOrigin}
      />

      <HomeHero
        slug={slug}
        content={content}
        catalog={catalog}
        pictures={pictures}
        mediaOrigin={mediaOrigin}
      />

      {content.trips.enabled && (
        <section id="trips" className="scroll-mt-4" data-testid="website-trips">
          <div className="mx-auto w-full max-w-[1248px] px-4 pb-12 sm:px-6 sm:pb-16">
            {searchable ? (
              <TripResults
                base={base}
                currency={organization.currency}
                businessName={organization.name}
                mediaOrigin={mediaOrigin}
                headingClassName={sectionHeading}
              />
            ) : (
              <TripList
                slug={slug}
                catalog={catalog}
                headingClassName={sectionHeading}
                // Without a picture of its own at the top, the featured trip leads the list instead.
                featuredFirst={featuredFirst}
                mediaOrigin={mediaOrigin}
              />
            )}
          </div>
        </section>
      )}

      {about && (
        <section
          id="about"
          aria-labelledby="about-heading"
          className={`scroll-mt-4 ${tinted('about') ? 'bg-[var(--site-tint)]' : ''}`}
          data-testid="website-about"
        >
          {/* With a photo: the heading and text as one block, centred beside the photo
              (wireframe "Business website"); on phones the photo follows the text. */}
          <div
            className={`mx-auto grid w-full max-w-[1248px] gap-6 px-4 py-12 sm:px-6 sm:py-16 ${images.about ? 'md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:items-center md:gap-10' : ''}`}
          >
            <div className="grid gap-6">
              <h2 id="about-heading" className={sectionHeading}>
                About {organization.name}
              </h2>
              <p className="max-w-3xl text-base break-words whitespace-pre-line sm:text-lg">
                {content.about.body}
              </p>
            </div>
            {images.about && (
              <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-muted">
                <Image
                  src={images.about.url}
                  alt={content.about.photoAlt}
                  fill
                  sizes="(min-width: 1024px) 480px, (min-width: 768px) 45vw, 100vw"
                  unoptimized={!isResizable(images.about.url, mediaOrigin)}
                  className="object-cover"
                  data-testid="website-about-photo"
                />
              </div>
            )}
          </div>
        </section>
      )}

      {quotes.length > 0 && (
        <Section id="quotes" title="What guests say" tinted={tinted('quotes')}>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {quotes.map((item, index) => (
              <li key={index}>
                <figure className="grid h-full content-start gap-3 rounded-lg border bg-card p-5">
                  <Quote aria-hidden="true" className="size-5 text-[var(--site-brand)]" />
                  <blockquote className="break-words whitespace-pre-line">{item.quote}</blockquote>
                  <figcaption className="text-sm break-words text-muted-foreground">
                    {item.name}
                    {item.detail && <>, {item.detail}</>}
                  </figcaption>
                </figure>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Quotes shared by {organization.name}.</p>
        </Section>
      )}

      {questions.length > 0 && (
        <Section id="faq" title="FAQ" tinted={tinted('faq')}>
          <div className="max-w-3xl divide-y border-b">
            {questions.map((item, index) => (
              <details key={index} className="group py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-sm font-medium break-words focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
                  {item.question}
                  <ChevronDown
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
                  />
                </summary>
                <p className="mt-3 text-sm break-words whitespace-pre-line text-muted-foreground">
                  {item.answer}
                </p>
              </details>
            ))}
          </div>
        </Section>
      )}

      {(policies || contact) && (
        <div
          className={`mx-auto grid w-full max-w-[1248px] gap-6 px-4 py-12 sm:px-6 sm:py-16 md:items-start ${policies && contact ? 'md:grid-cols-2' : ''}`}
        >
          {policies && <BookingPolicies profile={profile} />}
          {contact && <BusinessContact businessName={organization.name} profile={profile} />}
        </div>
      )}

      <BusinessFooter slug={slug} name={organization.name} profile={profile} wide />
      {searchable && <TripSearchBar />}
    </>
  );

  return (
    <SiteFrame content={content}>
      {searchable ? (
        <TripSearchProvider
          slug={slug}
          trips={[...services]
            .sort((a, b) => (featuredFirst ? Number(b.featured) - Number(a.featured) : 0))
            .map(searchTrip)}
          days={bookable.map(({ operatingWeekdays, closedDates }) => ({
            operatingWeekdays,
            closedDates,
          }))}
          today={today}
          last={addDays(today, SCHEDULE_AHEAD_MAX_DAYS)}
        >
          {page}
        </TripSearchProvider>
      ) : (
        page
      )}
    </SiteFrame>
  );
}

/** Leaves out what the list in the browser does not show. */
function searchTrip(service: PublicService): SearchTrip {
  const { itinerary: _i, inclusions: _n, video: _v, closedDates: _c, ...trip } = service;
  return trip;
}
