import {
  localDateSchema,
  SCHEDULE_AHEAD_MAX_DAYS,
  serviceIdSchema,
  departureKey,
} from '@agova/validation';
import type { Metadata } from 'next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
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
import { formatTourDuration, tourTypeLabel } from '@/lib/services';
import { loadCatalog, publicContext } from '../../data';
import { bookVerb, notBookableMessage, PriceList } from '../../price-list';
import { TourDetails } from '@/components/tour-details';
import { cn } from '@/lib/utils';
import { DatePicker } from './date-picker';

interface Props {
  params: Promise<{ slug: string; serviceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

async function findService(slug: string, serviceId: string) {
  const catalog = await loadCatalog(slug);
  if (catalog.state !== 'ok' || !serviceIdSchema.safeParse(serviceId).success) return null;
  const service = catalog.services.find((s) => s.id === serviceId);
  return service ? { catalog, service } : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, serviceId } = await params;
  const found = await findService(slug, serviceId);
  return {
    title: found ? `${found.service.name} · ${found.catalog.organization.name}` : 'Book online',
  };
}

/**
 * One trip: guests pick a date from the date cards or the date picker, then a start time
 * (ADR-0015 decision 7). For a package the start date sets its other days (decision 5).
 */
export default async function PublicServicePage({ params, searchParams }: Props) {
  const { slug, serviceId } = await params;
  const found = await findService(slug, serviceId);
  if (!found) notFound();
  const { catalog, service } = found;
  const { organization } = catalog;

  const today = todayIn(organization.timezone);
  const last = addDays(today, SCHEDULE_AHEAD_MAX_DAYS);
  const query = await searchParams;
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

  const base = `/b/${slug}/services/${service.id}`;
  const link = (params: Record<string, string>) => `${base}?${new URLSearchParams(params)}`;
  const bookable = service.bookableOnline;
  const days = result.state === 'ok' ? daySummaries(from, to, result.departures, service) : [];
  // The date asked for, else the first date with a start to book.
  const date = picked.date ?? days.find((d) => d.state === 'open')?.date ?? null;
  const trip = date ? tripDates(service, date) : null;
  const starts =
    result.state === 'ok' && date ? result.departures.filter((d) => d.localDate === date) : [];
  const earlier = addDays(from, -DATE_CARDS) < today ? today : addDays(from, -DATE_CARDS);

  return (
    // minmax(0, 1fr): the date cards scroll inside the page instead of widening it.
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <div>
        <Button asChild variant="ghost" size="sm">
          <Link href={`/b/${slug}`}>← All trips</Link>
        </Button>
      </div>
      <section aria-labelledby="service-heading" className="grid gap-3">
        <h2 id="service-heading" className="text-xl font-semibold tracking-tight break-words">
          {service.name}
        </h2>
        <p className="text-sm text-muted-foreground">
          {tourTypeLabel(service.tourType)} · {formatTourDuration(service)}
        </p>
        {service.description && (
          <p className="text-sm break-words whitespace-pre-line">{service.description}</p>
        )}
        <PriceList service={service} currency={organization.currency} />
      </section>
      <TourDetails service={service} />

      <section
        aria-labelledby="dates-heading"
        className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="dates-heading" className="font-semibold">
            Choose a date
          </h3>
          <DatePicker
            base={base}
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
                                href={`/b/${slug}/book?${new URLSearchParams({ departure: departureKey(d), date: d.localDate })}`}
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
  full: 'Full',
  closed: 'Closed',
};

/** One date card: its weekday, day and month, and whether it can be booked. */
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
  const className = cn(
    'flex w-16 flex-col items-center rounded-lg border px-2 py-2 text-center text-sm',
    selected || tripPart === 'end'
      ? 'border-primary bg-primary text-primary-foreground'
      : tripPart === 'middle'
        ? 'border-primary/40 bg-accent text-accent-foreground'
        : day.state === 'closed'
          ? 'text-muted-foreground'
          : 'hover:bg-accent focus-visible:bg-accent focus-visible:outline-none',
  );
  const content = (
    <>
      <span className="text-xs">{label.weekday}</span>
      <span className="text-lg font-semibold tabular-nums">{label.day}</span>
      <span className="text-xs">{label.month}</span>
      <span
        className={cn(
          'mt-1 text-[11px]',
          !selected && tripPart !== 'end' && 'text-muted-foreground',
        )}
      >
        {tripPart === 'end' ? 'Trip ends' : STATE_LABEL[day.state]}
      </span>
    </>
  );
  const name =
    tripPart === 'end'
      ? `${formatLocalDate(day.date)}, last day of the trip`
      : `${formatLocalDate(day.date)}, ${STATE_LABEL[day.state].toLowerCase()}`;
  // A date without starts cannot be chosen from the cards.
  if (day.state === 'closed' && !selected) {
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
