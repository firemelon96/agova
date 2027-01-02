import type { OrganizationProfile, StoredImage, WebsiteContent } from '@agova/validation';
import { Lora } from 'next/font/google';
import Image from 'next/image';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { mailtoHref, safeHttpsUrl, telHref } from '@/lib/business-profile';
import { isResizable } from '@/lib/photos';
import { BRAND_COLOURS } from '@/lib/website';
import { guestBase } from '@/lib/own-domain';
import { homeOf } from '@/lib/public-paths';
import { siteHeading } from './site-heading';

// A published website's look (ADR-0017): its colour, heading font, header and footer. Drawn on
// the website itself and on every public page under it (trip, booking, "find my booking"), so a
// guest stays on the business's site from the first page to the booking (owner decision,
// 2026-12-12). Colours and fonts come only from the fixed maps, never from stored values.

// Self-hosted by Next.js at build time, like the app's own fonts.
const serif = Lora({ subsets: ['latin'], variable: '--font-site-serif', display: 'swap' });

const HEADING_FONTS = {
  modern: 'var(--font-space-grotesk)',
  classic: 'var(--font-site-serif)',
} as const;

const column = (wide: boolean) => (wide ? 'max-w-[1248px]' : 'max-w-5xl');

/**
 * The website's colours and fonts for what is inside. Buttons, links styled as primary and focus
 * rings take the brand colour. `data-own-chrome` hides Kumpas's header and footer.
 */
export function SiteFrame({
  content,
  headings = false,
  children,
}: {
  content: Pick<WebsiteContent, 'brandColour' | 'fontPairing'>;
  /** Draw every h1 to h3 inside in the heading font, for pages not written for the site. */
  headings?: boolean;
  children: ReactNode;
}) {
  const colour = BRAND_COLOURS[content.brandColour];
  const style = {
    '--site-brand': colour.base,
    '--site-tint': colour.tint,
    '--site-heading': HEADING_FONTS[content.fontPairing],
    '--primary': colour.base,
    '--primary-foreground': '#ffffff',
    '--ring': colour.base,
  } as CSSProperties;
  return (
    <div
      className={`${serif.variable} flex flex-1 flex-col ${headings ? '[&_:is(h1,h2,h3)]:[font-family:var(--site-heading)]' : ''}`}
      style={style}
      data-testid="website"
      data-own-chrome=""
    >
      {children}
    </div>
  );
}

/**
 * The website's header: the business's logo and name, home, and its sections and "Find my
 * booking". The logo stands beside the name, which stays as text for every guest and reader.
 */
export async function SiteHeader({
  slug,
  name,
  trips,
  faq,
  logo = null,
  mediaOrigin,
  wide = false,
}: {
  slug: string;
  name: string;
  /** Whether the site shows its Trips and FAQ sections, to link to them. */
  trips: boolean;
  faq: boolean;
  logo?: StoredImage | null;
  /** The bucket's public origin, whose photos Next.js may resize (ADR-0018). */
  mediaOrigin?: string;
  /** As wide as the website's home; the pages under it are narrower. */
  wide?: boolean;
}) {
  const base = await guestBase(slug);
  const home = homeOf(base);
  return (
    <header className="border-b" data-testid="website-header">
      <div
        className={`mx-auto flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-4 sm:px-6 ${column(wide)}`}
      >
        <Link
          href={home}
          className={`${siteHeading} flex min-w-0 items-center gap-3 text-xl break-words hover:underline`}
          data-testid="website-name"
        >
          {logo && (
            <Image
              src={logo.url}
              // The name beside it says whose logo it is.
              alt=""
              width={logo.width}
              height={logo.height}
              sizes="160px"
              preload
              unoptimized={!isResizable(logo.url, mediaOrigin)}
              className="h-10 w-auto max-w-40 shrink-0 object-contain"
              data-testid="website-logo"
            />
          )}
          <span className="min-w-0">{name}</span>
        </Link>
        <nav aria-label={name} className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {trips && (
            <Link href={`${home}#trips`} className="underline-offset-4 hover:underline">
              Trips
            </Link>
          )}
          {faq && (
            <Link href={`${home}#faq`} className="underline-offset-4 hover:underline">
              FAQ
            </Link>
          )}
          <Link href={`${base}/find`} className="underline-offset-4 hover:underline">
            Find my booking
          </Link>
        </nav>
      </div>
    </header>
  );
}

const EXTERNAL = { target: '_blank', rel: 'noopener noreferrer nofollow ugc' } as const;
const footerLink = 'underline-offset-4 hover:underline';

/**
 * The website's own footer, in place of Kumpas's (ADR-0017): built from the business's name and
 * its business details: contact details and links, so there is nothing more to fill in.
 */
export async function BusinessFooter({
  slug,
  name,
  profile,
  wide = false,
}: {
  slug: string;
  name: string;
  profile: OrganizationProfile;
  /** As wide as the website's home; the pages under it are narrower. */
  wide?: boolean;
}) {
  const mailto = profile.contactEmail ? mailtoHref(profile.contactEmail) : null;
  const social = [
    { label: 'Facebook', url: safeHttpsUrl(profile.facebookUrl) },
    { label: 'Instagram', url: safeHttpsUrl(profile.instagramUrl) },
    { label: 'Website', url: safeHttpsUrl(profile.websiteUrl) },
  ].filter((link): link is { label: string; url: URL } => link.url !== null);
  return (
    <footer className="mt-auto bg-[var(--site-brand)] text-white" data-testid="website-footer">
      <div className={`mx-auto grid w-full gap-6 px-4 py-10 text-sm sm:px-6 ${column(wide)}`}>
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="grid gap-2">
            <p className={`${siteHeading} text-lg break-words`}>{name}</p>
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
            <Link href={`${await guestBase(slug)}/find`} className={footerLink}>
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
