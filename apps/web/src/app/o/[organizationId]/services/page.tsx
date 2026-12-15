import { organizationIdSchema, type Service, type ServiceStatus } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { TextLink } from '@/components/text-link';
import { getOrganization } from '@/lib/organizations';
import {
  bookingModesLabel,
  confirmationModeLabel,
  formatTourDuration,
  getServices,
  runsOnLabel,
  serviceStatusLabel,
  startingPriceLabel,
  tourTypeLabel,
} from '@/lib/services';
import { getServerEnv } from '../../../../env';
import { NewServiceDrawer } from './new-service-drawer';

export const metadata = { title: 'Services · Kumpas' };

interface ServicesPageProps {
  params: Promise<{ organizationId: string }>;
}

const STATUS_VARIANTS: Record<ServiceStatus, 'success' | 'outline' | 'warning'> = {
  PUBLISHED: 'success',
  DRAFT: 'outline',
  ARCHIVED: 'warning',
};

const STATUS_ORDER: Record<ServiceStatus, number> = { PUBLISHED: 0, DRAFT: 1, ARCHIVED: 2 };

/** The organization's services (ADR-0004). Every member sees them; owners and admins change them. */
export default async function ServicesPage({ params }: ServicesPageProps) {
  // Read the request first: it marks the page dynamic, so the build never prerenders it.
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current, services] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getServices(apiBaseUrl, cookieHeader, organizationId),
  ]);

  if (current.state === 'signed-out' || services.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found' || services.state === 'not-found') notFound();

  if (current.state === 'unavailable') {
    return (
      <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight">Services</h1>
        <Notice tone="error">
          We could not load this organization right now. Please try again shortly.
        </Notice>
      </main>
    );
  }

  const canManage = current.permissions.includes('services:manage');
  const base = `/o/${current.organization.id}/services`;
  const sorted =
    services.state === 'ok'
      ? [...services.services].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status])
      : [];

  return (
    <main className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-10 sm:px-6">
      <PageHeader
        title="Services"
        description="The tours and activities guests can book. A draft stays hidden until you publish it."
        actions={
          canManage && (
            <NewServiceDrawer
              organizationId={current.organization.id}
              currency={current.organization.currency}
              plan={current.organization.plan}
            />
          )
        }
      />
      {services.state === 'unavailable' ? (
        <Notice tone="error">
          We could not load the services right now. Please try again shortly.
        </Notice>
      ) : sorted.length === 0 ? (
        <Notice tone="info">
          {canManage
            ? 'No services yet. Create your first tour or activity.'
            : 'No services yet. Owners and admins add them.'}
        </Notice>
      ) : (
        <ul
          className="grid gap-4 sm:grid-cols-[repeat(auto-fill,minmax(20rem,1fr))]"
          data-testid="services-list"
        >
          {sorted.map((service) => (
            <li key={service.id}>
              <ServiceCard
                service={service}
                currency={current.organization.currency}
                href={`${base}/${service.id}`}
                departuresHref={`/o/${current.organization.id}/departures?serviceId=${service.id}`}
              />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

/** One service on the list: what it is, when it runs, who books it and for how much. */
function ServiceCard({
  service,
  currency,
  href,
  departuresHref,
}: {
  service: Service;
  currency: string;
  href: string;
  departuresHref: string;
}) {
  const periods =
    service.departurePeriods.length === 0
      ? 'Scheduled by start time'
      : service.departurePeriods.map((p) => `${p.name} ${p.startTime}`).join(', ');
  const facts: [string, string][] = [
    ['Who can book', bookingModesLabel(service)],
    ['Price', startingPriceLabel(service, currency)],
    [
      'Deposit',
      service.depositPercent === null ? 'None: paid on the day' : `${service.depositPercent}%`,
    ],
  ];
  return (
    <article
      aria-labelledby={`service-${service.id}`}
      className="flex h-full flex-col gap-4 rounded-xl border bg-card p-5 text-card-foreground shadow-xs"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <h2 id={`service-${service.id}`} className="font-semibold break-words">
            {service.name}
          </h2>
          <p className="text-sm text-muted-foreground">
            {tourTypeLabel(service.tourType)} · {formatTourDuration(service)} ·{' '}
            {service.defaultCapacity} seats
          </p>
          <p className="text-sm text-muted-foreground">
            {periods} · runs {runsOnLabel(service.operatingWeekdays)}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Badge variant={STATUS_VARIANTS[service.status]}>
            {serviceStatusLabel(service.status)}
          </Badge>
          <Badge variant={service.confirmationMode === 'INSTANT' ? 'success' : 'warning'}>
            {confirmationModeLabel(service.confirmationMode)}
          </Badge>
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-3 text-sm">
        {facts.map(([label, value]) => (
          <div key={label} className="grid content-start gap-0.5">
            <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
            <dd className="font-medium break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-auto flex flex-wrap gap-x-4 gap-y-2 border-t pt-4 text-sm">
        <TextLink href={href}>Details, dates and prices</TextLink>
        <TextLink href={departuresHref}>See this service’s departures</TextLink>
      </div>
    </article>
  );
}
