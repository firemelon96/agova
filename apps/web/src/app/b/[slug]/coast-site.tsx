import type { PublicCatalogResponse, WebsiteContent, WebsiteImages } from '@agova/validation';
import { ChevronDown, Quote } from 'lucide-react';
import Image from 'next/image';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { hasContactDetails, hasPolicies } from '@/lib/business-profile';
import { isResizable } from '@/lib/photos';
import { BookingPolicies, BusinessContact } from './business-details';
import { FeaturedTrip } from './featured-trip';
import { BusinessFooter, SiteFrame, SiteHeader } from './site-chrome';
import { siteHeading } from './site-heading';
import { TripList } from './trip-list';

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
      <div className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-12 sm:px-6 sm:py-16">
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

export function CoastSite({ slug, content, catalog, images, mediaOrigin, banner }: CoastSiteProps) {
  const { organization } = catalog;
  const { profile } = organization;

  const about = content.about.enabled && content.about.body !== '';
  const quotes = content.quotes.enabled ? content.quotes.items : [];
  const questions = content.faq.enabled ? content.faq.items : [];
  // Both come from the business details (Website, Business details) and show only when those hold something.
  const policies = content.policies.enabled && hasPolicies(profile);
  const contact = content.contact.enabled && hasContactDetails(profile);
  // With the Trips section off, the site shows no trips at all.
  const featured = content.trips.enabled && catalog.services.find((service) => service.featured);
  // Shown sections alternate plain and tinted backgrounds, starting tinted.
  const shown = [
    about && 'about',
    content.trips.enabled && 'trips',
    quotes.length > 0 && 'quotes',
    questions.length > 0 && 'faq',
  ].filter(Boolean);
  const tinted = (id: string) => shown.indexOf(id) % 2 === 0;

  return (
    <SiteFrame content={content}>
      {banner}
      <SiteHeader
        slug={slug}
        name={organization.name}
        trips={content.trips.enabled}
        faq={questions.length > 0}
        logo={images.logo}
        mediaOrigin={mediaOrigin}
      />

      <section
        aria-labelledby="cover-heading"
        className="relative isolate overflow-hidden bg-[var(--site-brand)] text-white"
        data-testid="website-cover"
      >
        {images.cover && (
          <>
            <Image
              src={images.cover.url}
              // Decorative: the headline says what the page is.
              alt=""
              fill
              sizes="100vw"
              // The first thing a guest sees: fetched at once.
              preload
              loading="eager"
              unoptimized={!isResizable(images.cover.url, mediaOrigin)}
              className="-z-20 object-cover"
              data-testid="website-cover-photo"
            />
            {/* Keeps white text readable on any photo. */}
            <div
              aria-hidden="true"
              className="absolute inset-0 -z-10 bg-gradient-to-t from-black/75 via-black/45 to-black/25"
            />
          </>
        )}
        <div
          className={`mx-auto grid w-full max-w-5xl gap-6 px-4 sm:px-6 ${images.cover ? 'py-24 sm:py-36' : 'py-16 sm:py-24'}`}
        >
          <h1
            id="cover-heading"
            className={`${siteHeading} max-w-3xl text-4xl break-words sm:text-5xl lg:text-6xl`}
          >
            {content.cover.headline}
          </h1>
          {content.cover.tagline && (
            <p className="max-w-2xl text-lg break-words text-white/90 sm:text-xl">
              {content.cover.tagline}
            </p>
          )}
          {content.trips.enabled && catalog.services.length > 0 && (
            <div>
              <Button asChild size="lg" variant="secondary">
                <a href="#trips">See trips and book</a>
              </Button>
            </div>
          )}
        </div>
      </section>

      {featured && (
        <FeaturedTrip
          slug={slug}
          service={featured}
          currency={organization.currency}
          businessName={organization.name}
          mediaOrigin={mediaOrigin}
        />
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
            className={`mx-auto grid w-full max-w-5xl gap-6 px-4 py-12 sm:px-6 sm:py-16 ${images.about ? 'md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:items-center md:gap-10' : ''}`}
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

      {content.trips.enabled && (
        <section
          id="trips"
          className={`scroll-mt-4 ${tinted('trips') ? 'bg-[var(--site-tint)]' : ''}`}
          data-testid="website-trips"
        >
          <div className="mx-auto w-full max-w-5xl px-4 py-12 sm:px-6 sm:py-16">
            <TripList
              slug={slug}
              catalog={catalog}
              headingClassName={sectionHeading}
              mediaOrigin={mediaOrigin}
            />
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
          className={`mx-auto grid w-full max-w-5xl gap-6 px-4 py-12 sm:px-6 sm:py-16 md:items-start ${policies && contact ? 'md:grid-cols-2' : ''}`}
        >
          {policies && <BookingPolicies profile={profile} />}
          {contact && <BusinessContact businessName={organization.name} profile={profile} />}
        </div>
      )}

      <BusinessFooter slug={slug} name={organization.name} profile={profile} />
    </SiteFrame>
  );
}
