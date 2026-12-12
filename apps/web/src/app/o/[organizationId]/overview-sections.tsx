import type { OverviewReport, ReportPeriod } from '@agova/validation';
import { CalendarCheck, CalendarDays, Clock, Wallet, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { TextLink } from '@/components/text-link';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { PERIOD_LABELS, pendingLabel, STATUS_TONES, statusBreakdown, timeAgo } from '@/lib/reports';
import { formatMoney } from '@/lib/services';
import { cn } from '@/lib/utils';

// The Overview's sections (ADR-0016): counts and plain labelled bars, no charts.

const PERIODS: ReportPeriod[] = ['7d', '30d', '90d'];

/** The period presets, as links: the page reloads with `?period=`. */
export function PeriodPicker({
  organizationId,
  period,
}: {
  organizationId: string;
  period: ReportPeriod;
}) {
  return (
    <nav aria-label="Reporting period" className="inline-flex rounded-lg border bg-muted p-0.5">
      {PERIODS.map((p) => (
        <Link
          key={p}
          href={`/o/${organizationId}?period=${p}`}
          aria-current={p === period ? 'page' : undefined}
          scroll={false}
          className={cn(
            'rounded-md px-3 py-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
            p === period && 'bg-background text-foreground shadow-sm',
          )}
        >
          {PERIOD_LABELS[p].replace('Last ', '')}
        </Link>
      ))}
    </nav>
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
    <Card className="gap-2 py-4">
      <CardContent className="grid gap-1 px-4">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Icon className="size-4" aria-hidden="true" />
          {label}
        </p>
        <p className="text-2xl font-semibold tracking-tight tabular-nums" data-testid={testId}>
          {value}
        </p>
        <p className="text-xs text-muted-foreground">{context}</p>
      </CardContent>
    </Card>
  );
}

/** The headline figures. Revenue only when the API sent it (owners and admins). */
export function KpiCards({ report }: { report: OverviewReport }) {
  const periodWords = PERIOD_LABELS[report.period.preset].toLowerCase();
  return (
    <section
      aria-label="Key figures"
      className={cn(
        'grid gap-4 sm:grid-cols-2',
        report.revenue ? 'lg:grid-cols-4' : 'lg:grid-cols-3',
      )}
    >
      <Kpi
        icon={CalendarCheck}
        label="Bookings made"
        value={String(report.bookingsMade)}
        context={`Staff and online, ${periodWords}`}
        testId="kpi-bookings-made"
      />
      {report.revenue && (
        <Kpi
          icon={Wallet}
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
        icon={CalendarDays}
        label="Upcoming"
        value={String(report.upcoming.bookings)}
        context={`${report.upcoming.guests} ${report.upcoming.guests === 1 ? 'guest' : 'guests'}, confirmed, next 7 days`}
        testId="kpi-upcoming"
      />
    </section>
  );
}

function Bar({ percent, className }: { percent: number; className: string }) {
  return (
    <div className="h-2 w-full rounded-full bg-muted" aria-hidden="true">
      <div
        className={cn('h-2 rounded-full', className)}
        style={{ width: `${Math.max(percent, percent > 0 ? 2 : 0)}%` }}
      />
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

export function StatusBreakdown({ report }: { report: OverviewReport }) {
  const rows = statusBreakdown(report);
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Bookings by status</h2>
        </CardTitle>
        <CardDescription>
          Bookings made in the {PERIOD_LABELS[report.period.preset].toLowerCase()}, by where they
          stand now.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <Empty>No bookings were made in this period.</Empty>
        ) : (
          <ul className="grid gap-3">
            {rows.map((row) => (
              <li
                key={row.status}
                className="grid grid-cols-[6.5rem_1fr_2.5rem] items-center gap-3 text-sm"
              >
                <Badge variant={STATUS_TONES[row.status].badge}>
                  {bookingStatusLabel(row.status)}
                </Badge>
                <Bar percent={row.percent} className={STATUS_TONES[row.status].bar} />
                <span className="text-right font-medium tabular-nums">{row.count}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function PopularServices({ report }: { report: OverviewReport }) {
  const most = report.popularServices[0]?.bookings ?? 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Popular services</h2>
        </CardTitle>
        <CardDescription>
          Most booked in this period, cancelled and expired left out.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {report.popularServices.length === 0 ? (
          <Empty>No services were booked in this period.</Empty>
        ) : (
          <ul className="grid gap-4">
            {report.popularServices.map((s) => (
              <li key={s.serviceId} className="grid gap-1.5 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium">{s.name}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {s.bookings} {s.bookings === 1 ? 'booking' : 'bookings'}
                    {s.revenueAmount !== undefined &&
                      ` · ${formatMoney(s.revenueAmount, report.currency)}`}
                  </span>
                </div>
                <Bar percent={most === 0 ? 0 : (s.bookings / most) * 100} className="bg-primary" />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function NextDepartures({
  organizationId,
  report,
}: {
  organizationId: string;
  report: OverviewReport;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Next departures</h2>
        </CardTitle>
        <CardDescription>
          The next 7 days, with bookings ·{' '}
          <TextLink href={`/o/${organizationId}/departures`}>All departures</TextLink>
        </CardDescription>
      </CardHeader>
      <CardContent>
        {report.nextDepartures.length === 0 ? (
          <Empty>No booked departures in the next 7 days.</Empty>
        ) : (
          <ul className="grid divide-y">
            {report.nextDepartures.map((d) => (
              <li key={d.departureId} className="py-2 first:pt-0 last:pb-0">
                <Link
                  href={`/o/${organizationId}/bookings?${new URLSearchParams({ view: 'list', from: d.localDate, to: d.localDate, service: d.serviceId })}`}
                  className="grid grid-cols-[1fr_auto] items-center gap-3 rounded-md text-sm hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <span className="grid gap-0.5">
                    <span className="font-medium">{d.serviceName}</span>
                    <span className="text-muted-foreground">
                      {formatLocalDate(d.localDate)} · {departureTimeLabel(d)} · {d.guests}{' '}
                      {d.guests === 1 ? 'guest' : 'guests'}
                    </span>
                  </span>
                  {d.isPrivate ? (
                    <Badge variant="info">Private</Badge>
                  ) : d.seatsLeft === 0 ? (
                    <Badge variant="warning">Full</Badge>
                  ) : (
                    <span className="text-muted-foreground tabular-nums">
                      {d.seatsLeft} of {d.capacity} left
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function RecentBookings({
  organizationId,
  report,
}: {
  organizationId: string;
  report: OverviewReport;
}) {
  const now = new Date();
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Recent bookings</h2>
        </CardTitle>
        <CardDescription>
          The newest bookings ·{' '}
          <TextLink href={`/o/${organizationId}/bookings`}>All bookings</TextLink>
        </CardDescription>
      </CardHeader>
      <CardContent>
        {report.recentBookings.length === 0 ? (
          <Empty>No bookings yet. New bookings, by staff or online, show here.</Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Guest</TableHead>
                <TableHead>Trip</TableHead>
                <TableHead className="hidden md:table-cell">Party</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.recentBookings.map((b) => (
                <TableRow key={b.id}>
                  <TableCell>
                    <TextLink
                      href={`/o/${organizationId}/bookings/${b.id}`}
                      className="font-medium"
                    >
                      {b.guestName}
                    </TextLink>
                    <div className="text-xs text-muted-foreground">
                      {sourceLabel(b.source)} ·{' '}
                      {timeAgo(b.createdAt, now) ??
                        formatInstant(b.createdAt, report.period.timezone)}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div>{b.serviceName}</div>
                    <div className="text-xs text-muted-foreground">
                      {formatLocalDate(b.localDate)} · {departureTimeLabel(b)}
                      {b.isPrivate && ' · Private'}
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{partyLabel(b)}</TableCell>
                  <TableCell>
                    <Badge variant={STATUS_TONES[b.status].badge}>
                      {bookingStatusLabel(b.status)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatMoney(b.totalAmount, report.currency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
