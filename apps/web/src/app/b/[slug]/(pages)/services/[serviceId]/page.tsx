import type { Metadata } from 'next';
import { canonicalMetadata } from '@/lib/public-paths';
import { guestBase } from '@/lib/own-domain';
import { shareCardPath, tripShareCard } from '@/lib/share-card';
import { shareImageMetadata, shareImagePath } from '@/lib/share-image';
import { findService, ServiceView } from './service-view';

interface Props {
  params: Promise<{ slug: string; serviceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** Shown when the page's link is shared, as on Facebook or Messenger (ADR-0006 decision 6). */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, serviceId } = await params;
  const found = await findService(slug, serviceId);
  if (!found) return { title: 'Book online' };
  const { service, catalog } = found;
  const title = `${service.name} · ${catalog.organization.name}`;
  const description = (
    service.description.trim() || `Book ${service.name} with ${catalog.organization.name}.`
  )
    .replace(/\s+/g, ' ')
    .slice(0, 200);
  const photo = service.photos[0];
  const card = photo ? null : tripShareCard(catalog.organization, service);
  const share = card
    ? await shareImageMetadata(
        shareCardPath(await guestBase(slug), card, service.id),
        service.name,
        'image/png',
      )
    : await shareImageMetadata(
        photo ? shareImagePath(slug, photo.id, service.id) : null,
        service.name,
      );
  return {
    title,
    description,
    ...canonicalMetadata(catalog.ownAddress, `/services/${service.id}`),
    openGraph: {
      type: 'website',
      title,
      description,
      siteName: catalog.organization.name,
      ...share.openGraph,
    },
    twitter: { card: 'summary', title, description, ...share.twitter },
  };
}

export default async function PublicServicePage({ params, searchParams }: Props) {
  const { slug, serviceId } = await params;
  return (
    <ServiceView slug={slug} serviceId={serviceId} query={await searchParams} channel="page" />
  );
}
