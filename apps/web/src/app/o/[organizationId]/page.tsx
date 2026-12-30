import {
  organizationIdSchema,
  SCHEDULE_AHEAD_MAX_DAYS,
  type ReportPeriod,
} from '@agova/validation';
import { Clock } from 'lucide-react';
import { headers } from 'next/headers';
import Link from 'next/link';
import { Suspense, type ReactNode } from 'react';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { TextLink } from '@/components/text-link';
import { Skeleton } from '@/components/ui/skeleton';
import { addDays, todayIn } from '@/lib/departures';
import { getOrganization } from '@/lib/organizations';
import { gatewayOwnerNotice, getGateway } from '@/lib/payments';
import { getOverviewReport, PERIOD_LABELS, periodFromQuery } from '@/lib/reports';
import { kindsOf } from '@/lib/service-types';
import { getServices } from '@/lib/services';
import { getServerEnv } from '../../../env';
import { LeaveOrganization } from './leave-organization';
import {
  KpiCards,
  NextDepartures,
  PopularServices,
  RecentBookings,
  StatusBreakdown,
} from './overview-sections';
import { NewBookingButton } from './bookings/new-booking-button';
import { PeriodSelect } from './period-select';
import { NewServiceDrawer } from './services/new-service-drawer';
import { PageMain } from '@/components/page-main';

export const metadata = { title: 'Organization · Kumpas' };

interface OrganizationPageProps {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * An organization's home (ADR-0012): the Overview's basic reporting (ADR-0016) for
 * `?period=7d|30d|90d`, default 30 days, laid out as the Current app board "Main", centred at 1200 px at most. The role, the
 * public page's link and the settings are in the frame and the header. The organization is in the address; the API checks the
 * signed-in user's membership on every request, so another organization's id shows 404, and sends
 * revenue only to owners and admins.
 */
export default async function OrganizationPage({ params, searchParams }: OrganizationPageProps) {
  // Read the request first: it marks the page dynamic, so the build never prerenders it.
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  // Only a well-formed id reaches the API URL (no dot segments or other path tricks).
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const period = periodFromQuery((await searchParams).period);
  const current = await getOrganization(apiBaseUrl, cookieHeader, organizationId);

  if (current.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found') notFound();
  // The owner only (`gateway:manage`): is PayMongo still someone else's account (ADR-0005)?
  const gateway =
    current.state === 'ok' && current.permissions.includes('gateway:manage')
      ? await getGateway(apiBaseUrl, cookieHeader, organizationId)
      : null;
  const ownerNotice = gateway?.state === 'ok' ? gatewayOwnerNotice(gateway) : null;
  // What New booking offers: every type the business has (ADR-0021, ADR-0022).
  const services =
    current.state === 'ok' && current.permissions.includes('bookings:manage')
      ? await getServices(apiBaseUrl, cookieHeader, organizationId)
      : null;
  // The New booking dialog, as on Bookings, starting today (staff who can book only).
  const today = current.state === 'ok' ? todayIn(current.organization.timezone) : null;
  const newBooking =
    current.state === 'ok' && today && current.permissions.includes('bookings:manage')
      ? {
          organizationId: current.organization.id,
          currency: current.organization.currency,
          today,
          latest: addDays(today, SCHEDULE_AHEAD_MAX_DAYS),
          date: today,
          kinds: services?.state === 'ok' ? kindsOf(services.services) : [],
        }
      : null;

  return (
    <PageMain>
      {current.state === 'unavailable' ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
          <Notice tone="error">
            We could not load this organization right now. Please try again shortly.
          </Notice>
        </>
      ) : (
        <>
          <PageHeader
            title="Overview"
            description={`The ${PERIOD_LABELS[period].toLowerCase()} at ${current.organization.name}. Times in ${current.organization.timezone}; amounts in ${current.organization.currency}.`}
            actions={
              <>
                <PeriodSelect organizationId={current.organization.id} period={period} />
                {current.permissions.includes('services:manage') && (
                  <NewServiceDrawer
                    organizationId={current.organization.id}
                    currency={current.organization.currency}
                    plan={current.organization.plan}
                    label="Add service"
                    variant="outline"
                    size="lg"
                  />
                )}
                {newBooking && <NewBookingButton {...newBooking} />}
              </>
            }
          />
          {ownerNotice && (
            <Notice tone="info">
              {ownerNotice}{' '}
              <TextLink href={`/o/${current.organization.id}/payments`}>Open Payments</TextLink>
            </Notice>
          )}
          <Suspense key={period} fallback={<OverviewSkeleton />}>
            <OverviewFigures
              apiBaseUrl={apiBaseUrl}
              cookieHeader={cookieHeader}
              organizationId={current.organization.id}
              period={period}
              newBooking={newBooking && <NewBookingButton {...newBooking} size="sm" />}
            />
          </Suspense>
          {current.role !== 'OWNER' && (
            <LeaveOrganization
              organizationId={current.organization.id}
              organizationName={current.organization.name}
              membershipId={current.membershipId}
            />
          )}
        </>
      )}
    </PageMain>
  );
}

/** The report, streamed in after the page's header so a slow report never holds up the page. */
async function OverviewFigures({
  apiBaseUrl,
  cookieHeader,
  organizationId,
  period,
  newBooking,
}: {
  apiBaseUrl: string;
  cookieHeader: string | null;
  organizationId: string;
  period: ReportPeriod;
  newBooking: ReactNode;
}) {
  const overview = await getOverviewReport(apiBaseUrl, cookieHeader, organizationId, period);
  return overview.state === 'ok' ? (
    <>
      {overview.report.pending.requestsToAnswer > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/60 bg-warning-subtle px-4 py-3 text-sm text-warning-text"
        >
          <span className="flex items-center gap-2.5">
            <Clock aria-hidden="true" className="size-4 shrink-0" />
            <b className="font-semibold">
              {overview.report.pending.requestsToAnswer === 1
                ? '1 booking request is waiting for your answer.'
                : `${overview.report.pending.requestsToAnswer} booking requests are waiting for your answer.`}
            </b>
          </span>
          <Link
            href={`/o/${organizationId}/bookings#requests-heading`}
            className="font-semibold underline underline-offset-4"
          >
            Review requests
          </Link>
        </div>
      )}
      <KpiCards report={overview.report} />
      <div className="flex flex-wrap items-start gap-4">
        <StatusBreakdown report={overview.report} />
        <PopularServices organizationId={organizationId} report={overview.report} />
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <NextDepartures organizationId={organizationId} report={overview.report} />
        <RecentBookings
          organizationId={organizationId}
          report={overview.report}
          newBooking={newBooking}
        />
      </div>
    </>
  ) : (
    <Notice tone="error">
      We could not load the Overview figures right now. Please try again shortly.
    </Notice>
  );
}

function OverviewSkeleton() {
  return (
    <div
      className="grid grid-cols-[minmax(0,1fr)] gap-6"
      aria-busy="true"
      aria-label="Loading the Overview figures"
    >
      <div className="grid grid-cols-[repeat(auto-fit,minmax(230px,1fr))] gap-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-32 rounded-xl" />
        ))}
      </div>
      <div className="flex flex-wrap gap-4">
        <Skeleton className="h-64 flex-[1_1_320px] rounded-xl" />
        <Skeleton className="h-64 flex-[1_1_320px] rounded-xl" />
      </div>
      <div className="flex flex-wrap gap-4">
        <Skeleton className="h-72 flex-[1_1_320px] rounded-xl" />
        <Skeleton className="h-72 flex-[2_1_560px] rounded-xl" />
      </div>
    </div>
  );
}
