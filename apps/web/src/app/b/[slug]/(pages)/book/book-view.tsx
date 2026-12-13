import { departureKey, departureKeySchema, localDateSchema } from '@agova/validation';
import { Notice } from '@/components/notice';
import { departureTimeLabel, formatLocalDate } from '@/lib/departures';
import { tripDates } from '@/lib/public-dates';
import { getPublicDepartures } from '@/lib/public';
import { departureOffer } from '@/lib/public-availability';
import { BookingPolicies } from '../../business-details';
import { loadCatalog, publicContext } from '../../data';
import { notBookableMessage } from '../../price-list';
import { publicBase, type PublicChannel } from '@/lib/public-paths';
import { cn } from '@/lib/utils';
import { BackLink } from '../../back-link';
import { GuestBookingForm } from './guest-booking-form';

/** The guest's booking form for one departure (ADR-0004 slice 2), hosted or in the widget. */
export async function BookView({
  slug,
  query,
  channel,
}: {
  slug: string;
  query: Record<string, string | string[] | undefined>;
  channel: PublicChannel;
}) {
  const catalog = await loadCatalog(slug);
  if (catalog.state !== 'ok') return null;
  const home = publicBase(slug, channel);
  // The departure, or an open date's start (ADR-0015), as departureKey names it.
  const departureParam = departureKeySchema.safeParse(query['departure']);
  const date = localDateSchema.safeParse(query['date']);

  // The widget has no page of all trips; the business's site closes it instead.
  const back = channel === 'page' ? <BackLink href={home}>All trips</BackLink> : null;
  const unavailable = (message: string) => (
    <div className="grid max-w-3xl gap-6">
      {back}
      <Notice tone="info">{message}</Notice>
    </div>
  );
  if (!departureParam.success || !date.success) {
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
  const departure = result.departures.find((d) => departureKey(d) === query['departure']);
  const service = departure && catalog.services.find((s) => s.id === departure.serviceId);
  if (!departure || !service) {
    return unavailable('This departure is no longer open for booking. Please pick another time.');
  }
  if (!service.bookableOnline) {
    return unavailable(notBookableMessage(service, catalog.organization.name));
  }
  const offer = departureOffer(service, departure);
  // A package's other days follow from its start date (ADR-0015 decision 5).
  const trip = tripDates(service, departure.localDate);
  if (!offer.shared && !offer.private) {
    if (!service.joinerEnabled || departure.seatsLeft === 0) {
      return unavailable(
        departure.privateAvailable
          ? `A private trip on this departure is booked with ${catalog.organization.name}. Please contact them or pick another time.`
          : service.joinerEnabled
            ? 'This departure is full. Please pick another time.'
            : 'This departure is not available. Please pick another time.',
      );
    }
    return unavailable(
      `The seats left on this departure can only be booked with ${catalog.organization.name} right now. Please contact them or pick another time.`,
    );
  }

  // The hosted page on a wide screen: the form beside the total and the Book button, as the
  // trip page has its prices beside the details. The widget keeps one column.
  const wide = channel === 'page';
  return (
    <div className="grid min-w-0 gap-6">
      <div className="grid gap-3">
        <BackLink
          href={`${home}/services/${service.id}?${new URLSearchParams({ date: departure.localDate })}`}
        >
          Other times
        </BackLink>
        <section aria-labelledby="book-heading" className="grid gap-1">
          <h2
            id="book-heading"
            className={cn(
              'text-xl font-semibold tracking-tight break-words',
              wide && 'lg:text-3xl',
            )}
          >
            {service.name}
          </h2>
          <p className="text-sm text-muted-foreground">
            {trip.end === trip.start
              ? formatLocalDate(departure.localDate)
              : `${formatLocalDate(trip.start)} to ${formatLocalDate(trip.end)}`}{' '}
            at {departureTimeLabel(departure)} · {offer.label}
          </p>
        </section>
      </div>
      <GuestBookingForm
        wide={wide}
        before={<BookingPolicies profile={catalog.organization.profile} />}
        slug={slug}
        businessName={catalog.organization.name}
        currency={catalog.organization.currency}
        service={service}
        departure={departure}
        offer={offer}
        channel={channel}
      />
    </div>
  );
}
