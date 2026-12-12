import type { Metadata } from 'next';
import { BookingView } from './booking-view';

// The link carries the booking's token: never send it as a referrer, never index the page.
// next.config.ts also sends Referrer-Policy: no-referrer for these pages.
export const metadata: Metadata = {
  title: 'Your booking',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

interface Props {
  params: Promise<{ slug: string; reference: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function GuestBookingPage({ params, searchParams }: Props) {
  const { slug, reference } = await params;
  return (
    <BookingView slug={slug} reference={reference} query={await searchParams} channel="page" />
  );
}
