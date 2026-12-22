import { organizationIdSchema, serviceIdSchema } from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { PageMain } from '@/components/page-main';
import { TextLink } from '@/components/text-link';
import { todayIn } from '@/lib/departures';
import { getOrganization } from '@/lib/organizations';
import { getService } from '@/lib/services';
import { getServerEnv } from '../../../../../../env';
import { ScheduleTripsForm } from '../schedule-trips-form';

export const metadata = { title: 'Schedule trips · Kumpas' };

interface SchedulePageProps {
  params: Promise<{ organizationId: string; serviceId: string }>;
}

/**
 * Schedule a transfer's trips (TransferSchedule board, ADR-0020 decision 3). Owners and admins
 * only; the API checks again. A tour is open every day it runs and has no such page.
 */
export default async function ScheduleTripsPage({ params }: SchedulePageProps) {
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
      <PageMain>
        <h1 className="text-2xl font-semibold tracking-tight">Schedule trips</h1>
        <Notice tone="error">
          We could not load this transfer right now. Please try again shortly.
        </Notice>
      </PageMain>
    );
  }
  const { service } = result;
  const serviceHref = `/o/${current.organization.id}/services/${service.id}`;
  if (service.kind !== 'TRANSFER' || !current.permissions.includes('services:manage')) {
    redirect(serviceHref);
  }
  const route =
    service.routeFrom && service.routeTo
      ? `${service.routeFrom} → ${service.routeTo}`
      : service.name;

  return (
    <PageMain>
      <p className="text-sm">
        <TextLink href={serviceHref}>← {service.name}</TextLink>
      </p>
      <PageHeader
        title="Schedule trips"
        description={`${route}. Guests can book these once they are added.`}
      />
      {service.status === 'ARCHIVED' ? (
        <Notice tone="info">This transfer is archived. Publish it again to schedule it.</Notice>
      ) : (
        <div className="max-w-2xl rounded-xl border bg-card p-4 text-card-foreground sm:p-6">
          <ScheduleTripsForm
            organizationId={current.organization.id}
            serviceId={service.id}
            defaultCapacity={service.defaultCapacity}
            today={todayIn(current.organization.timezone)}
            timezone={current.organization.timezone}
            serviceHref={serviceHref}
          />
        </div>
      )}
    </PageMain>
  );
}
