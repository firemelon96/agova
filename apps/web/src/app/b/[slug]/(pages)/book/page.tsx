import type { Metadata } from 'next';
import { BookView } from './book-view';

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const rental = (await searchParams)['rental'] !== undefined;
  return { title: rental ? 'Book your rental' : 'Book your trip' };
}

export default async function PublicBookPage({ params, searchParams }: Props) {
  const { slug } = await params;
  return <BookView slug={slug} query={await searchParams} channel="page" />;
}
