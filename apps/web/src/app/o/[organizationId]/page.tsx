import { organizationIdSchema, type ReportPeriod } from '@agova/validation';
import { Inbox, Plus } from 'lucide-react';
import { headers } from 'next/headers';
import Link from 'next/link';
import { Suspense } from 'react';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { OrganizationHeader } from '@/components/organization-header';
import { TextLink } from '@/components/text-link';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getOrganization, roleLabel } from '@/lib/organizations';
import { gatewayOwnerNotice, getGateway } from '@/lib/payments';
import { getOverviewReport, periodFromQuery } from '@/lib/reports';
import { getServerEnv } from '../../../env';
import { LeaveOrganization } from './leave-organization';
import {
  KpiCards,
  NextDepartures,
  PeriodPicker,
  PopularServices,
  RecentBookings,
  StatusBreakdown,
} from './overview-sections';
import { PublicPageLink } from './public-page-link';

export const metadata = { title: 'Organization · Kumpas' };

interface OrganizationPageProps {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * An organization's home (ADR-0012): the Overview's basic reporting (ADR-0016) for
 * `?period=7d|30d|90d`, default 30 days. The organization is in the address; the API checks the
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

  return (
    <main className="mx-auto grid w-full max-w-5xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-10 sm:px-6">
      {current.state === 'unavailable' ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Organization</h1>
          <Notice tone="error">
            We could not load this organization right now. Please try again shortly.
          </Notice>
        </>
      ) : (
        <>
          <OrganizationHeader organization={current.organization} />
          {ownerNotice && (
            <Notice tone="info">
              {ownerNotice}{' '}
              <TextLink href={`/o/${current.organization.id}/payments`}>Open Payments</TextLink>
            </Notice>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Overview</h2>
            <div className="flex flex-wrap items-center gap-2">
              <PeriodPicker organizationId={current.organization.id} period={period} />
              {current.permissions.includes('services:manage') && (
                <Button asChild variant="outline">
                  <Link href={`/o/${current.organization.id}/services/new`}>Add service</Link>
                </Button>
              )}
              <Button asChild>
                <Link href={`/o/${current.organization.id}/bookings/new`}>
                  <Plus aria-hidden /> New booking
                </Link>
              </Button>
            </div>
          </div>
          <Suspense key={period} fallback={<OverviewSkeleton />}>
            <OverviewFigures
              apiBaseUrl={apiBaseUrl}
              cookieHeader={cookieHeader}
              organizationId={current.organization.id}
              period={period}
            />
          </Suspense>
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>About this organization</h2>
              </CardTitle>
              <CardDescription>Your role and the organization&apos;s settings.</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 text-sm sm:grid-cols-2">
                <div className="grid gap-1">
                  <dt className="text-xs font-medium text-muted-foreground">Your role</dt>
                  <dd>
                    <Badge data-testid="organization-role" variant="info">
                      {roleLabel(current.role)}
                    </Badge>
                  </dd>
                </div>
                <div className="grid gap-1">
                  <dt className="text-xs font-medium text-muted-foreground">Timezone</dt>
                  <dd data-testid="organization-timezone" className="font-medium">
                    {current.organization.timezone}
                  </dd>
                </div>
                <div className="grid gap-1">
                  <dt className="text-xs font-medium text-muted-foreground">Currency</dt>
                  <dd data-testid="organization-currency" className="font-medium">
                    {current.organization.currency}
                  </dd>
                </div>
                <div className="grid gap-1 sm:col-span-2">
                  <dt className="text-xs font-medium text-muted-foreground">Public booking page</dt>
                  <dd data-testid="organization-public-page">
                    {current.organization.slug ? (
                      <PublicPageLink slug={current.organization.slug} />
                    ) : (
                      <span className="text-muted-foreground">
                        Not available. Ask Kumpas to turn your booking page back on.
                      </span>
                    )}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>
          {current.role !== 'OWNER' && (
            <LeaveOrganization
              organizationId={current.organization.id}
              organizationName={current.organization.name}
              membershipId={current.membershipId}
            />
          )}
          <p className="text-sm">
            <TextLink href="/account">Back to your account</TextLink>
          </p>
        </>
      )}
    </main>
  );
}

/** The report, streamed in after the page's header so a slow report never holds up the page. */
async function OverviewFigures({
  apiBaseUrl,
  cookieHeader,
  organizationId,
  period,
}: {
  apiBaseUrl: string;
  cookieHeader: string | null;
  organizationId: string;
  period: ReportPeriod;
}) {
  const overview = await getOverviewReport(apiBaseUrl, cookieHeader, organizationId, period);
  return overview.state === 'ok' ? (
    <>
      {overview.report.pending.requestsToAnswer > 0 && (
        <Alert variant="warning" role="status">
          <Inbox aria-hidden="true" />
          <AlertDescription>
            <span>
              {overview.report.pending.requestsToAnswer === 1
                ? '1 booking request is waiting for your answer.'
                : `${overview.report.pending.requestsToAnswer} booking requests are waiting for your answer.`}{' '}
              <TextLink href={`/o/${organizationId}/bookings#requests-heading`}>
                Review requests
              </TextLink>
            </span>
          </AlertDescription>
        </Alert>
      )}
      <KpiCards report={overview.report} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
        <StatusBreakdown report={overview.report} />
        <PopularServices report={overview.report} />
      </div>
      <NextDepartures organizationId={organizationId} report={overview.report} />
      <RecentBookings organizationId={organizationId} report={overview.report} />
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
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
      <Skeleton className="h-56 rounded-xl" />
      <Skeleton className="h-72 rounded-xl" />
    </div>
  );
}
