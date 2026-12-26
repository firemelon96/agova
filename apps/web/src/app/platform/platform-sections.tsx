import type { PlatformGatewayState, PlatformOverview, PlatformSetup } from '@agova/validation';
import {
  Building2,
  CalendarDays,
  PhilippinePeso,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  attentionList,
  GATEWAY_LABELS,
  lastBookingLabel,
  PLAN_LABELS,
  SETUP_STEPS,
  setupProgress,
  shortDate,
  type Attention,
} from '@/lib/platform';
import { PERIOD_LABELS } from '@/lib/reports';
import { formatMoney } from '@/lib/services';
import { cn } from '@/lib/utils';

// The Kumpas dashboard's sections (ADR-0019; canvas board "Kumpas dashboard (proposal)"). Counts
// and totals only: the API sends no guest details, and nothing here asks for any.

function Panel({
  id,
  title,
  description,
  aside,
  className,
  bodyClassName,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  aside?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn('flex min-w-0 flex-col rounded-xl border bg-card shadow-xs', className)}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3 px-5 pt-5">
        <div className="grid gap-0.5">
          <h2 id={id} className="text-base font-semibold">
            {title}
          </h2>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        {aside}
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

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function PlatformKpis({ overview }: { overview: PlatformOverview }) {
  const { totals } = overview;
  const periodWords = PERIOD_LABELS[overview.period.preset].toLowerCase();
  const deposits = totals.depositsReceived;
  const onlyPeso =
    deposits.length === 0 || (deposits.length === 1 && deposits[0]?.currency === 'PHP');
  return (
    <section
      aria-label="Platform totals"
      className="grid grid-cols-[repeat(auto-fit,minmax(230px,1fr))] gap-4"
    >
      <Kpi
        icon={Building2}
        label="Businesses"
        value={String(totals.businesses)}
        context={`${totals.newBusinesses} new in the ${periodWords} · ${plural(totals.members, 'member', 'members')}`}
        testId="platform-kpi-businesses"
      />
      <Kpi
        icon={CalendarDays}
        label="Bookings made"
        value={String(totals.bookingsMade)}
        context={`${totals.bookingsOnline} online · ${totals.bookingsByStaff} by staff, ${periodWords}`}
        testId="platform-kpi-bookings"
      />
      <Kpi
        icon={Users}
        label="Guests booked"
        value={String(totals.guestsBooked)}
        context="In those bookings, cancellations left out"
        testId="platform-kpi-guests"
      />
      <Kpi
        icon={onlyPeso ? PhilippinePeso : Wallet}
        label="Deposits received"
        value={
          deposits.length === 0
            ? formatMoney(0, 'PHP')
            : deposits.map((d) => formatMoney(d.amount, d.currency)).join(' · ')
        }
        context="Into businesses' own PayMongo accounts, less refunds"
        testId="platform-kpi-deposits"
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

export function SetupBreakdown({ overview }: { overview: PlatformOverview }) {
  const { totals, businesses } = overview;
  const count = (test: (b: (typeof businesses)[number]) => boolean) =>
    businesses.filter(test).length;
  const rows = [
    ...SETUP_STEPS.map((step) => ({ label: step.label, n: count((b) => b.setup[step.key]) })),
    { label: PLAN_LABELS.WEBSITE, n: totals.byPlan.WEBSITE },
    { label: PLAN_LABELS.BOOKING_PAGE, n: totals.byPlan.BOOKING_PAGE },
    { label: 'PayMongo live', n: count((b) => b.gateway === 'LIVE') },
    { label: 'PayMongo in test mode', n: count((b) => b.gateway === 'TEST') },
    { label: 'Website published', n: count((b) => b.websitePublished) },
  ];
  return (
    <Panel
      id="platform-setup"
      title="How businesses are set up"
      description="All businesses, as they stand now."
      className="flex-[1_1_320px]"
    >
      {totals.businesses === 0 ? (
        <p className="text-sm text-muted-foreground">No businesses yet.</p>
      ) : (
        <ul className="grid gap-3">
          {rows.map((row) => (
            <li
              key={row.label}
              className="grid grid-cols-[11rem_minmax(0,1fr)_2rem] items-center gap-2.5 text-sm"
            >
              <span>{row.label}</span>
              <Bar percent={(row.n / totals.businesses) * 100} />
              <span className="text-right font-semibold tabular-nums">{row.n}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const ATTENTION_BADGE: Record<Attention['tag'], 'info' | 'secondary' | 'warning'> = {
  Setup: 'info',
  Quiet: 'secondary',
  'Test mode': 'warning',
  'At limit': 'warning',
};

export function WorthALook({ overview, now }: { overview: PlatformOverview; now?: Date }) {
  const items = attentionList(overview.businesses, now);
  return (
    <Panel
      id="platform-attention"
      title="Worth a look"
      description="Businesses that may need a message from you."
      className="flex-[1_1_320px]"
    >
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing to look at right now.</p>
      ) : (
        <ul className="grid divide-y">
          {items.map((item) => (
            <li
              key={`${item.business.id}-${item.tag}`}
              className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
            >
              <span className="grid min-w-0">
                <span className="truncate text-sm font-medium">{item.business.name}</span>
                <span className="text-xs text-muted-foreground">{item.reason}</span>
              </span>
              <Badge variant={ATTENTION_BADGE[item.tag]}>{item.tag}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const GATEWAY_BADGE: Record<PlatformGatewayState, 'success' | 'warning' | 'secondary'> = {
  LIVE: 'success',
  TEST: 'warning',
  NONE: 'secondary',
};

function SetupCell({ setup }: { setup: PlatformSetup }) {
  const { steps, next } = setupProgress(setup);
  return (
    <span className="grid">
      <span className="font-medium tabular-nums">{steps}</span>
      <span className="text-xs text-muted-foreground">{next}</span>
    </span>
  );
}

export function BusinessesTable({ overview, now }: { overview: PlatformOverview; now?: Date }) {
  const { businesses } = overview;
  const periodWords = PERIOD_LABELS[overview.period.preset].toLowerCase();
  return (
    <Panel
      id="platform-businesses"
      title="Businesses"
      aside={
        <span className="text-xs text-muted-foreground">
          {plural(businesses.length, 'business', 'businesses')}
        </span>
      }
      bodyClassName="px-0 pb-0"
    >
      {businesses.length === 0 ? (
        <div className="px-5 pb-8 text-center text-sm text-muted-foreground">
          <b className="block font-semibold text-foreground">No businesses yet</b>
          Businesses show here once you create one on the server with org:create.
        </div>
      ) : (
        <>
          <Table className="min-w-[1240px]" data-testid="platform-businesses">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Business</TableHead>
                <TableHead>Setup</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead className="text-right">Members</TableHead>
                <TableHead className="text-right">Services</TableHead>
                <TableHead className="text-right">Bookings</TableHead>
                <TableHead>Last booking</TableHead>
                <TableHead>PayMongo</TableHead>
                <TableHead>Website</TableHead>
                <TableHead className="pr-5">Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {businesses.map((b) => (
                <TableRow key={b.id}>
                  <TableCell className="pl-5">
                    <span className="grid">
                      <span className="font-medium">{b.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {b.slug ? `/b/${b.slug}` : 'No public page'}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <SetupCell setup={b.setup} />
                  </TableCell>
                  <TableCell>
                    <Badge variant={b.plan === 'WEBSITE' ? 'info' : 'outline'}>
                      {PLAN_LABELS[b.plan]}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{b.ownerEmail}</TableCell>
                  <TableCell className="text-right tabular-nums">{b.members}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {b.services} of {b.serviceLimit}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    {b.bookingsMade}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {lastBookingLabel(b.lastBookingAt, now)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={GATEWAY_BADGE[b.gateway]}>{GATEWAY_LABELS[b.gateway]}</Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {b.websitePublished ? 'Published' : '—'}
                  </TableCell>
                  <TableCell className="pr-5 whitespace-nowrap text-muted-foreground">
                    {shortDate(b.createdAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="border-t px-5 py-3 text-xs text-muted-foreground">
            Setup: owner joined, tour published, first online booking. Bookings: made in the{' '}
            {periodWords}, staff and online. Services: drafts and published, of the business&apos;s
            limit. Plans and limits are changed on the server. Dates in Asia/Manila.
          </p>
        </>
      )}
    </Panel>
  );
}
