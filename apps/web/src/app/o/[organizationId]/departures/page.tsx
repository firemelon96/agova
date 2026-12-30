import {
  daysInRange,
  DEPARTURE_RANGE_MAX_DAYS,
  DEPARTURES_LIST_MAX,
  localDateSchema,
  organizationIdSchema,
  SCHEDULE_AHEAD_MAX_DAYS,
  serviceIdSchema,
} from '@agova/validation';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { addDays, getDepartures, todayIn } from '@/lib/departures';
import { getOrganization } from '@/lib/organizations';
import { getServices } from '@/lib/services';
import { getServerEnv } from '../../../../env';
import { DeparturesList } from './departures-list';
import { DeparturesToolbar } from './departures-toolbar';
import { PageMain } from '@/components/page-main';

export const metadata = { title: 'Departures · Kumpas' };

/** Days shown when no range is chosen, starting today. */
const DEFAULT_DAYS = 14;
const FROM_PAST_MAX_DAYS = 3650;

interface DeparturesPageProps {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** The organization's departures by local date (ADR-0004). Every member sees them. */
export default async function DeparturesPage({ params, searchParams }: DeparturesPageProps) {
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current, services] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getServices(apiBaseUrl, cookieHeader, organizationId),
  ]);
  if (current.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found') notFound();
  if (current.state === 'unavailable') {
    return (
      <PageMain>
        <h1 className="text-2xl font-semibold tracking-tight">Departures</h1>
        <Notice tone="error">
          We could not load this organization right now. Please try again shortly.
        </Notice>
      </PageMain>
    );
  }

  // The range and filter come from the address; anything malformed falls back to the default.
  const query = await searchParams;
  const today = todayIn(current.organization.timezone);
  const fromParam = localDateSchema.safeParse(single(query['from']));
  // Within ten years back and the scheduling window ahead, so the links stay ordinary dates.
  const from =
    fromParam.success &&
    fromParam.data >= addDays(today, -FROM_PAST_MAX_DAYS) &&
    fromParam.data <= addDays(today, SCHEDULE_AHEAD_MAX_DAYS)
      ? fromParam.data
      : today;
  const toParam = localDateSchema.safeParse(single(query['to']));
  const days = toParam.success ? daysInRange(from, toParam.data) : 0;
  const to =
    toParam.success && days >= 1 && days <= DEPARTURE_RANGE_MAX_DAYS
      ? toParam.data
      : addDays(from, DEFAULT_DAYS - 1);
  const serviceParam = serviceIdSchema.safeParse(single(query['serviceId']));
  const serviceId = serviceParam.success ? serviceParam.data : undefined;

  const departures = await getDepartures(apiBaseUrl, cookieHeader, organizationId, {
    from,
    to,
    ...(serviceId ? { serviceId } : {}),
  });
  if (departures.state === 'signed-out') redirect('/sign-in');

  const base = `/o/${current.organization.id}/departures`;
  // A rental has no departures (ADR-0021).
  const serviceList =
    services.state === 'ok'
      ? services.services.filter((s) => s.kind === 'TOUR' || s.kind === 'TRANSFER')
      : [];
  const canManage = current.permissions.includes('services:manage');

  return (
    <PageMain>
      <PageHeader
        title="Departures"
        description={
          <>
            Every trip on the days it runs, with its seats. Change a date&apos;s seats here; close
            dates on a trip&apos;s page. Times are in {current.organization.timezone}.
          </>
        }
      />
      <DeparturesToolbar
        base={base}
        from={from}
        to={to}
        today={today}
        earliest={addDays(today, -FROM_PAST_MAX_DAYS)}
        latest={addDays(today, SCHEDULE_AHEAD_MAX_DAYS)}
        maxDays={DEPARTURE_RANGE_MAX_DAYS}
        services={serviceList.map(({ id, name }) => ({ id, name }))}
        serviceId={serviceId ?? null}
      />
      {departures.state === 'unavailable' || departures.state === 'not-found' ? (
        <Notice tone="error">
          We could not load the departures right now. Please try again shortly.
        </Notice>
      ) : departures.departures.length === 0 ? (
        <Notice tone="info">
          No departures in these dates.{' '}
          {canManage
            ? 'A tour is open on the days it runs once it has a departure period: set them on its page.'
            : 'A tour is open on the days it runs once owners or admins give it a departure period.'}
        </Notice>
      ) : (
        <>
          {departures.truncated && (
            <Notice tone="info">
              Showing the first {DEPARTURES_LIST_MAX} departures. Pick fewer dates or one service to
              see the rest.
            </Notice>
          )}
          <DeparturesList
            organizationId={current.organization.id}
            departures={departures.departures}
            canManage={canManage}
            canExport={current.permissions.includes('bookings:export')}
            now={new Date().toISOString()}
          />
        </>
      )}
    </PageMain>
  );
}
