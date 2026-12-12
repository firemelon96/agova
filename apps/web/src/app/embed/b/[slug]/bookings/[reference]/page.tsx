import type { Metadata } from 'next';
import { BookingView } from '@/app/b/[slug]/(pages)/bookings/[reference]/booking-view';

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

/**
 * The widget's booking page (ADR-0006): in the frame while the guest pays in another tab, and in
 * that tab when PayMongo sends the guest back.
 */
export default async function EmbedBookingPage({ params, searchParams }: Props) {
  const { slug, reference } = await params;
  return (
    <BookingView slug={slug} reference={reference} query={await searchParams} channel="embed" />
  );
}
