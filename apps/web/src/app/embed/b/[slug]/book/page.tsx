import type { Metadata } from 'next';
import { BookView } from '@/app/b/[slug]/(pages)/book/book-view';

export const metadata: Metadata = { title: 'Book your trip' };

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** The widget's booking form (ADR-0006). */
export default async function EmbedBookPage({ params, searchParams }: Props) {
  const { slug } = await params;
  return <BookView slug={slug} query={await searchParams} channel="embed" />;
}
