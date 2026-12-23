import {
  CLOSED_DATES_RANGE_MAX_DAYS,
  DEPARTURE_RANGE_MAX_DAYS,
  organizationIdSchema,
  SCHEDULE_AHEAD_MAX_DAYS,
  serviceIdSchema,
  type Service,
} from '@agova/validation';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { TextLink } from '@/components/text-link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ServiceTypeBadge } from '@/components/service-type-badge';
import { TourDetails } from '@/components/tour-details';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getOrganization } from '@/lib/organizations';
import {
  confirmationModeLabel,
  feeCollectionLabel,
  bookingModesLabel,
  formatTourDuration,
  tourTypeLabel,
  formatMoney,
  getClosedDates,
  getService,
  getServicePhotos,
  privateTierLabel,
  serviceStatusLabel,
} from '@/lib/services';
import { getServerEnv } from '../../../../../env';
import { RentalForm } from '../rental-form';
import { NewRentalBookingButton } from '../../bookings/new-rental-booking';
import { ServiceForm } from '../service-form';
import { openingHoursLabel, rentedByLabel } from '@/lib/service-list';
import { addDays, getDepartures, todayIn } from '@/lib/departures';
import { ClosedDatesCalendar } from './closed-dates-calendar';
import { ServiceFeesForm } from './service-fees-form';
import { ServicePhotos } from './service-photos';
import { ServiceStatusActions } from './service-status-actions';
import { TransferTrips } from './transfer-trips';
import { PageMain } from '@/components/page-main';

export const metadata = { title: 'Service · Kumpas' };

interface ServicePageProps {
  params: Promise<{ organizationId: string; serviceId: string }>;
}

/** One service: owners and admins edit it, its fees and its status; staff see it (ADR-0004). */
export default async function ServicePage({ params }: ServicePageProps) {
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId, serviceId } = await params;
  if (
    !organizationIdSchema.safeParse(organizationId).success ||
    !serviceIdSchema.safeParse(serviceId).success
  ) {
    notFound();
  }
  const [current, result, photos] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getService(apiBaseUrl, cookieHeader, organizationId, serviceId),
    getServicePhotos(apiBaseUrl, cookieHeader, organizationId, serviceId),
  ]);

  if (current.state === 'signed-out' || result.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found' || result.state === 'not-found') notFound();

  if (current.state === 'unavailable' || result.state === 'unavailable') {
    return (
      <PageMain>
        <h1 className="text-2xl font-semibold tracking-tight">Service</h1>
        <Notice tone="error">
          We could not load this service right now. Please try again shortly.
        </Notice>
      </PageMain>
    );
  }

  const { service } = result;
  const { currency } = current.organization;
  const canManage = current.permissions.includes('services:manage');
  const departuresHref = `/o/${current.organization.id}/departures?serviceId=${service.id}`;
  const transfer = service.kind === 'TRANSFER';
  const scheduleHref =
    canManage && service.status !== 'ARCHIVED'
      ? `/o/${current.organization.id}/services/${service.id}/schedule`
      : null;
  // Closed dates for the coming year, for owners and admins to manage (ADR-0015). A transfer has
  // none: it runs on the trips staff schedule, listed instead (ADR-0020).
  const today = todayIn(current.organization.timezone);
  const lastClosable = addDays(today, CLOSED_DATES_RANGE_MAX_DAYS - 1);
  const closed =
    canManage && service.status !== 'ARCHIVED' && !transfer
      ? await getClosedDates(apiBaseUrl, cookieHeader, organizationId, serviceId, {
          from: today,
          to: lastClosable,
        })
      : null;
  if (closed?.state === 'signed-out') redirect('/sign-in');
  const tripsResult = transfer
    ? await getDepartures(apiBaseUrl, cookieHeader, organizationId, {
        from: today,
        to: addDays(today, DEPARTURE_RANGE_MAX_DAYS - 1),
        serviceId: service.id,
      })
    : null;
  if (tripsResult?.state === 'signed-out') redirect('/sign-in');
  const trips =
    tripsResult?.state === 'ok'
      ? tripsResult.departures.filter((d) => d.status === 'SCHEDULED')
      : null;
  const tripsSection = transfer && (
    <TransferTrips trips={trips} departuresHref={departuresHref} scheduleHref={scheduleHref} />
  );

  if (service.kind === 'RENTAL' && service.rental) {
    const rental = service.rental;
    const canBook =
      current.permissions.includes('bookings:manage') && service.status !== 'ARCHIVED';
    const closedDatesCard = canManage && service.status !== 'ARCHIVED' && (
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Closed dates</h2>
          </CardTitle>
          <CardDescription>
            No pick-ups on these days. A rental may still run across one or end on one, and bookings
            already made stay.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {closed?.state === 'ok' ? (
            <ClosedDatesCalendar
              organizationId={current.organization.id}
              serviceId={service.id}
              today={today}
              last={lastClosable}
              operatingWeekdays={service.operatingWeekdays}
              closedDates={closed.closedDates}
            />
          ) : (
            <Notice tone="error">
              We could not load the closed dates right now. Please try again shortly.
            </Notice>
          )}
        </CardContent>
      </Card>
    );
    return (
      <PageMain>
        <p className="text-sm">
          <TextLink href={`/o/${current.organization.id}/services`}>← Services</TextLink>
        </p>
        <PageHeader
          title={
            <span className="flex flex-wrap items-center gap-2">
              <span data-testid="service-name">{service.name}</span>
              <Badge
                data-testid="service-status"
                variant={service.status === 'PUBLISHED' ? 'success' : 'outline'}
              >
                {serviceStatusLabel(service.status)}
              </Badge>
              <ServiceTypeBadge kind="RENTAL" />
            </span>
          }
          description={rentalSummary(rental)}
          actions={
            (canBook || canManage) && (
              <span className="flex flex-wrap gap-2">
                {canManage && (
                  <ServiceStatusActions
                    organizationId={current.organization.id}
                    serviceId={service.id}
                    serviceName={service.name}
                    status={service.status}
                  />
                )}
                {/* Staff book a rental here until Bookings shows rentals (ADR-0021 task 8). */}
                {canBook && (
                  <NewRentalBookingButton
                    organizationId={current.organization.id}
                    currency={currency}
                    today={today}
                    latest={addDays(today, SCHEDULE_AHEAD_MAX_DAYS)}
                    serviceId={service.id}
                    size="default"
                  />
                )}
              </span>
            )
          }
        />
        {canManage ? (
          <RentalForm
            organizationId={current.organization.id}
            currency={currency}
            service={service}
            layout="page"
            plan={current.organization.plan}
          />
        ) : (
          <RentalDetails service={service} currency={currency} />
        )}
        {closedDatesCard}
        <p className="text-sm">
          <TextLink href={`/o/${current.organization.id}/services`}>Back to services</TextLink>
        </p>
      </PageMain>
    );
  }

  // Photos come with the Website plan (ADR-0017, amended 2026-12-15); elsewhere saved ones are
  // listed so they can be removed, and nothing shows when there are none.
  const onWebsitePlan = current.organization.plan === 'WEBSITE';
  const savedPhotos = photos.state === 'ok' ? photos.photos.length : 0;
  const photosSection = (onWebsitePlan || savedPhotos > 0) && (
    <section
      aria-labelledby="service-photos"
      className="grid min-w-0 gap-4 rounded-xl border bg-card p-4 text-card-foreground sm:p-6"
    >
      <div className="grid gap-1">
        <h2 id="service-photos" className="text-base font-semibold">
          {onWebsitePlan ? 'Photos' : 'Saved photos'}
        </h2>
        <p className="text-sm text-muted-foreground">
          {!onWebsitePlan
            ? canManage
              ? 'Photos come with the Website plan and are not shown to guests now. They are kept in case you move to it; remove any you no longer need.'
              : 'Photos come with the Website plan and are not shown to guests now.'
            : canManage
              ? 'Shown on the trip page, in this order. The first is the cover.'
              : 'Shown on the trip page, in this order.'}
        </p>
      </div>
      {photos.state === 'ok' ? (
        <ServicePhotos
          organizationId={current.organization.id}
          serviceId={service.id}
          photos={photos.photos}
          canManage={canManage && service.status !== 'ARCHIVED'}
          removeOnly={!onWebsitePlan}
        />
      ) : (
        <Notice tone="error">
          We could not load the photos right now. Please try again shortly.
        </Notice>
      )}
    </section>
  );

  return (
    <PageMain>
      <p className="text-sm">
        <TextLink href={`/o/${current.organization.id}/services`}>← Services</TextLink>
      </p>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span data-testid="service-name">{service.name}</span>
            <Badge
              data-testid="service-status"
              variant={service.status === 'PUBLISHED' ? 'success' : 'outline'}
            >
              {serviceStatusLabel(service.status)}
            </Badge>
            {transfer && (
              <Badge variant="outline" data-testid="service-kind">
                Transfer
              </Badge>
            )}
          </span>
        }
        description={
          transfer && service.routeFrom && service.routeTo
            ? `${service.routeFrom} to ${service.routeTo}, about ${formatTourDuration(service)}. Guests book a seat on a trip you schedule${service.privatePrice !== null || service.privateTiers.length > 0 ? ', or the whole vehicle' : ''}.`
            : undefined
        }
        actions={
          <>
            {transfer && scheduleHref && (
              <Button asChild>
                <Link href={scheduleHref}>Schedule trips</Link>
              </Button>
            )}
            {canManage && (
              <ServiceStatusActions
                organizationId={current.organization.id}
                serviceId={service.id}
                serviceName={service.name}
                status={service.status}
              />
            )}
          </>
        }
      />
      {canManage ? (
        <>
          <ServiceForm
            organizationId={current.organization.id}
            currency={currency}
            service={service}
            layout="page"
            photos={photosSection || undefined}
            plan={current.organization.plan}
          />
          {tripsSection}
          {service.status !== 'ARCHIVED' && !transfer && (
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2>Open for booking</h2>
                </CardTitle>
                <CardDescription>
                  {service.departurePeriods.length > 0
                    ? 'Bookable every day it runs, at each departure period, with the default seats. Close the dates it does not run. '
                    : 'Add a departure period above to open this tour for booking. '}
                  <TextLink href={departuresHref}>See this service’s departures</TextLink>
                </CardDescription>
              </CardHeader>
              <CardContent>
                {closed?.state === 'ok' ? (
                  <ClosedDatesCalendar
                    organizationId={current.organization.id}
                    serviceId={service.id}
                    today={today}
                    last={lastClosable}
                    operatingWeekdays={service.operatingWeekdays}
                    closedDates={closed.closedDates}
                  />
                ) : (
                  <Notice tone="error">
                    We could not load the closed dates right now. Please try again shortly.
                  </Notice>
                )}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Fees</h2>
              </CardTitle>
              <CardDescription>
                Per-person fees, such as an environmental fee. Saved on their own.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ServiceFeesForm
                organizationId={current.organization.id}
                currency={currency}
                service={service}
              />
            </CardContent>
          </Card>
        </>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="grid min-w-0 gap-3">
            <ServiceDetails service={service} currency={currency} />
            {!transfer && (
              <p className="text-sm">
                <TextLink href={departuresHref}>See this service’s departures</TextLink>
              </p>
            )}
          </div>
          {photosSection}
          {tripsSection && <div className="lg:col-span-2">{tripsSection}</div>}
        </div>
      )}
      <p className="text-sm">
        <TextLink href={`/o/${current.organization.id}/services`}>Back to services</TextLink>
      </p>
    </PageMain>
  );
}

/**
 * The line under a rental's name (RentalService board): "6 items, rented by the day from Front
 * desk. Staff book them for now; online booking comes later." (ADR-0021 decision 4).
 */
function rentalSummary(rental: NonNullable<Service['rental']>): string {
  const items = `${rental.itemCount} ${rental.itemCount === 1 ? 'item' : 'items'}`;
  const by =
    rental.hourlyPrice !== null && rental.dailyPrice !== null
      ? 'by the hour or the day'
      : rental.hourlyPrice !== null
        ? 'by the hour'
        : 'by the day';
  return `${items}, rented ${by} from ${rental.place}. Staff book them for now; online booking comes later.`;
}

/** A rental's settings, read-only, for staff. */
function RentalDetails({ service, currency }: { service: Service; currency: string }) {
  const rental = service.rental;
  if (!rental) return null;
  const rows: [string, string][] = [
    ['How many you have', String(rental.itemCount)],
    ['Each takes', `${rental.guestsPerUnit} ${rental.guestsPerUnit === 1 ? 'guest' : 'guests'}`],
    ['Rented by', rentedByLabel(rental)],
    ...(rental.hourlyPrice !== null
      ? ([
          ['Per hour', formatMoney(rental.hourlyPrice, currency)],
          ['Shortest by the hour', `${rental.minHours ?? 1} h`],
        ] as [string, string][])
      : []),
    ...(rental.dailyPrice !== null
      ? ([
          ['Per day', formatMoney(rental.dailyPrice, currency)],
          [
            'Shortest by the day',
            `${rental.minDays ?? 1} ${(rental.minDays ?? 1) === 1 ? 'day' : 'days'}`,
          ],
        ] as [string, string][])
      : []),
    [
      'Deposit',
      service.depositPercent === null
        ? 'None: paid on the day'
        : `${service.depositPercent}% of the price, paid when booking`,
    ],
    ['Held at pick-up', rental.heldAtPickup ?? 'Nothing'],
    ['Pick-up and return', `${rental.place} · ${openingHoursLabel(rental)}`],
  ];
  return (
    <Card>
      <CardContent className="grid gap-4">
        {service.description && (
          <p className="text-sm break-words whitespace-pre-line">{service.description}</p>
        )}
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label} className="grid gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
              <dd className="font-medium break-words">{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

/** A read-only view for staff. */
function ServiceDetails({ service, currency }: { service: Service; currency: string }) {
  const money = (minor: number | null, none: string) =>
    minor === null ? none : formatMoney(minor, currency);
  const transfer = service.kind === 'TRANSFER';
  const rows: [string, string][] = [
    ...(transfer
      ? ([
          ['Route', `${service.routeFrom ?? ''} to ${service.routeTo ?? ''}`],
          ['Travel time', formatTourDuration(service)],
          ['Seats in the vehicle', String(service.defaultCapacity)],
        ] as [string, string][])
      : ([
          ['Tour type', tourTypeLabel(service.tourType)],
          ['Duration', formatTourDuration(service)],
          ['Seats per departure', String(service.defaultCapacity)],
        ] as [string, string][])),
    ['Who can book', bookingModesLabel(service)],
    ...(service.joinerEnabled
      ? ([
          ['Adult', money(service.adultPrice, '')],
          ['Child', money(service.childPrice, 'No children')],
          ['Infant', money(service.infantPrice, 'No infants')],
        ] as [string, string][])
      : []),
    [
      transfer ? 'Whole vehicle' : 'Private trip',
      service.privateTiers.length > 0
        ? service.privateTiers
            .map((tier) => `${privateTierLabel(tier.upTo)}: ${money(tier.amount, '')}`)
            .join(', ')
        : money(service.privatePrice, 'No private option'),
    ],
    ...(transfer
      ? []
      : ([
          [
            'Departure periods',
            service.departurePeriods.length === 0
              ? 'None: scheduled by start time'
              : service.departurePeriods.map((p) => `${p.name} ${p.startTime}`).join(', '),
          ],
        ] as [string, string][])),
    ['Guest bookings', confirmationModeLabel(service.confirmationMode)],
    [
      'Deposit',
      service.depositPercent === null
        ? 'None: paid on the day'
        : `${service.depositPercent}% of the price, paid online when booking`,
    ],
  ];
  return (
    <Card>
      <CardContent className="grid gap-4">
        {service.description && (
          <p className="text-sm break-words whitespace-pre-line">{service.description}</p>
        )}
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label} className="grid gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        <TourDetails service={service} />
        {service.fees.length > 0 && (
          <div className="grid gap-2">
            <h3 className="text-sm font-medium">Fees per person</h3>
            <ul className="grid gap-1 text-sm">
              {service.fees.map((fee) => (
                <li key={fee.id}>
                  {fee.name}: {formatMoney(fee.amount, currency)} (
                  {feeCollectionLabel(fee.collection).toLowerCase()})
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
