import {
  localDateSchema,
  SCHEDULE_AHEAD_MAX_DAYS,
  serviceIdSchema,
  departureKey,
} from '@agova/validation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActivityIcon } from '@/components/activity-icon';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { activityLabel } from '@/lib/activities';
import { addDays, departureTimeLabel, formatLocalDate, todayIn } from '@/lib/departures';
import { getPublicDepartures } from '@/lib/public';
import {
  DATE_CARDS,
  cardLabel,
  dateWindow,
  daySummaries,
  tripDates,
  weekdayOf,
  type DaySummary,
} from '@/lib/public-dates';
import { departureOffer } from '@/lib/public-availability';
import { formatTourDuration, tourTypeLabel, tripCardPrice } from '@/lib/services';
import { loadCatalog, publicContext } from '../../../data';
import { bookVerb, notBookableMessage, PriceList } from '../../../price-list';
import { TourDetails } from '@/components/tour-details';
import { cn } from '@/lib/utils';
import { homeOf, type PublicChannel } from '@/lib/public-paths';
import { getServerEnv } from '@/env';
import { guestBase } from '@/lib/own-domain';
import { adultsParam } from '@/lib/website-home';
import { BackLink } from '../../../back-link';
import { KeyFacts } from '../../../key-facts';
import { TripPhotos } from './trip-photos';
import { DatePicker } from './date-picker';

export async function findService(slug: string, serviceId: string) {
  const catalog = await loadCatalog(slug);
  if (catalog.state !== 'ok' || !serviceIdSchema.safeParse(serviceId).success) return null;
  const service = catalog.services.find((s) => s.id === serviceId);
  return service ? { catalog, service } : null;
}

/**
 * One trip, on the hosted page or in the widget (ADR-0006): guests pick a date from the date cards or the date picker, then a start time
 * (ADR-0015 decision 7). For a package the start date sets its other days (decision 5).
 */
export async function ServiceView({
  slug,
  serviceId,
  query,
  channel,
}: {
  slug: string;
  serviceId: string;
  query: Record<string, string | string[] | undefined>;
  channel: PublicChannel;
}) {
  const found = await findService(slug, serviceId);
  if (!found) notFound();
  const { catalog, service } = found;
  const { organization } = catalog;

  const today = todayIn(organization.timezone);
  const last = addDays(today, SCHEDULE_AHEAD_MAX_DAYS);
  const asked = (key: string) => {
    const parsed = localDateSchema.safeParse(query[key]);
    return parsed.success ? parsed.data : undefined;
  };
  const picked = dateWindow(today, last, { from: asked('from'), date: asked('date') });
  const { from, to } = picked;
  const { apiBaseUrl, forwardedFor } = await publicContext();
  const result = await getPublicDepartures(apiBaseUrl, forwardedFor, slug, {
    from,
    to,
    serviceId: service.id,
  });

  const root = await guestBase(slug, channel);
  const base = `${root}/services/${service.id}`;
  // The group chosen on the website's home goes along to the booking form.
  const adults = adultsParam(query['adults']);
  const group: Record<string, string> = adults === null ? {} : { adults: String(adults) };
  const link = (params: Record<string, string>) =>
    `${base}?${new URLSearchParams({ ...params, ...group })}`;
  const bookable = service.bookableOnline;
  const days = result.state === 'ok' ? daySummaries(from, to, result.departures, service) : [];
  // The date asked for, else the first date with a start to book.
  const date = picked.date ?? days.find((d) => d.state === 'open')?.date ?? null;
  const trip = date ? tripDates(service, date) : null;
  const starts =
    result.state === 'ok' && date ? result.departures.filter((d) => d.localDate === date) : [];
  const earlier = addDays(from, -DATE_CARDS) < today ? today : addDays(from, -DATE_CARDS);

  // The hosted page on a wide screen: details beside a price card, and the dates below them
  // (owner decision, 2026-12-13). Phones, and the widget over the business's own site, keep
  // one column.
  const wide = channel === 'page';
  // The widget opens from the business's own site, which already shows the trip's photos and
  // story: it shows only what booking needs, so it never shows other pictures or words than the
  // site's (owner decision, 2026-12-13). Prices, fees and the deposit stay: guests book on them.
  const details = channel === 'page';
  const price = tripCardPrice(service, organization.currency);

  return (
    // minmax(0, 1fr): the date cards scroll inside the page instead of widening it.
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <div className="grid gap-3">
        {/* The widget opens on one trip, over the business's own site: no way out to the rest. */}
        {channel === 'page' && <BackLink href={`${homeOf(root)}#trips`}>All trips</BackLink>}
        <section aria-labelledby="service-heading" className="grid gap-1">
          <h2
            id="service-heading"
            className={cn(
              'text-xl font-semibold tracking-tight break-words',
              wide && 'lg:text-3xl',
            )}
          >
            {service.name}
          </h2>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {details && service.activity && (
              <span
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--site-tint,var(--color-accent))] px-3 py-1 font-semibold text-primary"
                data-testid="trip-activity"
              >
                <ActivityIcon activity={service.activity} className="size-4" />
                {activityLabel(service.activity)}
              </span>
            )}
            <span>
              {tourTypeLabel(service.tourType)} · {formatTourDuration(service)}
            </span>
          </p>
        </section>
      </div>
      {details && (
        <TripPhotos
          name={service.name}
          photos={service.photos}
          video={service.video}
          price={price && [price.amount, price.unit].filter(Boolean).join(' ')}
          fact={service.keyFacts[0] ?? null}
          mediaOrigin={getServerEnv().MEDIA_PUBLIC_URL}
          wide={wide}
        />
      )}
      <div
        className={cn(
          'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6',
          wide && 'lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-x-10',
        )}
      >
        {details && service.description && (
          <p
            className={cn(
              'text-sm break-words whitespace-pre-line',
              wide && 'lg:col-start-1 lg:text-base',
            )}
          >
            {service.description}
          </p>
        )}
        <aside
          aria-label="Prices"
          className={cn(
            'grid gap-4',
            wide &&
              'lg:sticky lg:top-6 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:rounded-xl lg:border lg:bg-card lg:p-5 lg:shadow-sm',
          )}
        >
          <PriceList service={service} currency={organization.currency} />
          {wide && (
            <Button asChild size="lg" className="hidden w-full lg:inline-flex">
              <a href="#availability">See availability</a>
            </Button>
          )}
        </aside>
        {details && (
          <div className={cn('grid min-w-0 gap-6 empty:hidden', wide && 'lg:col-start-1')}>
            {service.keyFacts.length > 0 && (
              <section
                aria-labelledby="key-facts-heading"
                className="grid gap-3 rounded-xl bg-[var(--site-tint,var(--color-accent))] p-4 sm:p-5"
              >
                <h3 id="key-facts-heading" className="font-semibold">
                  Good to know
                </h3>
                <KeyFacts facts={service.keyFacts} />
              </section>
            )}
            <TourDetails service={service} />
          </div>
        )}
      </div>

      <section
        id="availability"
        // Takes the focus when a guest comes here from the video.
        tabIndex={-1}
        aria-labelledby="dates-heading"
        className={cn(
          'grid min-w-0 scroll-mt-6 outline-none grid-cols-[minmax(0,1fr)] gap-3',
          wide && 'lg:rounded-xl lg:border lg:bg-card lg:p-6',
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="dates-heading" className="font-semibold">
            Choose a date
          </h3>
          <DatePicker
            base={base}
            keep={group}
            today={today}
            last={last}
            date={date}
            operatingWeekdays={service.operatingWeekdays}
            closedDates={service.closedDates}
            tourType={service.tourType}
            durationDays={service.durationDays}
          />
        </div>
        {!bookable && <Notice tone="info">{notBookableMessage(service, organization.name)}</Notice>}
        {result.state !== 'ok' ? (
          <Notice tone="error">
            We could not load the dates right now. Please try again shortly.
          </Notice>
        ) : (
          <>
            <nav aria-label="Dates" className="flex items-center gap-2">
              {from > today && (
                <Button asChild variant="ghost" size="icon" className="shrink-0">
                  <Link href={link({ from: earlier })} aria-label="Earlier dates">
                    <ChevronLeft aria-hidden="true" />
                  </Link>
                </Button>
              )}
              <ul
                className="flex min-w-0 flex-1 snap-x gap-2 overflow-x-auto pb-2"
                data-testid="date-cards"
              >
                {days.map((day) => (
                  <li key={day.date} className="snap-start">
                    <DateCard
                      day={day}
                      selected={day.date === date}
                      tripPart={
                        trip === null || day.date <= trip.start || day.date > trip.end
                          ? null
                          : day.date === trip.end
                            ? 'end'
                            : 'middle'
                      }
                      href={link({ from, date: day.date })}
                    />
                  </li>
                ))}
              </ul>
              {to < last && (
                <Button asChild variant="ghost" size="icon" className="shrink-0">
                  <Link href={link({ from: addDays(from, DATE_CARDS) })} aria-label="Later dates">
                    <ChevronRight aria-hidden="true" />
                  </Link>
                </Button>
              )}
            </nav>
            {days.some((d) => d.state !== 'open') && <DateLegend />}
            {date === null ? (
              <p className="text-sm text-muted-foreground">
                No dates to book here. Try later dates or pick a date.
              </p>
            ) : (
              <section aria-labelledby="starts-heading" className="grid gap-2">
                <h4 id="starts-heading" className="text-sm font-medium">
                  {trip && trip.end !== trip.start
                    ? `${formatLocalDate(trip.start)} to ${formatLocalDate(trip.end)}`
                    : formatLocalDate(date)}
                </h4>
                {starts.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {!service.operatingWeekdays.includes(weekdayOf(date))
                      ? 'This tour does not run on this day of the week. Please pick another date.'
                      : service.closedDates.includes(date)
                        ? 'This tour is closed on this date. Please pick another date.'
                        : 'There are no start times left on this date. Please pick another date.'}
                  </p>
                ) : (
                  <ul className="grid divide-y rounded-lg border" data-testid="public-departures">
                    {starts.map((d) => {
                      const offer = departureOffer(service, d);
                      return (
                        <li
                          key={departureKey(d)}
                          className="flex items-center justify-between gap-3 p-3"
                        >
                          <div>
                            <p className="font-semibold tabular-nums">{departureTimeLabel(d)}</p>
                            <p className="text-sm text-muted-foreground">{offer.label}</p>
                          </div>
                          {bookable && (offer.shared || offer.private) && (
                            <Button asChild size="sm">
                              <Link
                                href={`${root}/book?${new URLSearchParams({ departure: departureKey(d), date: d.localDate, ...group })}`}
                                aria-label={`${bookVerb(service)} ${service.name} on ${formatLocalDate(d.localDate)}, ${departureTimeLabel(d)}`}
                              >
                                {bookVerb(service)}
                              </Link>
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </section>
    </div>
  );
}

const STATE_LABEL: Record<DaySummary['state'], string> = {
  open: 'Open',
  full: 'Fully booked',
  closed: 'Closed',
};

/**
 * Shown under the date cards when some are full or closed (owner decision, 2026-12-14, from the
 * wireframes): what each look means. The cards' names already say it to screen readers.
 */
function DateLegend() {
  const swatch = 'size-3.5 rounded-sm border';
  return (
    <div
      aria-hidden="true"
      className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground"
      data-testid="date-legend"
    >
      <span className="inline-flex items-center gap-1.5">
        <span className={cn(swatch, 'bg-card')} />
        Open
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className={cn(swatch, 'border-destructive/30 bg-destructive-subtle')} />
        Full: no seats left to book online
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className={cn(swatch, 'border-dashed bg-muted')} />
        Closed: no trip that day
      </span>
    </div>
  );
}

/**
 * One date card: its weekday, day and month. A full or closed date says so in place of its month,
 * with its own look, and cannot be chosen (owner decision, 2026-12-14): a full one is tinted red,
 * a closed one dashed and struck through. Every card keeps the same size.
 */
function DateCard({
  day,
  selected,
  tripPart,
  href,
}: {
  day: DaySummary;
  /** The date chosen: the trip's start. */
  selected: boolean;
  /** Another day of the package chosen: its last day, or one between (ADR-0015 decision 5). */
  tripPart: 'middle' | 'end' | null;
  href: string;
}) {
  const label = cardLabel(day.date);
  // A day of the chosen trip shows as part of it, whatever it is on its own.
  const unavailable = !selected && tripPart === null && day.state !== 'open' ? day.state : null;
  const className = cn(
    'flex w-16 flex-col items-center rounded-lg border px-2 py-2 text-center text-sm',
    selected || tripPart === 'end'
      ? 'border-primary bg-primary text-primary-foreground'
      : tripPart === 'middle'
        ? 'border-primary/40 bg-accent text-accent-foreground'
        : unavailable === 'full'
          ? 'cursor-not-allowed border-destructive/30 bg-destructive-subtle text-muted-foreground'
          : unavailable === 'closed'
            ? 'cursor-not-allowed border-dashed bg-muted text-muted-foreground'
            : 'hover:bg-accent focus-visible:bg-accent focus-visible:outline-none',
  );
  const content = (
    <>
      <span className="text-xs">{label.weekday}</span>
      <span
        className={cn(
          'text-lg font-semibold tabular-nums',
          unavailable === 'closed' && 'line-through',
        )}
      >
        {label.day}
      </span>
      {unavailable === null ? (
        <span className="text-xs">{label.month}</span>
      ) : (
        <span
          className={cn(
            'text-xs font-semibold',
            unavailable === 'full' ? 'text-destructive-text' : 'text-muted-foreground',
          )}
        >
          {unavailable === 'full' ? 'Full' : 'Closed'}
        </span>
      )}
    </>
  );
  const name =
    tripPart === 'end'
      ? `${formatLocalDate(day.date)}, last day of the trip`
      : `${formatLocalDate(day.date)}, ${STATE_LABEL[day.state].toLowerCase()}`;
  if (unavailable !== null) {
    return (
      <span className={className} aria-label={name} aria-disabled="true">
        {content}
      </span>
    );
  }
  return (
    <Link
      href={href}
      scroll={false}
      className={className}
      aria-label={name}
      aria-current={selected ? 'date' : undefined}
    >
      {content}
    </Link>
  );
}
