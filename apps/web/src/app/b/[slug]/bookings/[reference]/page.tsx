import { bookingReferenceSchema } from '@agova/validation';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Notice } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { bookingStatusLabel, partyLabel } from '@/lib/bookings';
import { formatLocalDate } from '@/lib/departures';
import { getGuestBooking } from '@/lib/public';
import { formatMoney } from '@/lib/services';
import { isSlugShape, loadCatalog, publicContext } from '../../data';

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

/** The guest's booking, from the link they got when booking (ADR-0004 slice 2). View only. */
export default async function GuestBookingPage({ params, searchParams }: Props) {
  const { slug, reference } = await params;
  const catalog = await loadCatalog(slug);
  if (catalog.state !== 'ok') return null;
  const t = (await searchParams)['t'];
  const token = typeof t === 'string' ? t : null;
  // Only a well-formed reference reaches the API, so the path cannot be steered elsewhere.
  const ref = bookingReferenceSchema.safeParse(reference);
  const { apiBaseUrl, forwardedFor } = await publicContext();
  const result =
    token && ref.success && isSlugShape(slug)
      ? await getGuestBooking(apiBaseUrl, forwardedFor, slug, ref.data, token)
      : ({ state: 'not-found' } as const);

  if (result.state !== 'ok') {
    return (
      <div className="grid gap-4">
        <Notice tone={result.state === 'not-found' ? 'info' : 'error'}>
          {result.state === 'not-found'
            ? 'We could not find this booking. Check that you opened the whole link, or find it with your reference.'
            : 'We could not load your booking right now. Please try again shortly.'}
        </Notice>
        <div>
          <Button asChild variant="outline">
            <Link href={`/b/${slug}/find`}>Find my booking</Link>
          </Button>
        </div>
      </div>
    );
  }

  const { booking } = result;
  const cancelled = booking.status === 'CANCELLED' || booking.status === 'EXPIRED';
  return (
    <div className="grid gap-6">
      <section aria-labelledby="booking-heading" className="grid gap-4 rounded-lg border p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <h2 id="booking-heading" className="text-xl font-semibold tracking-tight">
              {cancelled ? 'Booking cancelled' : 'Your booking'}
            </h2>
            <p className="text-sm text-muted-foreground">
              Reference{' '}
              <span
                className="font-mono text-base font-semibold text-foreground"
                data-testid="reference"
              >
                {booking.reference}
              </span>
            </p>
          </div>
          <Badge
            data-testid="booking-status"
            variant={
              cancelled ? 'danger' : booking.status === 'CONFIRMED' ? 'success' : 'secondary'
            }
          >
            {bookingStatusLabel(booking.status)}
          </Badge>
        </div>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Trip</dt>
            <dd className="break-words">{booking.serviceName}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">When</dt>
            <dd>
              {formatLocalDate(booking.localDate)} at {booking.localTime}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Who</dt>
            <dd>
              {partyLabel(booking)}
              {booking.isPrivate ? ' · private trip' : ''}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Booked by</dt>
            <dd className="break-words">
              {booking.guest.name} · {booking.guest.phone}
              {booking.guest.email ? ` · ${booking.guest.email}` : ''}
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="price-heading" className="grid gap-2 rounded-lg border p-4">
        <h3 id="price-heading" className="font-semibold">
          Price
        </h3>
        {booking.price.lines.length > 0 && (
          <ul className="grid gap-1 text-sm">
            {booking.price.lines.map((l, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span>
                  {l.label}
                  {l.kind !== 'PRIVATE' ? ` × ${l.quantity}` : ''}
                  {l.collection === 'INCLUDED' ? ' (included)' : ''}
                  {l.collection === 'PAY_ON_DAY' ? ' (paid on the day)' : ''}
                </span>
                <span className="tabular-nums">{formatMoney(l.amount, booking.currency)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="flex justify-between gap-3 border-t pt-2 font-semibold">
          <span>Total</span>
          <span className="tabular-nums">
            {formatMoney(booking.price.totalAmount, booking.currency)}
          </span>
        </p>
        {!cancelled && (
          <p className="flex justify-between gap-3 text-sm" data-testid="to-pay">
            <span>To pay on the day</span>
            <span className="tabular-nums">
              {formatMoney(booking.toPayAmount, booking.currency)}
            </span>
          </p>
        )}
      </section>

      <Notice tone="info">
        Keep this page&apos;s link: it shows your booking at any time. You can also find it with
        your reference and the phone number or email you booked with. To change or cancel, contact{' '}
        {booking.businessName}.
      </Notice>
    </div>
  );
}
