import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getServerEnv } from '@/env';
import { guestBase } from '@/lib/own-domain';
import { canonicalMetadata } from '@/lib/public-paths';
import { businessShareCard, shareCardPath } from '@/lib/share-card';
import { shareImageMetadata, shareImagePath } from '@/lib/share-image';
import { BookingPolicies, BusinessContact } from './business-details';
import { CoastSite } from './coast-site';
import { loadCatalog, loadWebsite } from './data';
import { PublicShell } from './public-shell';
import { TripList } from './trip-list';

interface Props {
  params: Promise<{ slug: string }>;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 200);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const [catalog, website] = await Promise.all([loadCatalog(slug), loadWebsite(slug)]);
  if (catalog.state !== 'ok') return { title: 'Book online' };
  const { name, profile } = catalog.organization;
  const title = website ? name : `Book with ${name}`;
  // Shown when the page's link is shared (ADR-0006 decision 6).
  const description = oneLine(
    (website && (website.content.cover.tagline || website.content.about.body)) ||
      profile.slogan ||
      profile.description ||
      `Book a trip with ${name}.`,
  );
  // The website's cover, or else the first trip photo: the API picks the same one.
  const picture =
    website?.images.cover ?? catalog.services.find((service) => service.photos[0])?.photos[0];
  const card = picture ? null : businessShareCard(catalog.organization);
  const share = card
    ? await shareImageMetadata(shareCardPath(await guestBase(slug), card), name, 'image/png')
    : await shareImageMetadata(picture ? shareImagePath(slug, picture.id) : null, name);
  return {
    title,
    description,
    ...canonicalMetadata(catalog.ownAddress, ''),
    openGraph: { type: 'website', title, description, siteName: name, ...share.openGraph },
    twitter: { card: 'summary', title, description, ...share.twitter },
  };
}

/**
 * The business's published website (ADR-0017) or, without one, its trips open for booking
 * (ADR-0004 slice 2).
 */
export default async function PublicCatalogPage({ params }: Props) {
  const { slug } = await params;
  const [catalog, website] = await Promise.all([loadCatalog(slug), loadWebsite(slug)]);
  if (catalog.state === 'not-found') notFound();
  if (catalog.state === 'ok' && website) {
    return (
      <CoastSite
        slug={slug}
        content={website.content}
        images={website.images}
        catalog={catalog}
        mediaOrigin={getServerEnv().MEDIA_PUBLIC_URL}
      />
    );
  }

  return (
    <PublicShell slug={slug}>
      {catalog.state === 'ok' && (
        <div className="grid gap-8">
          {catalog.organization.profile.description && (
            <p className="break-words whitespace-pre-line" data-testid="business-description">
              {catalog.organization.profile.description}
            </p>
          )}
          <TripList
            slug={slug}
            catalog={catalog}
            featuredFirst
            mediaOrigin={getServerEnv().MEDIA_PUBLIC_URL}
          />
          <BookingPolicies profile={catalog.organization.profile} />
          <BusinessContact
            businessName={catalog.organization.name}
            profile={catalog.organization.profile}
          />
        </div>
      )}
    </PublicShell>
  );
}
