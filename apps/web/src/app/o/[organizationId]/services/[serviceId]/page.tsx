import { organizationIdSchema, serviceIdSchema, type Service } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { OrganizationHeader } from '@/components/organization-header';
import { TextLink } from '@/components/text-link';
import { Badge } from '@/components/ui/badge';
import { TourDetails } from '@/components/tour-details';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { todayIn } from '@/lib/departures';
import { getOrganization } from '@/lib/organizations';
import {
  confirmationModeLabel,
  feeCollectionLabel,
  bookingModesLabel,
  formatTourDuration,
  tourTypeLabel,
  formatMoney,
  getService,
  serviceStatusLabel,
} from '@/lib/services';
import { getServerEnv } from '../../../../../env';
import { ServiceForm } from '../service-form';
import { ScheduleDeparturesForm } from './schedule-departures-form';
import { ServiceFeesForm } from './service-fees-form';
import { ServiceStatusActions } from './service-status-actions';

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
  const [current, result] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getService(apiBaseUrl, cookieHeader, organizationId, serviceId),
  ]);

  if (current.state === 'signed-out' || result.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found' || result.state === 'not-found') notFound();

  if (current.state === 'unavailable' || result.state === 'unavailable') {
    return (
      <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight">Service</h1>
        <Notice tone="error">
          We could not load this service right now. Please try again shortly.
        </Notice>
      </main>
    );
  }

  const { service } = result;
  const { currency } = current.organization;
  const canManage = current.permissions.includes('services:manage');
  const departuresHref = `/o/${current.organization.id}/departures?serviceId=${service.id}`;

  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      <OrganizationHeader organization={current.organization} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 data-testid="service-name" className="text-lg font-semibold break-words">
          {service.name}
        </h2>
        <Badge
          data-testid="service-status"
          variant={service.status === 'PUBLISHED' ? 'success' : 'outline'}
        >
          {serviceStatusLabel(service.status)}
        </Badge>
      </div>
      {canManage ? (
        <>
          <ServiceStatusActions
            organizationId={current.organization.id}
            serviceId={service.id}
            serviceName={service.name}
            status={service.status}
          />
          <Card>
            <CardHeader>
              <CardTitle>
                <h3>Details and prices</h3>
              </CardTitle>
              <CardDescription>
                Changes apply to new bookings. Existing bookings keep the prices they were sold at.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ServiceForm
                organizationId={current.organization.id}
                currency={currency}
                service={service}
              />
            </CardContent>
          </Card>
          {service.status !== 'ARCHIVED' && (
            <Card>
              <CardHeader>
                <CardTitle>
                  <h3>Schedule departures</h3>
                </CardTitle>
                <CardDescription>
                  Add dated trips with seats. Times already scheduled are skipped.{' '}
                  <TextLink href={departuresHref}>See this service’s departures</TextLink>
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ScheduleDeparturesForm
                  organizationId={current.organization.id}
                  serviceId={service.id}
                  defaultCapacity={service.defaultCapacity}
                  periods={service.departurePeriods}
                  today={todayIn(current.organization.timezone)}
                  timezone={current.organization.timezone}
                />
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>
                <h3>Fees</h3>
              </CardTitle>
              <CardDescription>Per-person fees, such as an environmental fee.</CardDescription>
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
        <>
          <ServiceDetails service={service} currency={currency} />
          <p className="text-sm">
            <TextLink href={departuresHref}>See this service’s departures</TextLink>
          </p>
        </>
      )}
      <p className="text-sm">
        <TextLink href={`/o/${current.organization.id}/services`}>Back to services</TextLink>
      </p>
    </main>
  );
}

/** A read-only view for staff. */
function ServiceDetails({ service, currency }: { service: Service; currency: string }) {
  const money = (minor: number | null, none: string) =>
    minor === null ? none : formatMoney(minor, currency);
  const rows: [string, string][] = [
    ['Tour type', tourTypeLabel(service.tourType)],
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
    ['Private trip', money(service.privatePrice, 'No private option')],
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
