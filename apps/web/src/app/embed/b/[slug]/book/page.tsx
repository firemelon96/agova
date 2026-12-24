import type { Metadata } from 'next';
import { BookView } from '@/app/b/[slug]/(pages)/book/book-view';

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const rental = (await searchParams)['rental'] !== undefined;
  return { title: rental ? 'Book your rental' : 'Book your trip' };
}

/** The widget's booking form (ADR-0006). */
export default async function EmbedBookPage({ params, searchParams }: Props) {
  const { slug } = await params;
  return <BookView slug={slug} query={await searchParams} channel="embed" />;
}
