import { departureIdSchema, localDateSchema } from '@agova/validation';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { formatLocalDate } from '@/lib/departures';
import { getPublicDepartures } from '@/lib/public';
import { loadCatalog, publicContext } from '../data';
import { GuestBookingForm } from './guest-booking-form';

export const metadata: Metadata = { title: 'Book your trip' };

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** The guest's booking form for one departure (ADR-0004 slice 2). */
export default async function PublicBookPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const catalog = await loadCatalog(slug);
  if (catalog.state !== 'ok') return null;
  const query = await searchParams;
  const departureId = departureIdSchema.safeParse(query['departure']);
  const date = localDateSchema.safeParse(query['date']);

  const back = (
    <div>
      <Button asChild variant="ghost" size="sm">
        <Link href={`/b/${slug}`}>← All trips</Link>
      </Button>
    </div>
  );
  const unavailable = (message: string) => (
    <div className="grid gap-6">
      {back}
      <Notice tone="info">{message}</Notice>
    </div>
  );
  if (!departureId.success || !date.success) {
    return unavailable('Pick a trip and a departure time first.');
  }

  const { apiBaseUrl, forwardedFor } = await publicContext();
  const result = await getPublicDepartures(apiBaseUrl, forwardedFor, slug, {
    from: date.data,
    to: date.data,
  });
  if (result.state !== 'ok') {
    return unavailable('We could not load this departure right now. Please try again shortly.');
  }
  const departure = result.departures.find((d) => d.id === departureId.data);
  const service = departure && catalog.services.find((s) => s.id === departure.serviceId);
  if (!departure || !service) {
    return unavailable('This departure is no longer open for booking. Please pick another time.');
  }
  if (service.confirmationMode !== 'INSTANT') {
    return unavailable(
      `This trip is booked on request. Contact ${catalog.organization.name} to book it.`,
    );
  }
  if (departure.seatsLeft === 0) {
    return unavailable('This departure is full. Please pick another time.');
  }

  return (
    <div className="grid gap-6">
      <div>
        <Button asChild variant="ghost" size="sm">
          <Link
            href={`/b/${slug}/services/${service.id}?${new URLSearchParams({ from: departure.localDate })}`}
          >
            ← Other times
          </Link>
        </Button>
      </div>
      <section aria-labelledby="book-heading" className="grid gap-1">
        <h2 id="book-heading" className="text-xl font-semibold tracking-tight break-words">
          {service.name}
        </h2>
        <p className="text-sm text-muted-foreground">
          {formatLocalDate(departure.localDate)} at {departure.localTime} · {departure.seatsLeft}{' '}
          {departure.seatsLeft === 1 ? 'seat' : 'seats'} left
        </p>
      </section>
      <GuestBookingForm
        slug={slug}
        currency={catalog.organization.currency}
        service={service}
        departure={departure}
      />
    </div>
  );
}
