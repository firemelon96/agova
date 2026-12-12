import type { Metadata } from 'next';
import { findService, ServiceView } from '@/app/b/[slug]/(pages)/services/[serviceId]/service-view';

interface Props {
  params: Promise<{ slug: string; serviceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, serviceId } = await params;
  const found = await findService(slug, serviceId);
  return { title: found ? `Book ${found.service.name}` : 'Book online' };
}

/** The widget's first page: one trip's dates and start times (ADR-0006). */
export default async function EmbedServicePage({ params, searchParams }: Props) {
  const { slug, serviceId } = await params;
  return (
    <ServiceView slug={slug} serviceId={serviceId} query={await searchParams} channel="embed" />
  );
}
