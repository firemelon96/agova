import type { Metadata } from 'next';
import { shareImageMetadata, shareImagePath } from '@/lib/share-image';
import { findRental, RentalView } from './rental-view';
import { findService, ServiceView } from './service-view';
import { findStay, StayView } from './stay-view';

interface Props {
  params: Promise<{ slug: string; serviceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** Shown when the page's link is shared, as on Facebook or Messenger (ADR-0006 decision 6). */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, serviceId } = await params;
  const found =
    (await findService(slug, serviceId)) ??
    (await findRental(slug, serviceId)) ??
    (await findStay(slug, serviceId));
  if (!found) return { title: 'Book online' };
  const { service, catalog } = found;
  const title = `${service.name} · ${catalog.organization.name}`;
  const description = (
    service.description.trim() || `Book ${service.name} with ${catalog.organization.name}.`
  )
    .replace(/\s+/g, ' ')
    .slice(0, 200);
  const share = await shareImageMetadata(
    service.photos[0] ? shareImagePath(slug, service.photos[0].id, service.id) : null,
    service.name,
  );
  return {
    title,
    description,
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
  const query = await searchParams;
  if (await findStay(slug, serviceId)) {
    return <StayView slug={slug} serviceId={serviceId} channel="page" />;
  }
  // A rental is booked for a period, not on a departure: it has its own page (ADR-0021).
  return (await findRental(slug, serviceId)) ? (
    <RentalView slug={slug} serviceId={serviceId} channel="page" />
  ) : (
    <ServiceView slug={slug} serviceId={serviceId} query={query} channel="page" />
  );
}
