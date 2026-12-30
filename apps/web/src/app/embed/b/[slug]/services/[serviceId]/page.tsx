import type { Metadata } from 'next';
import { findRental, RentalView } from '@/app/b/[slug]/(pages)/services/[serviceId]/rental-view';
import { findService, ServiceView } from '@/app/b/[slug]/(pages)/services/[serviceId]/service-view';
import { findStay, StayView } from '@/app/b/[slug]/(pages)/services/[serviceId]/stay-view';

interface Props {
  params: Promise<{ slug: string; serviceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, serviceId } = await params;
  const found =
    (await findService(slug, serviceId)) ??
    (await findRental(slug, serviceId)) ??
    (await findStay(slug, serviceId));
  return { title: found ? `Book ${found.service.name}` : 'Book online' };
}

/** The widget's first page: one trip's dates and start times (ADR-0006), one rental (ADR-0021), or a
 * place to stay (ADR-0022). */
export default async function EmbedServicePage({ params, searchParams }: Props) {
  const { slug, serviceId } = await params;
  const query = await searchParams;
  if (await findStay(slug, serviceId)) {
    return <StayView slug={slug} serviceId={serviceId} channel="embed" />;
  }
  return (await findRental(slug, serviceId)) ? (
    <RentalView slug={slug} serviceId={serviceId} channel="embed" />
  ) : (
    <ServiceView slug={slug} serviceId={serviceId} query={query} channel="embed" />
  );
}
