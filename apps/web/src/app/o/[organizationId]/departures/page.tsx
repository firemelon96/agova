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
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { OrganizationHeader } from '@/components/organization-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { addDays, getDepartures, todayIn } from '@/lib/departures';
import { getOrganization } from '@/lib/organizations';
import { getServices } from '@/lib/services';
import { getServerEnv } from '../../../../env';
import { DeparturesList } from './departures-list';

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
/** The filter's "All services" choice: not a service id, so the filter is dropped. */
const ALL_SERVICES = 'all';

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
      <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight">Departures</h1>
        <Notice tone="error">
          We could not load this organization right now. Please try again shortly.
        </Notice>
      </main>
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
  const span = daysInRange(from, to);

  const departures = await getDepartures(apiBaseUrl, cookieHeader, organizationId, {
    from,
    to,
    ...(serviceId ? { serviceId } : {}),
  });
  if (departures.state === 'signed-out') redirect('/sign-in');

  const base = `/o/${current.organization.id}/departures`;
  const link = (start: string) => {
    const p = new URLSearchParams({ from: start, to: addDays(start, span - 1) });
    if (serviceId) p.set('serviceId', serviceId);
    return `${base}?${p}`;
  };
  const serviceList = services.state === 'ok' ? services.services : [];
  const canManage = current.permissions.includes('services:manage');

  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      <OrganizationHeader organization={current.organization} />
      <form
        method="get"
        action={base}
        className="grid gap-3 rounded-lg border p-4 sm:grid-cols-[1fr_1fr_1.5fr_auto] sm:items-end"
      >
        <div className="grid gap-2">
          <Label htmlFor="from">From</Label>
          <Input id="from" name="from" type="date" defaultValue={from} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="to">To</Label>
          <Input id="to" name="to" type="date" defaultValue={to} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="serviceId">Service</Label>
          <Select name="serviceId" defaultValue={serviceId ?? ALL_SERVICES}>
            <SelectTrigger id="serviceId">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_SERVICES}>All services</SelectItem>
              {serviceList.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button type="submit" variant="outline">
          Show
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">
        Up to {DEPARTURE_RANGE_MAX_DAYS} days at a time. Times are in{' '}
        {current.organization.timezone}.
      </p>
      <nav aria-label="Dates" className="flex flex-wrap items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm">
          <Link href={link(addDays(from, -span))}>← Earlier</Link>
        </Button>
        {from !== today && (
          <Button asChild variant="ghost" size="sm">
            <Link href={link(today)}>Today</Link>
          </Button>
        )}
        <Button asChild variant="ghost" size="sm">
          <Link href={link(addDays(from, span))}>Later →</Link>
        </Button>
      </nav>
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
            now={new Date().toISOString()}
          />
        </>
      )}
    </main>
  );
}
