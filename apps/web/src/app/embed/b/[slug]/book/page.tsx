import type { Metadata } from 'next';
import { BookView } from '@/app/b/[slug]/(pages)/book/book-view';

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const query = await searchParams;
  const what =
    query['stay'] !== undefined ? 'stay' : query['rental'] !== undefined ? 'rental' : 'trip';
  return { title: `Book your ${what}` };
}

/** The widget's booking form (ADR-0006). */
export default async function EmbedBookPage({ params, searchParams }: Props) {
  const { slug } = await params;
  return <BookView slug={slug} query={await searchParams} channel="embed" />;
}
