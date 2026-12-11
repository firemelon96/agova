import { localDateSchema, SCHEDULE_AHEAD_MAX_DAYS, serviceIdSchema } from '@agova/validation';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { addDays, departureTimeLabel, formatLocalDate, todayIn } from '@/lib/departures';
import { getPublicDepartures } from '@/lib/public';
import { departureOffer } from '@/lib/public-availability';
import { formatTourDuration, tourTypeLabel } from '@/lib/services';
import { loadCatalog, publicContext } from '../../data';
import { bookVerb, notBookableMessage, PriceList } from '../../price-list';
import { TourDetails } from '@/components/tour-details';

/** Days of departures shown at once. */
const DAYS_SHOWN = 7;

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

/** One trip and its departures over a week, with seats left (ADR-0004 slice 2). */
export default async function PublicServicePage({ params, searchParams }: Props) {
  const { slug, serviceId } = await params;
  const found = await findService(slug, serviceId);
  if (!found) notFound();
  const { catalog, service } = found;
  const { organization } = catalog;

  const today = todayIn(organization.timezone);
  const last = addDays(today, SCHEDULE_AHEAD_MAX_DAYS);
  const asked = localDateSchema.safeParse((await searchParams)['from']);
  const from = asked.success && asked.data >= today && asked.data <= last ? asked.data : today;
  const to = addDays(from, DAYS_SHOWN - 1);
  const { apiBaseUrl, forwardedFor } = await publicContext();
  const result = await getPublicDepartures(apiBaseUrl, forwardedFor, slug, {
    from,
    to,
    serviceId: service.id,
  });

  const base = `/b/${slug}/services/${service.id}`;
  const weekLink = (date: string) => `${base}?${new URLSearchParams({ from: date })}`;
  const bookable = service.bookableOnline;
  const days =
    result.state === 'ok'
      ? Array.from({ length: DAYS_SHOWN }, (_, i) => addDays(from, i)).map((date) => ({
          date,
          departures: result.departures.filter((d) => d.localDate === date),
        }))
      : [];

  return (
    <div className="grid gap-6">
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

      <section aria-labelledby="dates-heading" className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="dates-heading" className="font-semibold">
            {formatLocalDate(from)} to {formatLocalDate(to)}
          </h3>
          <div className="flex gap-2">
            {from > today && (
              <Button asChild variant="outline" size="sm">
                <Link
                  href={weekLink(
                    addDays(from, -DAYS_SHOWN) < today ? today : addDays(from, -DAYS_SHOWN),
                  )}
                >
                  ← Earlier
                </Link>
              </Button>
            )}
            {to < last && (
              <Button asChild variant="outline" size="sm">
                <Link href={weekLink(addDays(from, DAYS_SHOWN))}>Later →</Link>
              </Button>
            )}
          </div>
        </div>
        {!bookable && <Notice tone="info">{notBookableMessage(service, organization.name)}</Notice>}
        {result.state !== 'ok' ? (
          <Notice tone="error">
            We could not load the dates right now. Please try again shortly.
          </Notice>
        ) : result.departures.length === 0 ? (
          <p className="text-sm text-muted-foreground">No departures on these dates.</p>
        ) : (
          <ul className="grid gap-4" data-testid="public-departures">
            {days
              .filter((day) => day.departures.length > 0)
              .map((day) => (
                <li key={day.date} className="grid gap-2">
                  <h4 className="text-sm font-medium">{formatLocalDate(day.date)}</h4>
                  <ul className="grid divide-y rounded-lg border">
                    {day.departures.map((d) => {
                      const offer = departureOffer(service, d);
                      return (
                        <li key={d.id} className="flex items-center justify-between gap-3 p-3">
                          <div>
                            <p className="font-semibold tabular-nums">{departureTimeLabel(d)}</p>
                            <p className="text-sm text-muted-foreground">{offer.label}</p>
                          </div>
                          {bookable && (offer.shared || offer.private) && (
                            <Button asChild size="sm">
                              <Link
                                href={`/b/${slug}/book?${new URLSearchParams({ departure: d.id, date: d.localDate })}`}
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
                </li>
              ))}
          </ul>
        )}
      </section>
    </div>
  );
}
