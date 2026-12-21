import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { PageMain } from '@/components/page-main';
import { getCurrentUser } from '@/lib/current-user';
import { getPlatformOverview, PLATFORM_PATH } from '@/lib/platform';
import { PERIOD_LABELS, periodFromQuery } from '@/lib/reports';
import { getServerEnv } from '../../env';
import { PeriodSelect } from '../o/[organizationId]/period-select';
import { BusinessesTable, PlatformKpis, SetupBreakdown, WorthALook } from './platform-sections';
import { SignInAgain } from './sign-in-again';

/** Back to the dashboard after signing in; anyone who is not an operator then gets the usual 404. */
const SIGN_IN_TO_PLATFORM = `/sign-in?next=${encodeURIComponent(PLATFORM_PATH)}`;

interface PlatformPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * The Kumpas dashboard (ADR-0019): every business at a glance, for platform operators only.
 * The API decides who may see it and answers 404 to anyone else, as for an unknown page; the
 * link in the account menu only shows for operators. `?period=7d|30d|90d`, default 30 days.
 */
export default async function PlatformPage({ searchParams }: PlatformPageProps) {
  // Read the request first: it marks the page dynamic, so the build never prerenders it.
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const period = periodFromQuery((await searchParams).period);
  const me = await getCurrentUser(apiBaseUrl, cookieHeader);
  if (me.state === 'signed-out') redirect(SIGN_IN_TO_PLATFORM);
  // Only a known operator sees anything here, even the title; /me failing counts as not one.
  if (me.state !== 'signed-in' || !me.isOperator) notFound();

  const result = await getPlatformOverview(apiBaseUrl, cookieHeader, period);
  if (result.state === 'signed-out') redirect(SIGN_IN_TO_PLATFORM);
  if (result.state === 'not-found') notFound();
  if (result.state === 'reauth') return <SignInAgain />;

  return (
    <PageMain>
      <PageHeader
        title="Kumpas dashboard"
        description={`Every business on Kumpas, ${PERIOD_LABELS[period].toLowerCase()}. Counts and totals only: no guest's name, email or phone.`}
        actions={<PeriodSelect basePath={PLATFORM_PATH} period={period} />}
      />
      {result.state === 'ok' ? (
        <>
          <PlatformKpis overview={result.overview} />
          <div className="flex flex-wrap items-start gap-4">
            <SetupBreakdown overview={result.overview} />
            <WorthALook overview={result.overview} />
          </div>
          <BusinessesTable overview={result.overview} />
        </>
      ) : (
        <Notice tone="error">
          We could not load the Kumpas dashboard right now. Please try again shortly.
        </Notice>
      )}
    </PageMain>
  );
}
