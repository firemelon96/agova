import type { OrganizationProfile, PublicCatalogResponse, WebsiteContent } from '@agova/validation';
import { ChevronDown, Quote } from 'lucide-react';
import { Lora } from 'next/font/google';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  hasContactDetails,
  hasPolicies,
  mailtoHref,
  safeHttpsUrl,
  telHref,
} from '@/lib/business-profile';
import { BRAND_COLOURS } from '@/lib/website';
import { BookingPolicies, BusinessContact } from './business-details';
import { TripList } from './trip-list';

// The "coast" preset (ADR-0017 decision 3): a business's website at /b/<slug>. Everything the
// business wrote is shown as text, never as markup, and is never turned into links; colours and
// fonts come only from the fixed maps, never from stored values.

// Self-hosted by Next.js at build time, like the app's own fonts.
const serif = Lora({ subsets: ['latin'], variable: '--font-site-serif', display: 'swap' });

const HEADING_FONTS = {
  modern: 'var(--font-space-grotesk)',
  classic: 'var(--font-site-serif)',
} as const;

const heading = 'font-semibold tracking-tight [font-family:var(--site-heading)]';
const sectionHeading = `${heading} text-2xl sm:text-3xl`;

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
  /** Shown above the site, such as the dashboard's preview notice. */
  banner?: ReactNode;
}

export function CoastSite({ slug, content, catalog, banner }: CoastSiteProps) {
  const { organization } = catalog;
  const { profile } = organization;
  const colour = BRAND_COLOURS[content.brandColour];
  const style = {
    '--site-brand': colour.base,
    '--site-tint': colour.tint,
    '--site-heading': HEADING_FONTS[content.fontPairing],
    // Buttons inside the site, such as each trip's booking button, take the brand colour.
    '--primary': colour.base,
    '--primary-foreground': '#ffffff',
    '--ring': colour.base,
  } as CSSProperties;

  const about = content.about.enabled && content.about.body !== '';
  const quotes = content.quotes.enabled ? content.quotes.items : [];
  const questions = content.faq.enabled ? content.faq.items : [];
  // Both come from the business details (Website, Business details) and show only when those hold something.
  const policies = content.policies.enabled && hasPolicies(profile);
  const contact = content.contact.enabled && hasContactDetails(profile);
  // Shown sections alternate plain and tinted backgrounds, starting tinted.
  const shown = [
    about && 'about',
    content.trips.enabled && 'trips',
    quotes.length > 0 && 'quotes',
    questions.length > 0 && 'faq',
  ].filter(Boolean);
  const tinted = (id: string) => shown.indexOf(id) % 2 === 0;

  return (
    <div
      className={`${serif.variable} flex flex-1 flex-col`}
      style={style}
      data-testid="website"
      data-own-chrome=""
    >
      {banner}
      <header className="border-b">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-4 sm:px-6">
          <Link
            href={`/b/${slug}`}
            className={`${heading} text-xl break-words hover:underline`}
            data-testid="website-name"
          >
            {organization.name}
          </Link>
          <nav
            aria-label={`${organization.name}`}
            className="flex flex-wrap gap-x-5 gap-y-1 text-sm"
          >
            {content.trips.enabled && (
              <a href="#trips" className="underline-offset-4 hover:underline">
                Trips
              </a>
            )}
            {questions.length > 0 && (
              <a href="#faq" className="underline-offset-4 hover:underline">
                FAQ
              </a>
            )}
            <Link href={`/b/${slug}/find`} className="underline-offset-4 hover:underline">
              Find my booking
            </Link>
          </nav>
        </div>
      </header>

      <section
        aria-labelledby="cover-heading"
        className="bg-[var(--site-brand)] text-white"
        data-testid="website-cover"
      >
        <div className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-16 sm:px-6 sm:py-24">
          <h1
            id="cover-heading"
            className={`${heading} max-w-3xl text-4xl break-words sm:text-5xl lg:text-6xl`}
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

      {about && (
        <Section id="about" title={`About ${organization.name}`} tinted={tinted('about')}>
          <p className="max-w-3xl text-base break-words whitespace-pre-line sm:text-lg">
            {content.about.body}
          </p>
        </Section>
      )}

      {content.trips.enabled && (
        <section
          id="trips"
          className={`scroll-mt-4 ${tinted('trips') ? 'bg-[var(--site-tint)]' : ''}`}
          data-testid="website-trips"
        >
          <div className="mx-auto w-full max-w-5xl px-4 py-12 sm:px-6 sm:py-16">
            <TripList slug={slug} catalog={catalog} headingClassName={sectionHeading} />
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
        <Section id="faq" title="Questions" tinted={tinted('faq')}>
          <div className="max-w-3xl divide-y rounded-lg border bg-card">
            {questions.map((item, index) => (
              <details key={index} className="group px-5 py-4">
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
    </div>
  );
}

const EXTERNAL = { target: '_blank', rel: 'noopener noreferrer nofollow ugc' } as const;
const footerLink = 'underline-offset-4 hover:underline';

/**
 * The website's own footer, in place of Kumpas's (ADR-0017): built from the business's name and
 * its business details: contact details and links, so there is nothing more to fill in.
 */
function BusinessFooter({
  slug,
  name,
  profile,
}: {
  slug: string;
  name: string;
  profile: OrganizationProfile;
}) {
  const mailto = profile.contactEmail ? mailtoHref(profile.contactEmail) : null;
  const social = [
    { label: 'Facebook', url: safeHttpsUrl(profile.facebookUrl) },
    { label: 'Instagram', url: safeHttpsUrl(profile.instagramUrl) },
    { label: 'Website', url: safeHttpsUrl(profile.websiteUrl) },
  ].filter((link): link is { label: string; url: URL } => link.url !== null);
  return (
    <footer className="mt-auto bg-[var(--site-brand)] text-white" data-testid="website-footer">
      <div className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-10 text-sm sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="grid gap-2">
            <p className={`${heading} text-lg break-words`}>{name}</p>
            {(profile.contactPhone || mailto) && (
              <p className="flex flex-wrap gap-x-4 gap-y-1">
                {profile.contactPhone && (
                  <a href={telHref(profile.contactPhone)} className={footerLink}>
                    {profile.contactPhone}
                  </a>
                )}
                {mailto && (
                  <a href={mailto} className={`${footerLink} break-all`}>
                    {profile.contactEmail}
                  </a>
                )}
              </p>
            )}
          </div>
          <nav aria-label={`${name} links`} className="flex flex-wrap gap-x-5 gap-y-2">
            <Link href={`/b/${slug}/find`} className={footerLink}>
              Find my booking
            </Link>
            {social.map((link) => (
              <a key={link.label} href={link.url.href} {...EXTERNAL} className={footerLink}>
                {link.label}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ))}
          </nav>
        </div>
        <p className="text-xs">
          © {new Date().getFullYear()} {name}
        </p>
      </div>
    </footer>
  );
}
