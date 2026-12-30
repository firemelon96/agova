import { nightsBetween, type OverviewReport } from '@agova/validation';
import { guestsLabel, rentalSpan } from '@/lib/rental-booking';
import {
  ArrowRight,
  CalendarDays,
  Clock,
  PhilippinePeso,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { TextLink } from '@/components/text-link';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { bookingStatusLabel, formatInstant, partyLabel, sourceLabel } from '@/lib/bookings';
import { departureTimeLabel, formatLocalDate } from '@/lib/departures';
import {
  departureDayLabel,
  localToday,
  PERIOD_LABELS,
  pendingLabel,
  STATUS_TONES,
  statusBreakdown,
  timeAgo,
} from '@/lib/reports';
import { formatMoney } from '@/lib/services';
import { nightsLabel, stayPartyLabel, staySpan } from '@/lib/stay-booking';
import { cn } from '@/lib/utils';

// The Overview's sections (ADR-0016; Current app board, Main): counts and plain labelled bars, no
// charts.

/** A white panel with a heading, and a link at the end of the heading's row when given. */
function Panel({
  id,
  title,
  description,
  link,
  className,
  bodyClassName,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  link?: { href: string; label: string };
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn('flex min-w-0 flex-col rounded-xl border bg-card shadow-xs', className)}
    >
      <div className="flex items-baseline justify-between gap-3 px-5 pt-5">
        <div className="grid gap-0.5">
          <h2 id={id} className="text-base font-semibold">
            {title}
          </h2>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        {link && (
          <TextLink href={link.href} className="shrink-0 text-[13px]">
            {link.label}
          </TextLink>
        )}
      </div>
      <div className={cn('px-5 pt-4 pb-5', bodyClassName)}>{children}</div>
    </section>
  );
}

function Kpi({
  icon: Icon,
  label,
  value,
  context,
  testId,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  context: string;
  testId: string;
}) {
  return (
    <article className="flex flex-col gap-2 rounded-xl border bg-card p-5 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
        <span
          aria-hidden="true"
          className="grid size-8 place-items-center rounded-lg bg-muted text-muted-foreground"
        >
          <Icon className="size-4" />
        </span>
      </div>
      <p
        className="text-[28px] leading-9 font-semibold tracking-tight tabular-nums"
        data-testid={testId}
      >
        {value}
      </p>
      <p className="text-xs text-muted-foreground">{context}</p>
    </article>
  );
}

/** The headline figures. Revenue only when the API sent it (owners and admins). */
export function KpiCards({ report }: { report: OverviewReport }) {
  const periodWords = PERIOD_LABELS[report.period.preset].toLowerCase();
  return (
    <section
      aria-label="Summary"
      className="grid grid-cols-[repeat(auto-fit,minmax(230px,1fr))] gap-4"
    >
      <Kpi
        icon={CalendarDays}
        label="Bookings made"
        value={String(report.bookingsMade)}
        context={`Staff and online, ${periodWords}`}
        testId="kpi-bookings-made"
      />
      {report.revenue && (
        <Kpi
          icon={report.currency === 'PHP' ? PhilippinePeso : Wallet}
          label="Revenue received"
          value={formatMoney(report.revenue.netAmount, report.currency)}
          context={
            report.revenue.refundedAmount > 0
              ? `${formatMoney(report.revenue.receivedAmount, report.currency)} received less ${formatMoney(report.revenue.refundedAmount, report.currency)} refunded, ${periodWords}`
              : `Payments received less refunds, ${periodWords}`
          }
          testId="kpi-revenue"
        />
      )}
      <Kpi
        icon={Clock}
        label="Pending"
        value={String(report.pending.requestsToAnswer + report.pending.depositsDue)}
        context={pendingLabel(report.pending)}
        testId="kpi-pending"
      />
      <Kpi
        icon={ArrowRight}
        label="Upcoming"
        value={String(report.upcoming.bookings)}
        context={`${report.upcoming.guests} ${report.upcoming.guests === 1 ? 'guest' : 'guests'} confirmed, next 7 days`}
        testId="kpi-upcoming"
      />
    </section>
  );
}

function Bar({ percent }: { percent: number }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
      <div
        className="h-2 rounded-full bg-primary"
        style={{ width: `${Math.max(percent, percent > 0 ? 2 : 0)}%` }}
      />
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

export function StatusBreakdown({ report }: { report: OverviewReport }) {
  const rows = statusBreakdown(report);
  const most = Math.max(0, ...rows.map((row) => row.count));
  return (
    <Panel
      id="overview-status"
      title="Bookings by status"
      description={`Bookings made in the ${PERIOD_LABELS[report.period.preset].toLowerCase()}, as they stand now.`}
      className="flex-[1_1_320px]"
    >
      {rows.length === 0 ? (
        <Empty>No bookings in this period.</Empty>
      ) : (
        <>
          <ul className="grid gap-3">
            {rows.map((row) => (
              <li
                key={row.status}
                className="grid grid-cols-[6rem_minmax(0,1fr)_2.5rem] items-center gap-2.5 text-sm"
              >
                <Badge variant={STATUS_TONES[row.status].badge} className="justify-self-start">
                  {bookingStatusLabel(row.status)}
                </Badge>
                <Bar percent={most === 0 ? 0 : (row.count / most) * 100} />
                <span className="text-right font-semibold tabular-nums">{row.count}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 border-t pt-3 text-xs text-muted-foreground">
            {report.bookingsMade} {report.bookingsMade === 1 ? 'booking' : 'bookings'}. Pending:
            unpaid deposits and requests waiting for an answer.
          </p>
        </>
      )}
    </Panel>
  );
}

export function PopularServices({
  organizationId,
  report,
}: {
  organizationId: string;
  report: OverviewReport;
}) {
  const most = report.popularServices[0]?.bookings ?? 0;
  return (
    <Panel
      id="overview-popular"
      title="Popular services"
      description={`Most booked in the ${PERIOD_LABELS[report.period.preset].toLowerCase()}, cancelled and expired left out.`}
      className="flex-[1_1_320px]"
    >
      {report.popularServices.length === 0 ? (
        <Empty>
          Your services show here once they are booked.{' '}
          <TextLink href={`/o/${organizationId}/services`}>See services</TextLink>
        </Empty>
      ) : (
        <ol className="grid gap-3.5">
          {report.popularServices.map((s) => (
            <li key={s.serviceId} className="grid gap-1.5 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-medium">{s.name}</span>
                <span className="text-muted-foreground tabular-nums">
                  <b className="font-semibold text-foreground">{s.bookings}</b>{' '}
                  {s.bookings === 1 ? 'booking' : 'bookings'}
                  {s.revenueAmount !== undefined &&
                    ` · ${formatMoney(s.revenueAmount, report.currency)}`}
                </span>
              </div>
              <Bar percent={most === 0 ? 0 : (s.bookings / most) * 100} />
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

export function NextDepartures({
  organizationId,
  report,
}: {
  organizationId: string;
  report: OverviewReport;
}) {
  const today = localToday(report.period.timezone);
  return (
    <Panel
      id="overview-departures"
      title="Next departures"
      link={{ href: `/o/${organizationId}/departures`, label: 'All departures' }}
      className="flex-[1_1_320px]"
      bodyClassName="pt-2"
    >
      {report.nextDepartures.length === 0 ? (
        <Empty>No departures with bookings in the next 7 days.</Empty>
      ) : (
        <ul className="grid divide-y">
          {report.nextDepartures.map((d) => (
            <li key={d.departureId}>
              <Link
                href={`/o/${organizationId}/bookings?${new URLSearchParams({ view: 'list', from: d.localDate, to: d.localDate, service: d.serviceId })}`}
                className="flex items-center gap-3 rounded-md py-2.5 text-sm hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <span className="flex w-13 flex-none flex-col">
                  <span className="text-xs text-muted-foreground">
                    <span className="sr-only">{formatLocalDate(d.localDate)}</span>
                    <span aria-hidden="true">{departureDayLabel(d.localDate, today)}</span>
                  </span>
                  <span className="font-semibold tabular-nums">{d.localTime}</span>
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">{d.serviceName}</span>
                  <span className="text-xs text-muted-foreground">
                    {d.periodName ? `${d.periodName} · ` : ''}
                    {d.guests} {d.guests === 1 ? 'guest' : 'guests'}
                    {d.isPrivate &&
                      (d.serviceKind === 'TRANSFER' ? ' · whole vehicle' : ' · private')}
                  </span>
                </span>
                <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                  {d.isPrivate
                    ? d.serviceKind === 'TRANSFER'
                      ? 'Whole vehicle'
                      : 'Private'
                    : d.seatsLeft === 0
                      ? 'Full'
                      : `${d.seatsLeft} of ${d.capacity} left`}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function RecentBookings({
  organizationId,
  report,
  newBooking,
}: {
  organizationId: string;
  report: OverviewReport;
  /** The New booking dialog's button, for staff who can book. */
  newBooking?: ReactNode;
}) {
  const now = new Date();
  return (
    <Panel
      id="overview-recent"
      title="Recent bookings"
      link={{ href: `/o/${organizationId}/bookings`, label: 'All bookings' }}
      className="flex-[2_1_560px]"
      bodyClassName="px-0 pt-2 pb-0"
    >
      {report.recentBookings.length === 0 ? (
        <div className="px-5 pt-4 pb-8 text-center text-sm text-muted-foreground">
          <p className="font-semibold text-foreground">No bookings yet</p>
          <p>Share your public page or add a booking yourself.</p>
          {newBooking && <div className="mt-3">{newBooking}</div>}
        </div>
      ) : (
        <Table className="min-w-[620px]">
          <TableHeader>
            <TableRow>
              <TableHead className="w-[30%] pl-4">Guest</TableHead>
              <TableHead className="w-[30%]">Trip</TableHead>
              <TableHead className="w-[16%]">Party</TableHead>
              <TableHead className="w-[12%]">Status</TableHead>
              <TableHead className="w-[12%] pr-4 text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.recentBookings.map((b) => (
              <TableRow key={b.id}>
                <TableCell className="pl-4">
                  <TextLink href={`/o/${organizationId}/bookings/${b.id}`} className="font-medium">
                    {b.guestName}
                  </TextLink>
                  <div className="text-xs text-muted-foreground">
                    {sourceLabel(b.source)} ·{' '}
                    {timeAgo(b.createdAt, now) ??
                      formatInstant(b.createdAt, report.period.timezone)}
                  </div>
                </TableCell>
                {b.stay ? (
                  <>
                    <TableCell>
                      <div>
                        {b.serviceName}
                        {b.stay.rooms > 1 && ` × ${b.stay.rooms}`}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {staySpan(b.stay)} ·{' '}
                        {nightsLabel(nightsBetween(b.stay.checkIn, b.stay.checkOut))}
                      </div>
                    </TableCell>
                    <TableCell>{stayPartyLabel(b)}</TableCell>
                  </>
                ) : b.rental ? (
                  <>
                    <TableCell>
                      <div>
                        {b.serviceName} × {b.rental.count}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {rentalSpan({
                          localDate: b.localDate,
                          localTime: b.localTime,
                          returnDate: b.rental.returnDate,
                          returnTime: b.rental.returnTime,
                        })}
                      </div>
                    </TableCell>
                    <TableCell>{guestsLabel(b.adults)}</TableCell>
                  </>
                ) : (
                  <>
                    <TableCell>
                      <div>{b.serviceName}</div>
                      <div className="text-xs text-muted-foreground">
                        {formatLocalDate(b.localDate)} · {departureTimeLabel(b)}
                      </div>
                    </TableCell>
                    <TableCell>
                      {partyLabel(b)}
                      {b.isPrivate &&
                        (b.serviceKind === 'TRANSFER' ? ' · whole vehicle' : ' · private')}
                    </TableCell>
                  </>
                )}
                <TableCell>
                  <Badge variant={STATUS_TONES[b.status].badge}>
                    {bookingStatusLabel(b.status)}
                  </Badge>
                </TableCell>
                <TableCell className="pr-4 text-right tabular-nums">
                  {formatMoney(b.totalAmount, report.currency)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}
