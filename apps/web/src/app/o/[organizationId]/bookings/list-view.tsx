import {
  BOOKINGS_PAGE_SIZE_DEFAULT,
  DEPARTURE_RANGE_MAX_DAYS,
  type BookingStatus,
  type Service,
  type ServiceKind,
} from '@agova/validation';
import { Search, X } from 'lucide-react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { DateRangeToolbar } from '@/components/date-range-toolbar';
import { DownloadButton } from '@/components/download-button';
import { Notice } from '@/components/notice';
import { Pager } from '@/components/pager';
import { ServiceTypeBadge } from '@/components/service-type-badge';
import { TypeTabs } from '@/components/type-tabs';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { bookingsExportPath, getBookings, paymentLabel } from '@/lib/bookings';
import { rowCells, statusText } from '@/lib/booking-rows';
import { statusesOf, type StatusFilter } from '@/lib/calendar';
import { formatDateRange } from '@/lib/departures';
import { pageCount, pageRange } from '@/lib/pagination';
import { SERVICE_TYPES, serviceTypeOf } from '@/lib/service-types';
import { formatMoney } from '@/lib/services';
import { CalendarFilters } from './calendar-filters';

const STATUS_BADGE: Record<BookingStatus, 'success' | 'warning' | 'secondary' | 'danger'> = {
  CONFIRMED: 'success',
  PENDING: 'warning',
  COMPLETED: 'secondary',
  NO_SHOW: 'secondary',
  CANCELLED: 'danger',
  EXPIRED: 'danger',
};

/**
 * The bookings list: every booking whose trip is in the chosen dates, filtered by type, service,
 * status and guest, a page at a time. `?view=list&from=&to=[&type=][&service=][&status=][&q=][&page=]`.
 * With more than one type, tabs with counts pick the type (bookings by type, 2026-12-22).
 */
export async function ListView({
  apiBaseUrl,
  cookieHeader,
  organization,
  today,
  earliest,
  latest,
  from,
  to,
  services,
  kinds,
  kind,
  serviceParam,
  status,
  q,
  page,
  canExport,
  toolbar,
}: {
  apiBaseUrl: string;
  cookieHeader: string | null;
  organization: { id: string; timezone: string };
  today: string;
  earliest: string;
  latest: string;
  from: string;
  to: string;
  /** The organization's services, for the service filter. */
  services: readonly Service[];
  /** The types the business has; tabs only with more than one. */
  kinds: readonly ServiceKind[];
  /** The type tab open; null on All. */
  kind: ServiceKind | null;
  /** `?service=` as asked; used only when it names one of the tab's services. */
  serviceParam: string | undefined;
  status: StatusFilter;
  q: string;
  page: number;
  /** Owners and admins download the list as CSV (`bookings:export`). */
  canExport: boolean;
  /** The view toggle, at the end of the controls' first row. */
  toolbar: ReactNode;
}) {
  const serviceList = services
    .filter((s) => kind === null || s.kind === kind)
    .map((s) => ({ id: s.id, name: s.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const serviceId = serviceList.some((s) => s.id === serviceParam) ? serviceParam! : null;
  const statuses = statusesOf(status);
  const size = BOOKINGS_PAGE_SIZE_DEFAULT;
  // The tabs count every booking in the dates, status and search, whatever the service.
  const common = {
    from,
    to,
    ...(statuses ? { status: statuses } : {}),
    ...(q ? { q } : {}),
  };
  const filter = {
    ...common,
    ...(kind ? { kind } : {}),
    ...(serviceId ? { serviceId } : {}),
  };
  const tabbed = kinds.length > 1;
  const [result, counts] = await Promise.all([
    getBookings(apiBaseUrl, cookieHeader, organization.id, { ...filter, page, pageSize: size }),
    tabbed
      ? Promise.all(
          [null, ...kinds].map(async (k) => {
            const r = await getBookings(apiBaseUrl, cookieHeader, organization.id, {
              ...common,
              ...(k ? { kind: k } : {}),
              page: 1,
              pageSize: 1,
            });
            return [k ?? 'all', r.state === 'ok' ? r.total : undefined] as const;
          }),
        )
      : Promise.resolve([]),
  ]);
  if (result.state === 'signed-out') redirect('/sign-in');
  const countOf = new Map<string, number | undefined>(counts);

  const base = `/o/${organization.id}/bookings`;
  const typeParam: Record<string, string> = kind ? { type: serviceTypeOf(kind).slug } : {};
  const picked = {
    ...typeParam,
    ...(serviceId ? { service: serviceId } : {}),
    ...(status !== 'active' ? { status } : {}),
  };
  const filters = { ...picked, ...(q ? { q } : {}) };
  const link = (params: Record<string, string>) =>
    `${base}?${new URLSearchParams({ view: 'list', ...params })}`;
  const total = result.state === 'ok' ? (result.total ?? result.bookings.length) : 0;
  const count = pageCount(total, size);
  // A page past the last, after a filter or a cancellation: the last page.
  if (result.state === 'ok' && total > 0 && page > count) {
    redirect(link({ from, to, ...filters, page: String(count) }));
  }
  // The tab is not a filter: "Clear filters" keeps it.
  const filtered = serviceId !== null || status !== 'active' || q !== '';
  // A tab keeps the dates, status and search, and drops the service, which is of one type.
  const tabLink = (k: ServiceKind | null) =>
    link({
      from,
      to,
      ...(k ? { type: serviceTypeOf(k).slug } : {}),
      ...(status !== 'active' ? { status } : {}),
      ...(q ? { q } : {}),
    });
  const bookings = result.state === 'ok' ? result.bookings : [];
  // A package's days by service, for its When (ADR-0014); anything else is one day.
  const packageDays = new Map(
    services.flatMap((s) =>
      s.tourType === 'PACKAGE' && s.durationDays ? [[s.id, s.durationDays] as const] : [],
    ),
  );
  // The Type column on All only: a type tab already says the type.
  const showType = tabbed && kind === null;
  // The Rentals tab has a rental's own columns (board RentalBookingsList); All words a rental's
  // What, When and Party like the other types (board TypeBookingsList).
  const onlyKind = kind ?? (kinds.length === 1 ? kinds[0] : null);
  const rentalsTab = onlyKind === 'RENTAL';
  const staysTab = onlyKind === 'ACCOMMODATION';

  return (
    <>
      {/* On a phone the view switch sits above the tabs, as on Month and Week. */}
      <div className="sm:hidden">{toolbar}</div>
      {tabbed && (
        <TypeTabs
          label="Booking type"
          tabs={[
            {
              key: 'all',
              label: 'All',
              href: tabLink(null),
              current: kind === null,
              ...countProp(countOf.get('all')),
            },
            ...SERVICE_TYPES.filter((t) => kinds.includes(t.kind)).map((t) => ({
              key: t.slug,
              label: t.plural,
              href: tabLink(t.kind),
              current: kind === t.kind,
              kind: t.kind,
              ...countProp(countOf.get(t.kind)),
            })),
          ]}
        />
      )}
      <DateRangeToolbar
        base={base}
        params={{ view: 'list', ...filters }}
        from={from}
        to={to}
        today={today}
        earliest={earliest}
        latest={latest}
        maxDays={DEPARTURE_RANGE_MAX_DAYS}
        name="bookings"
        variant="card"
        end={<div className="hidden sm:contents">{toolbar}</div>}
        below={
          <form method="get" action={base} role="search" className="flex gap-2">
            <input type="hidden" name="view" value="list" />
            <input type="hidden" name="from" value={from} />
            <input type="hidden" name="to" value={to} />
            {kind && <input type="hidden" name="type" value={serviceTypeOf(kind).slug} />}
            {serviceId && <input type="hidden" name="service" value={serviceId} />}
            {status !== 'active' && <input type="hidden" name="status" value={status} />}
            <Label htmlFor="bookings-search" className="sr-only">
              Guest or reference
            </Label>
            <div className="relative flex-1">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                id="bookings-search"
                name="q"
                type="search"
                defaultValue={q}
                maxLength={100}
                placeholder="Search by guest name, phone, email or reference"
                className="h-9 bg-card pl-8"
              />
            </div>
            <Button type="submit" variant="outline">
              Search
            </Button>
          </form>
        }
      >
        <CalendarFilters
          base={base}
          params={{ view: 'list', from, to, ...typeParam, ...(q ? { q } : {}) }}
          services={serviceList}
          serviceId={serviceId}
          status={status}
        />
      </DateRangeToolbar>

      {result.state !== 'ok' ? (
        <Notice tone="error">
          We could not load the bookings right now. Please try again shortly.
        </Notice>
      ) : bookings.length === 0 ? (
        <Notice tone="info">
          <span data-testid="bookings-list-empty">
            {filtered
              ? `No bookings match these filters from ${formatDateRange(from, to)}. `
              : `No bookings from ${formatDateRange(from, to)}.`}
            {filtered && (
              <Link
                href={link({ from, to, ...typeParam })}
                scroll={false}
                className="font-medium underline underline-offset-4"
              >
                Clear filters
              </Link>
            )}
          </span>
        </Notice>
      ) : (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <p aria-live="polite" data-testid="bookings-list-count">
              {pageRange(page, size, total)} {total === 1 ? 'booking' : 'bookings'} · sorted by{' '}
              {rentalsTab ? 'pick-up' : staysTab ? 'check-in' : 'trip date'}
            </p>
            {q && (
              <Link
                href={link({ from, to, ...picked })}
                scroll={false}
                className="inline-flex items-center gap-1 hover:text-foreground"
              >
                <X aria-hidden="true" className="size-3.5" />
                Clear search “{q}”
              </Link>
            )}
            {canExport && (
              <span className="ml-auto">
                {/* Every booking that matches, not only this page. */}
                <DownloadButton
                  path={bookingsExportPath(organization.id, filter)}
                  filename={`bookings-${from}-to-${to}.csv`}
                >
                  Download CSV
                </DownloadButton>
              </span>
            )}
          </div>
          <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
            <Table data-testid="bookings-table">
              <TableHeader>
                <TableRow>
                  <TableHead>Guest</TableHead>
                  {showType && <TableHead className="hidden w-28 md:table-cell">Type</TableHead>}
                  {rentalsTab ? (
                    <>
                      <TableHead className="hidden md:table-cell">Item</TableHead>
                      <TableHead className="hidden w-40 sm:table-cell">Pick-up</TableHead>
                      <TableHead className="hidden w-40 sm:table-cell">Return</TableHead>
                      <TableHead className="hidden w-24 md:table-cell">Length</TableHead>
                    </>
                  ) : (
                    <>
                      <TableHead className="hidden md:table-cell">What</TableHead>
                      <TableHead className="hidden w-44 sm:table-cell">When</TableHead>
                      <TableHead className="hidden w-36 md:table-cell">Party</TableHead>
                    </>
                  )}
                  <TableHead className="hidden w-28 sm:table-cell">Status</TableHead>
                  <TableHead className="hidden w-36 text-right lg:table-cell">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bookings.map((b) => {
                  const money = paymentLabel(b.payment);
                  const cells = rowCells(b, packageDays);
                  const { route, when, party } = cells;
                  const own = rentalsTab ? cells.rental : null;
                  const total = (
                    <>
                      <span className="font-medium tabular-nums">
                        {formatMoney(b.price.totalAmount, b.currency)}
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 lg:justify-end">
                        <Badge variant={money.tone}>{money.label}</Badge>
                        {b.payment.balanceAmount > 0 && (
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {formatMoney(b.payment.balanceAmount, b.currency)} due
                          </span>
                        )}
                      </span>
                    </>
                  );
                  return (
                    <TableRow key={b.id} data-testid="bookings-row">
                      <TableCell className="align-top whitespace-normal">
                        <Link
                          href={`${base}/${b.id}`}
                          className="font-medium break-words hover:underline focus-visible:underline focus-visible:outline-none"
                        >
                          {b.guest.name}
                        </Link>
                        <span className="block font-mono text-xs text-muted-foreground">
                          {b.reference}
                        </span>
                        {/* Smaller screens: the other columns fold in under the guest. */}
                        <span className="mt-1.5 grid gap-0.5 text-xs md:hidden">
                          <span className="break-words">
                            {showType && (
                              <span className="mr-1.5 inline-block align-middle">
                                <ServiceTypeBadge kind={cells.kind} />
                              </span>
                            )}
                            {cells.what}
                          </span>
                          {route && (
                            <span className="break-words text-muted-foreground">{route}</span>
                          )}
                          <span className="text-muted-foreground tabular-nums sm:hidden">
                            {when}
                          </span>
                          {own ? (
                            <span className="text-muted-foreground">{own.length}</span>
                          ) : (
                            <span className="text-muted-foreground">{party}</span>
                          )}
                        </span>
                        <span className="mt-2 flex flex-wrap items-center gap-2 sm:hidden">
                          <Badge variant={STATUS_BADGE[b.status]}>{statusText(b)}</Badge>
                        </span>
                        <span className="mt-2 block lg:hidden">{total}</span>
                      </TableCell>
                      {showType && (
                        <TableCell className="hidden align-top md:table-cell">
                          <ServiceTypeBadge kind={cells.kind} />
                        </TableCell>
                      )}
                      <TableCell className="hidden align-top whitespace-normal md:table-cell">
                        <span className="break-words">{cells.what}</span>
                        {route && (
                          <span className="block text-xs break-words text-muted-foreground">
                            {route}
                          </span>
                        )}
                      </TableCell>
                      {own ? (
                        <>
                          <TableCell className="hidden align-top whitespace-normal tabular-nums sm:table-cell">
                            {own.pickup}
                          </TableCell>
                          <TableCell className="hidden align-top whitespace-normal tabular-nums sm:table-cell">
                            {own.returns}
                          </TableCell>
                          <TableCell className="hidden align-top whitespace-normal md:table-cell">
                            {own.length}
                          </TableCell>
                        </>
                      ) : (
                        <>
                          <TableCell className="hidden align-top whitespace-normal tabular-nums sm:table-cell">
                            {when}
                          </TableCell>
                          <TableCell className="hidden align-top whitespace-normal md:table-cell">
                            {party}
                          </TableCell>
                        </>
                      )}
                      <TableCell className="hidden align-top sm:table-cell">
                        <Badge variant={STATUS_BADGE[b.status]}>{statusText(b)}</Badge>
                      </TableCell>
                      <TableCell className="hidden align-top text-right whitespace-normal lg:table-cell">
                        {total}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <Pager
            page={page}
            count={count}
            label="Bookings pages"
            href={(p) => link({ from, to, ...filters, ...(p > 1 ? { page: String(p) } : {}) })}
          />
        </div>
      )}
    </>
  );
}

/** A tab's count, when it could be read. */
function countProp(n: number | undefined): { count?: number } {
  return n === undefined ? {} : { count: n };
}
