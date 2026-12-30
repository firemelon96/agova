import Image from 'next/image';
import Link from 'next/link';
import { departureKey, departureKeySchema, localDateSchema } from '@agova/validation';
import { Notice } from '@/components/notice';
import { arrivalTime, departureTimeLabel, formatLocalDate } from '@/lib/departures';
import { getServerEnv } from '@/env';
import {
  GUEST_FORM_STEP,
  guestBookingKind,
  guestBookingSteps,
  guestBookingSubtitle,
  payOnDayFees,
} from '@/lib/guest-booking';
import { isResizable } from '@/lib/photos';
import { tripDates } from '@/lib/public-dates';
import { readTransferGroup, transferPickQuery } from '@/lib/public-transfer';
import { getPublicDepartures } from '@/lib/public';
import { departureOffer } from '@/lib/public-availability';
import { publicServiceLine } from '@/lib/services';
import { loadCatalog, publicContext } from '../../data';
import { notBookableMessage } from '../../price-list';
import { publicBase, type PublicChannel } from '@/lib/public-paths';
import { cn } from '@/lib/utils';
import { BackLink } from '../../back-link';
import { BeforeYouBook } from './before-you-book';
import { BookingSteps } from './booking-steps';
import { GuestBookingForm } from './guest-booking-form';
import { RentalBookView } from './rental-book-view';
import { StayBookView } from './stay-book-view';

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
  // A rental's items for a period (ADR-0021): `?rental=` with the choices of its page.
  if (query['rental'] !== undefined) {
    return <RentalBookView slug={slug} catalog={catalog} query={query} channel={channel} />;
  }
  // A room or a house for some nights (ADR-0022): `?stay=`, in the same way.
  if (query['stay'] !== undefined) {
    return <StayBookView slug={slug} catalog={catalog} query={query} channel={channel} />;
  }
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
  const transfer = service.kind === 'TRANSFER';
  // A package's other days follow from its start date (ADR-0015 decision 5).
  const trip = tripDates(service, departure.localDate);
  if (!offer.shared && !offer.private) {
    if (!service.joinerEnabled || departure.seatsLeft === 0) {
      return unavailable(
        departure.privateAvailable
          ? `${transfer ? 'The whole vehicle' : 'A private trip'} on this departure is booked with ${catalog.organization.name}. Please contact them or pick another time.`
          : service.joinerEnabled
            ? 'This departure is full. Please pick another time.'
            : 'This departure is not available. Please pick another time.',
      );
    }
    return unavailable(
      `The seats left on this departure can only be booked with ${catalog.organization.name} right now. Please contact them or pick another time.`,
    );
  }

  // The hosted page on a wide screen: the form beside a card with the trip, the total and the
  // button, as the "Book a trip" design shows it. The widget keeps one column and no photo.
  const wide = channel === 'page';
  const kind = guestBookingKind(service);
  const when =
    trip.end === trip.start
      ? formatLocalDate(departure.localDate)
      : `${formatLocalDate(trip.start)} to ${formatLocalDate(trip.end)}`;
  // Back to where the guest picked this departure. A transfer's page has asked who is going and
  // how already: the form starts from that, and going back finds it again.
  const group = transfer ? readTransferGroup(query, service) : null;
  const dates = group
    ? transferPickQuery({ ...group, departure: departureKey(departure) }, departure)
    : new URLSearchParams({ date: departure.localDate }).toString();
  const datesHref = `${home}/services/${service.id}?${dates}#availability`;
  const cover = wide ? service.photos[0] : undefined;
  const { profile } = catalog.organization;
  const fees = payOnDayFees(service, catalog.organization.currency);

  const tripCard = (
    <>
      {cover && (
        <div className="relative -mx-5 -mt-5 mb-1 hidden aspect-[3/2] overflow-hidden rounded-t-xl bg-muted lg:block">
          <Image
            src={cover.url}
            // Decorative: the trip's name is the card's heading.
            alt=""
            fill
            sizes="320px"
            unoptimized={!isResizable(cover.url, getServerEnv().MEDIA_PUBLIC_URL)}
            className="object-cover"
          />
        </div>
      )}
      <div className="grid gap-1">
        <h3 className="text-lg font-semibold tracking-tight break-words">{service.name}</h3>
        <p className="text-sm text-muted-foreground">{publicServiceLine(service)}</p>
      </div>
      <div className="grid grid-cols-[auto_1fr_auto] items-baseline gap-x-3 gap-y-2 rounded-lg bg-muted/60 p-3 text-sm">
        <dl className="contents">
          <dt className="text-muted-foreground">Date</dt>
          <dd className="font-medium">{when}</dd>
          <dt className="col-start-1 text-muted-foreground">Leaves</dt>
          <dd className="font-medium">{departureTimeLabel(departure)}</dd>
          {transfer && (
            <>
              <dt className="col-start-1 text-muted-foreground">Arrives</dt>
              <dd className="font-medium">
                about {arrivalTime(departure.localTime, service.durationMinutes)}
              </dd>
            </>
          )}
        </dl>
        <Link
          href={datesHref}
          className={cn(
            'col-start-3 row-start-1 self-center font-medium text-primary underline-offset-4 hover:underline',
            transfer ? 'row-span-3' : 'row-span-2',
          )}
        >
          Change<span className="sr-only"> the date or time</span>
        </Link>
      </div>
    </>
  );

  return (
    <div className="grid min-w-0 gap-6">
      <BackLink href={datesHref}>{service.name}</BackLink>
      <BookingSteps
        steps={guestBookingSteps(
          kind,
          trip.end === trip.start
            ? `${formatLocalDate(departure.localDate)} · ${departure.localTime}`
            : formatLocalDate(trip.start),
        )}
        current={GUEST_FORM_STEP}
        backHref={datesHref}
        compact={!wide}
      />
      <section aria-labelledby="book-heading" className="grid gap-1">
        <h2
          id="book-heading"
          className={cn('text-xl font-semibold tracking-tight', wide && 'lg:text-3xl')}
        >
          {transfer ? 'Book your transfer' : 'Book your trip'}
        </h2>
        <p className="text-sm text-muted-foreground">
          {guestBookingSubtitle(kind, catalog.organization.name, transfer)}
        </p>
      </section>
      <GuestBookingForm
        wide={wide}
        tripCard={tripCard}
        after={<BeforeYouBook profile={profile} fees={fees} />}
        slug={slug}
        businessName={catalog.organization.name}
        currency={catalog.organization.currency}
        service={service}
        departure={departure}
        offer={offer}
        group={group}
        channel={channel}
      />
    </div>
  );
}
