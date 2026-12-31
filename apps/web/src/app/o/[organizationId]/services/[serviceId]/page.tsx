import {
  CLOSED_DATES_RANGE_MAX_DAYS,
  organizationIdSchema,
  serviceIdSchema,
  type Service,
} from '@agova/validation';
import { Star } from 'lucide-react';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { TextLink } from '@/components/text-link';
import { Badge } from '@/components/ui/badge';
import { TourDetails } from '@/components/tour-details';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { activityLabel } from '@/lib/activities';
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
  getServiceVideo,
  getServices,
  privateTierLabel,
  serviceStatusLabel,
} from '@/lib/services';
import { getServerEnv } from '../../../../../env';
import { ServiceForm } from '../service-form';
import { addDays, todayIn } from '@/lib/departures';
import { ClosedDatesCalendar } from './closed-dates-calendar';
import { ServiceFeesForm } from './service-fees-form';
import { ServicePhotos } from './service-photos';
import { ServiceVideoManager } from './service-video';
import { ServiceStatusActions } from './service-status-actions';
import { FeatureTripAction } from './feature-trip-action';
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
  const [current, result, photos, video] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getService(apiBaseUrl, cookieHeader, organizationId, serviceId),
    getServicePhotos(apiBaseUrl, cookieHeader, organizationId, serviceId),
    getServiceVideo(apiBaseUrl, cookieHeader, organizationId, serviceId),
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
  // Closed dates for the coming year, for owners and admins to manage (ADR-0015).
  const today = todayIn(current.organization.timezone);
  const lastClosable = addDays(today, CLOSED_DATES_RANGE_MAX_DAYS - 1);
  const closed =
    canManage && service.status !== 'ARCHIVED'
      ? await getClosedDates(apiBaseUrl, cookieHeader, organizationId, serviceId, {
          from: today,
          to: lastClosable,
        })
      : null;
  if (closed?.state === 'signed-out') redirect('/sign-in');

  // One trip is featured at a time (ADR-0017 decision 9): the one this trip would replace.
  const canFeature = canManage && service.status === 'PUBLISHED';
  const others =
    canFeature && !service.featured
      ? await getServices(apiBaseUrl, cookieHeader, organizationId)
      : null;
  const replaces =
    others?.state === 'ok' ? (others.services.find((s) => s.featured)?.name ?? null) : null;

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

  // The highlight video follows the photos' rule (ADR-0018 decision 9).
  const savedVideo = video.state === 'ok' ? video.video : null;
  const videoSection = (onWebsitePlan || savedVideo) && (
    <section
      aria-labelledby="service-video"
      className="grid min-w-0 gap-4 rounded-xl border bg-card p-4 text-card-foreground sm:p-6"
    >
      <div className="grid gap-1">
        <h2 id="service-video" className="text-base font-semibold">
          {onWebsitePlan ? 'Highlight video' : 'Saved video'}
        </h2>
        <p className="text-sm text-muted-foreground">
          {onWebsitePlan
            ? 'Shown on the trip page and in the featured spot on your website.'
            : canManage
              ? 'A highlight video comes with the Website plan and is not shown to guests now. It is kept in case you move to it; remove it if you no longer need it.'
              : 'A highlight video comes with the Website plan and is not shown to guests now.'}
        </p>
      </div>
      {video.state === 'ok' ? (
        <ServiceVideoManager
          organizationId={current.organization.id}
          serviceId={service.id}
          serviceName={service.name}
          video={savedVideo}
          canManage={canManage && service.status !== 'ARCHIVED'}
          removeOnly={!onWebsitePlan}
        />
      ) : (
        <Notice tone="error">
          We could not load the video right now. Please try again shortly.
        </Notice>
      )}
    </section>
  );
  const mediaSections = (videoSection || photosSection) && (
    <>
      {videoSection}
      {photosSection}
    </>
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
            {service.featured && (
              <Badge variant="secondary" data-testid="service-featured">
                <Star aria-hidden="true" />
                Featured
              </Badge>
            )}
          </span>
        }
        actions={
          <>
            {canFeature && (
              <FeatureTripAction
                organizationId={current.organization.id}
                serviceId={service.id}
                serviceName={service.name}
                featured={service.featured}
                replaces={replaces}
                plan={current.organization.plan}
              />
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
            photos={mediaSections || undefined}
            plan={current.organization.plan}
          />
          {service.status !== 'ARCHIVED' && (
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
            <p className="text-sm">
              <TextLink href={departuresHref}>See this service’s departures</TextLink>
            </p>
          </div>
          {mediaSections && <div className="grid min-w-0 gap-6">{mediaSections}</div>}
        </div>
      )}
      <p className="text-sm">
        <TextLink href={`/o/${current.organization.id}/services`}>Back to services</TextLink>
      </p>
    </PageMain>
  );
}

/** A read-only view for staff. */
function ServiceDetails({ service, currency }: { service: Service; currency: string }) {
  const money = (minor: number | null, none: string) =>
    minor === null ? none : formatMoney(minor, currency);
  const rows: [string, string][] = [
    ['Tour type', tourTypeLabel(service.tourType)],
    ...(service.activity
      ? ([['Activity', activityLabel(service.activity)]] as [string, string][])
      : []),
    ...(service.keyFacts.length > 0
      ? ([['Good to know', service.keyFacts.join(' · ')]] as [string, string][])
      : []),
    ['Duration', formatTourDuration(service)],
    ['Seats per departure', String(service.defaultCapacity)],
    ['Who can book', bookingModesLabel(service)],
    ...(service.joinerEnabled
      ? ([
          ['Adult', money(service.adultPrice, '')],
          ['Child', money(service.childPrice, 'No children')],
          ['Infant', money(service.infantPrice, 'No infants')],
        ] as [string, string][])
      : []),
    [
      'Private trip',
      service.privateTiers.length > 0
        ? service.privateTiers
            .map((tier) => `${privateTierLabel(tier.upTo)}: ${money(tier.amount, '')}`)
            .join(', ')
        : money(service.privatePrice, 'No private option'),
    ],
    [
      'Departure periods',
      service.departurePeriods.length === 0
        ? 'None: scheduled by start time'
        : service.departurePeriods.map((p) => `${p.name} ${p.startTime}`).join(', '),
    ],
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
