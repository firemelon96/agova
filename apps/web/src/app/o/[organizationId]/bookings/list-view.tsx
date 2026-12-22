import {
  BOOKINGS_PAGE_SIZE_DEFAULT,
  DEPARTURE_RANGE_MAX_DAYS,
  type BookingStatus,
} from '@agova/validation';
import { Search, X } from 'lucide-react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { DateRangeToolbar } from '@/components/date-range-toolbar';
import { DownloadButton } from '@/components/download-button';
import { Notice } from '@/components/notice';
import { Pager } from '@/components/pager';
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
import {
  bookingStatusLabel,
  bookingsExportPath,
  getBookings,
  partyLabel,
  paymentLabel,
  privateWord,
  sourceLabel,
} from '@/lib/bookings';
import { statusesOf, type StatusFilter } from '@/lib/calendar';
import { departureTimeLabel, formatDateRange, formatLocalDate } from '@/lib/departures';
import { pageCount, pageRange } from '@/lib/pagination';
import { formatMoney, getServices } from '@/lib/services';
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
 * The bookings list: every booking whose trip is in the chosen dates, filtered by service, status
 * and guest, a page at a time. `?view=list&from=&to=[&service=][&status=][&q=][&page=]`.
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
  /** `?service=` as asked; used only when it names one of the organization's services. */
  serviceParam: string | undefined;
  status: StatusFilter;
  q: string;
  page: number;
  /** Owners and admins download the list as CSV (`bookings:export`). */
  canExport: boolean;
  /** The view toggle, at the end of the controls' first row. */
  toolbar: ReactNode;
}) {
  const services = await getServices(apiBaseUrl, cookieHeader, organization.id);
  if (services.state === 'signed-out') redirect('/sign-in');
  const serviceList = (services.state === 'ok' ? services.services : [])
    .map((s) => ({ id: s.id, name: s.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const serviceId = serviceList.some((s) => s.id === serviceParam) ? serviceParam! : null;
  const statuses = statusesOf(status);
  const size = BOOKINGS_PAGE_SIZE_DEFAULT;
  const filter = {
    from,
    to,
    ...(serviceId ? { serviceId } : {}),
    ...(statuses ? { status: statuses } : {}),
    ...(q ? { q } : {}),
  };
  const result = await getBookings(apiBaseUrl, cookieHeader, organization.id, {
    ...filter,
    page,
    pageSize: size,
  });
  if (result.state === 'signed-out') redirect('/sign-in');

  const base = `/o/${organization.id}/bookings`;
  const picked = {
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
  const filtered = serviceId !== null || status !== 'active' || q !== '';
  const bookings = result.state === 'ok' ? result.bookings : [];

  return (
    <>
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
        end={toolbar}
        below={
          <form method="get" action={base} role="search" className="flex gap-2">
            <input type="hidden" name="view" value="list" />
            <input type="hidden" name="from" value={from} />
            <input type="hidden" name="to" value={to} />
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
          params={{ view: 'list', from, to, ...(q ? { q } : {}) }}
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
                href={link({ from, to })}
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
              {pageRange(page, size, total)} {total === 1 ? 'booking' : 'bookings'}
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
                  <TableHead className="w-32 sm:w-44">Trip date</TableHead>
                  <TableHead>Guest</TableHead>
                  <TableHead className="hidden md:table-cell">Trip</TableHead>
                  <TableHead className="hidden w-28 sm:table-cell">Status</TableHead>
                  <TableHead className="hidden w-40 text-right lg:table-cell">Payment</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bookings.map((b) => {
                  const money = paymentLabel(b.payment);
                  return (
                    <TableRow key={b.id} data-testid="bookings-row">
                      <TableCell className="align-top whitespace-normal">
                        <span className="font-medium">
                          {formatLocalDate(b.departure.localDate)}
                        </span>
                        <span className="block text-xs text-muted-foreground tabular-nums">
                          {departureTimeLabel(b.departure)}
                        </span>
                      </TableCell>
                      <TableCell className="align-top whitespace-normal">
                        <Link
                          href={`${base}/${b.id}`}
                          className="font-medium break-words hover:underline focus-visible:underline focus-visible:outline-none"
                        >
                          {b.guest.name}
                        </Link>{' '}
                        <span className="font-mono text-xs text-muted-foreground">
                          {b.reference}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {partyLabel(b)}
                          {b.isPrivate ? ` · ${privateWord(b)}` : ''} · {sourceLabel(b.source)}
                        </span>
                        {/* Smaller screens: the trip, status and payment go under the guest. */}
                        <span className="mt-1 block text-xs break-words md:hidden">
                          {b.departure.serviceName}
                        </span>
                        <span className="mt-2 flex flex-wrap items-center gap-2 lg:hidden">
                          <Badge variant={STATUS_BADGE[b.status]} className="sm:hidden">
                            {bookingStatusLabel(b.status)}
                          </Badge>
                          <Badge variant={money.tone}>{money.label}</Badge>
                          {b.payment.balanceAmount > 0 && (
                            <span className="text-xs tabular-nums">
                              {formatMoney(b.payment.balanceAmount, b.currency)} due
                            </span>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="hidden align-top whitespace-normal md:table-cell">
                        <span className="break-words">{b.departure.serviceName}</span>
                      </TableCell>
                      <TableCell className="hidden align-top sm:table-cell">
                        <Badge variant={STATUS_BADGE[b.status]}>
                          {bookingStatusLabel(b.status)}
                        </Badge>
                      </TableCell>
                      <TableCell className="hidden align-top text-right lg:table-cell">
                        <Badge variant={money.tone}>{money.label}</Badge>
                        {b.payment.balanceAmount > 0 && (
                          <span className="mt-1 block text-xs text-muted-foreground tabular-nums">
                            {formatMoney(b.payment.balanceAmount, b.currency)} due
                          </span>
                        )}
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
