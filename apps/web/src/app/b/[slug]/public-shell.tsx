import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { Notice } from '@/components/notice';
import { loadCatalog, loadWebsite } from './data';
import { cn } from '@/lib/utils';
import { getServerEnv } from '@/env';
import { guestBase } from '@/lib/own-domain';
import { homeOf } from '@/lib/public-paths';
import { BusinessFooter, SiteFrame, SiteHeader } from './site-chrome';

/**
 * The page's column: the header's width and side padding, so every page's left edge lines up
 * with the header's. Pages with little in them (find my booking, a booking) keep their own
 * content narrower inside it.
 */
const MAIN = 'mx-auto grid w-full max-w-5xl content-start gap-6 px-4 pt-6 pb-12 sm:px-6 sm:pt-8';

/**
 * A business's public booking page (ADR-0004 slice 2): its name, and the page below it. Used by
 * the trip list and every page under it. With a published website (ADR-0017), the pages under
 * it (trip, booking, "find my booking") take the website's colour, heading font, header and
 * footer instead, and Kumpas's are hidden (owner decision, 2026-12-12).
 */
export async function PublicShell({ slug, children }: { slug: string; children: ReactNode }) {
  const [catalog, website] = await Promise.all([loadCatalog(slug), loadWebsite(slug)]);
  if (catalog.state === 'not-found') notFound();
  if (catalog.state === 'ok' && website) {
    const { content } = website;
    return (
      <SiteFrame content={content} headings>
        <SiteHeader
          slug={slug}
          name={catalog.organization.name}
          trips={content.trips.enabled}
          faq={content.faq.enabled && content.faq.items.length > 0}
          logo={website.images.logo}
          mediaOrigin={getServerEnv().MEDIA_PUBLIC_URL}
        />
        <main className={cn(MAIN, 'flex-1')}>{children}</main>
        <BusinessFooter
          slug={slug}
          name={catalog.organization.name}
          profile={catalog.organization.profile}
        />
      </SiteFrame>
    );
  }
  const base = await guestBase(slug);
  return (
    <main className={MAIN}>
      {catalog.state === 'ok' ? (
        <>
          <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 border-b pb-4">
            <div className="grid min-w-0 gap-1">
              <Link
                href={homeOf(base)}
                className="font-heading text-2xl font-semibold tracking-tight break-words hover:underline"
              >
                {catalog.organization.name}
              </Link>
              {catalog.organization.profile.slogan && (
                <p className="text-sm break-words text-muted-foreground" data-testid="slogan">
                  {catalog.organization.profile.slogan}
                </p>
              )}
            </div>
            <Link
              href={`${base}/find`}
              className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Find my booking
            </Link>
          </header>
          {children}
        </>
      ) : (
        <Notice tone="error">
          This booking page is not available right now. Please try again shortly.
        </Notice>
      )}
    </main>
  );
}
