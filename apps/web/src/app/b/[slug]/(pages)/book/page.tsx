import type { Metadata } from 'next';
import { BookView } from './book-view';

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

export default async function PublicBookPage({ params, searchParams }: Props) {
  const { slug } = await params;
  return <BookView slug={slug} query={await searchParams} channel="page" />;
}
