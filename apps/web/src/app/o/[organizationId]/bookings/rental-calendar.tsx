'use client';

import type { RentalDays, RentalOutage } from '@agova/validation';
import { Wrench } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ServiceTypeIcon } from '@/components/service-type-badge';
import { TextLink } from '@/components/text-link';
import { bookingStatusLabel } from '@/lib/bookings';
import {
  dayRole,
  firstName,
  freeLabel,
  outageBar,
  outageOn,
  outageSpan,
  outageUntil,
  outOfUseLabel,
  outOn,
  rentalBar,
  rentalDay,
  rentalRowLine,
  type RentalBooking,
  type WeekBar,
} from '@/lib/rental-calendar';
import { rentalSpan } from '@/lib/rental-booking';
import { cn } from '@/lib/utils';

// Rentals in Bookings Week, Month and the day sheet (ADR-0021 task 8). On the Rentals tab each
// item shows the fewest free each day and each booking from pick-up to return
// (RentalBookingsWeek); on All, the fewest free only, with names in the day sheet
// (TypeBookingsWeek). Items out of use are counted beside what is free, with their own grey bars
// and rows (ADR-0021 decision 19; boards OutOfUseWeek and OutOfUseMonth).

const FREE_TONE = {
  all: 'text-muted-foreground',
  some: 'text-foreground',
  none: 'text-destructive',
} as const;

const WEEKDAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' });
const weekday = (date: string) => WEEKDAY.format(new Date(`${date}T00:00:00Z`));

/** "Ana × 1 · Sun 08:00 → Tue 08:00", or "Paolo × 2 · 09:00 – 13:00" within a day. */
function barText(b: RentalBooking): string {
  const r = b.rental;
  const when =
    r.localDate === r.returnDate
      ? `${r.localTime} – ${r.returnTime}`
      : `${weekday(r.localDate)} ${r.localTime} → ${weekday(r.returnDate)} ${r.returnTime}`;
  return `${firstName(b.guest.name)} × ${r.count} · ${when}`;
}

function barTone(b: RentalBooking): string {
  return b.status === 'PENDING'
    ? 'border-dashed border-rental-text/60 bg-background text-rental-text'
    : 'border-rental-border bg-rental-subtle text-rental-text';
}

/** The spanner and how many are out of use, where there is no room for words. */
export function OutOfUseMark({ count }: { count: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center gap-0.5 text-muted-foreground tabular-nums"
      title={`${count} out of use`}
      data-testid="out-of-use-mark"
    >
      <Wrench className="size-3" aria-hidden="true" />
      {count}
    </span>
  );
}

const OUTAGE_TONE = 'border-border bg-muted text-muted-foreground';

function OutageText({ outage, days }: { outage: RentalOutage; days: readonly string[] }) {
  return (
    <>
      <Wrench className="mr-1 inline size-3 align-[-1px]" aria-hidden="true" />
      <b className="font-semibold">Out of use × {outage.count}</b>
      {` · ${outageSpan(outage, days)}`}
      {outage.note && ` · ${outage.note}`}
    </>
  );
}

/** A row under an item with one bar: a booking, or items out of use. It opens its page. */
function BarRow({
  name,
  bar,
  days,
  href,
  title,
  tone,
  testId,
  children,
}: {
  name: string;
  bar: WeekBar;
  days: readonly string[];
  href: string;
  title: string;
  tone: string;
  testId: string;
  children: ReactNode;
}) {
  return (
    <tr className="border-b last:border-b-0">
      <th scope="row" className="px-3 py-1 font-normal">
        <span className="sr-only">{name}</span>
      </th>
      <td colSpan={days.length} className="p-0">
        <div
          className="grid py-1"
          style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
        >
          <div
            className={cn(
              'min-w-0',
              bar.fromBefore ? 'pl-0' : 'pl-1',
              bar.goesOn ? 'pr-0' : 'pr-1',
            )}
            style={{ gridColumn: `${bar.start + 1} / span ${bar.span}` }}
          >
            <Link
              href={href}
              title={title}
              className={cn(
                'block truncate border px-1.5 py-1 text-xs leading-4 hover:brightness-95 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                tone,
                bar.fromBefore ? 'rounded-l-none border-l-0' : 'rounded-l-lg',
                bar.goesOn ? 'rounded-r-none border-r-0' : 'rounded-r-lg',
              )}
              data-testid={testId}
            >
              {children}
            </Link>
          </div>
        </div>
      </td>
    </tr>
  );
}

/**
 * The rentals' rows in the week table: a group heading, then each item with the fewest free each
 * day and, on the Rentals tab, a row per booking.
 */
export function RentalWeekRows({
  organizationId,
  rentals,
  bookings,
  days,
  today,
  detailed,
  onOpen,
}: {
  organizationId: string;
  rentals: readonly RentalDays[];
  bookings: readonly RentalBooking[];
  days: string[];
  today: string;
  /** The Rentals tab: each booking under its item. */
  detailed: boolean;
  onOpen: (day: string) => void;
}) {
  return (
    <tbody data-testid="week-rentals">
      <tr className="border-b bg-muted/40">
        <th scope="colgroup" colSpan={days.length + 1} className="px-3 py-2 text-left">
          <span className="flex items-center gap-2">
            <ServiceTypeIcon kind="RENTAL" className="text-muted-foreground" />
            <span className="font-semibold">Rentals</span>
            <span className="text-xs font-normal text-muted-foreground">
              {detailed
                ? 'The fewest free at any moment each day, without those out of use, and each booking from pick-up to return'
                : 'The fewest of each item free at any moment that day, without those out of use'}
            </span>
          </span>
        </th>
      </tr>
      {rentals.map((r) => {
        const own = bookings.filter(
          (b) => b.rental.serviceId === r.serviceId && rentalBar(b.rental, days),
        );
        return [
          <tr key={r.serviceId} className={cn('border-b', detailed && 'bg-rental-subtle/40')}>
            <th scope="row" title={r.name} className="px-3 py-2 text-left align-top font-normal">
              <span className="line-clamp-2 font-medium break-words">{r.name}</span>
              <span className="line-clamp-2 text-xs break-words text-muted-foreground">
                {rentalRowLine(r)}
              </span>
            </th>
            {days.map((day) => {
              const d = rentalDay(r, day);
              const label = d ? freeLabel(d, r.itemCount) : null;
              const outOfUse = outOfUseLabel(d);
              return (
                <td
                  key={day}
                  className={cn('p-0 text-center align-middle', day === today && 'bg-primary/5')}
                >
                  <button
                    type="button"
                    onClick={() => onOpen(day)}
                    className="w-full rounded-md px-1 py-2 text-xs font-semibold tabular-nums hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                    aria-label={`${r.name}, ${day}: ${label?.text ?? ''}${outOfUse ? `, ${outOfUse}` : ''}${d?.closed ? ', closed for pick-ups' : ''}. Open the day`}
                    data-testid="rental-free-cell"
                  >
                    <span className={cn(label && FREE_TONE[label.tone])}>{label?.text}</span>
                    {outOfUse && (
                      <span className="block text-[11px] font-normal text-muted-foreground">
                        {outOfUse}
                      </span>
                    )}
                    {d?.closed && (
                      <span className="block text-[11px] font-normal text-muted-foreground">
                        Closed
                      </span>
                    )}
                  </button>
                </td>
              );
            })}
          </tr>,
          ...(detailed
            ? [
                ...r.outages.map((o) => {
                  const bar = outageBar(o, days);
                  return (
                    bar && (
                      <BarRow
                        key={o.id}
                        name={r.name}
                        bar={bar}
                        days={days}
                        href={`/o/${organizationId}/services/${r.serviceId}`}
                        title={`${r.name}, ${o.count} out of use, ${outageUntil(o)}${o.note ? `: ${o.note}` : ''}`}
                        tone={OUTAGE_TONE}
                        testId="outage-bar"
                      >
                        <OutageText outage={o} days={days} />
                      </BarRow>
                    )
                  );
                }),
                ...own.map((b) => (
                  <BarRow
                    key={b.id}
                    name={r.name}
                    bar={rentalBar(b.rental, days)!}
                    days={days}
                    href={`/o/${organizationId}/bookings/${b.id}`}
                    title={`${b.guest.name}, ${b.rental.serviceName} × ${b.rental.count}, ${rentalSpan(b.rental)}, ${bookingStatusLabel(b.status)}`}
                    tone={barTone(b)}
                    testId="rental-bar"
                  >
                    <b className="font-semibold">{barText(b).split(' · ')[0]}</b>
                    {' · '}
                    {barText(b).split(' · ').slice(1).join(' · ')}
                  </BarRow>
                )),
              ]
            : []),
        ];
      })}
    </tbody>
  );
}

/** The rentals in the week on a phone: each item's days, then its bookings. */
export function RentalWeekPhone({
  organizationId,
  rentals,
  bookings,
  days,
  today,
  onOpen,
}: {
  organizationId: string;
  rentals: readonly RentalDays[];
  bookings: readonly RentalBooking[];
  days: string[];
  today: string;
  onOpen: (day: string) => void;
}) {
  return (
    <section aria-label="Rentals" className="grid gap-3 sm:hidden" data-testid="week-rentals-phone">
      <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-rental-text uppercase">
        <ServiceTypeIcon kind="RENTAL" /> Rentals
      </h3>
      {rentals.map((r) => {
        const own = bookings.filter(
          (b) => b.rental.serviceId === r.serviceId && rentalBar(b.rental, days),
        );
        const outages = r.outages.filter((o) => outageBar(o, days));
        return (
          <div key={r.serviceId} className="grid gap-2 rounded-xl border bg-card p-3">
            <div>
              <p className="font-medium">{r.name}</p>
              <p className="text-xs text-muted-foreground">{rentalRowLine(r)}</p>
            </div>
            <div className="grid grid-cols-7 gap-1">
              {days.map((day) => {
                const d = rentalDay(r, day);
                const label = d ? freeLabel(d, r.itemCount) : null;
                const outOfUse = outOfUseLabel(d);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => onOpen(day)}
                    className={cn(
                      'grid min-h-11 place-items-center rounded-md border px-0.5 py-1 text-center',
                      day === today && 'border-primary',
                    )}
                    aria-label={`${r.name}, ${day}: ${label?.text ?? ''}${outOfUse ? `, ${outOfUse}` : ''}. Open the day`}
                  >
                    <span className="text-[11px] text-muted-foreground">
                      {weekday(day)} {Number(day.slice(8, 10))}
                    </span>
                    <span
                      className={cn(
                        'text-xs font-semibold tabular-nums',
                        label && FREE_TONE[label.tone],
                      )}
                    >
                      {d?.closed ? 'Closed' : label?.tone === 'all' ? 'All' : (d?.free ?? '')}
                    </span>
                    {d && outOfUse && (
                      <span className="text-[11px]">
                        <OutOfUseMark count={d.outOfUse} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {own.length + outages.length > 0 && (
              <ul className="grid gap-1">
                {outages.map((o) => (
                  <li key={o.id}>
                    <Link
                      href={`/o/${organizationId}/services/${r.serviceId}`}
                      className={cn(
                        'block truncate rounded-lg border px-2 py-1.5 text-xs',
                        OUTAGE_TONE,
                      )}
                    >
                      <OutageText outage={o} days={days} />
                    </Link>
                  </li>
                ))}
                {own.map((b) => (
                  <li key={b.id}>
                    <Link
                      href={`/o/${organizationId}/bookings/${b.id}`}
                      className={cn(
                        'block truncate rounded-lg border px-2 py-1.5 text-xs',
                        barTone(b),
                      )}
                    >
                      {barText(b)}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** Each item's fewest free in a month day's cell (RentalBookingsMonth). */
export function RentalMonthLines({
  rentals,
  date,
}: {
  rentals: readonly RentalDays[];
  date: string;
}) {
  const ofDay = rentals.map((r) => ({ r, d: rentalDay(r, date) }));
  if (ofDay.length > 0 && ofDay.every(({ d }) => d?.closed)) {
    return <span className="text-xs text-muted-foreground">Closed</span>;
  }
  return (
    <>
      {ofDay.map(({ r, d }) => {
        if (!d) return null;
        const label = freeLabel(d, r.itemCount);
        return (
          <span
            key={r.serviceId}
            className="flex justify-between gap-1 text-xs leading-4 whitespace-nowrap"
          >
            <span className="truncate text-muted-foreground">{r.name}</span>
            <span className="flex gap-1.5">
              {d.outOfUse > 0 && <OutOfUseMark count={d.outOfUse} />}
              <span className={cn('font-semibold tabular-nums', FREE_TONE[label.tone])}>
                {d.closed ? 'closed' : label.text.replace('All free', 'all free')}
              </span>
            </span>
          </span>
        );
      })}
    </>
  );
}

/** The rentals in the day sheet: each item's fewest free, and its bookings that day. */
export function RentalDaySection({
  organizationId,
  rentals,
  bookings,
  date,
  showType,
}: {
  organizationId: string;
  rentals: readonly RentalDays[];
  bookings: readonly RentalBooking[];
  date: string;
  showType: boolean;
}) {
  if (rentals.length === 0) return null;
  return (
    <section aria-label="Rentals" className="grid gap-3" data-testid="day-rentals">
      {showType && (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-rental-text uppercase">
          <ServiceTypeIcon kind="RENTAL" /> Rentals
        </span>
      )}
      {rentals.map((r) => {
        const d = rentalDay(r, date);
        const own = bookings.filter(
          (b) => b.rental.serviceId === r.serviceId && outOn(b.rental, date),
        );
        const outages = r.outages.filter((o) => outageOn(o, date));
        const free = d
          ? d.free >= r.itemCount
            ? `All ${r.itemCount} free`
            : `${d.free} of ${r.itemCount} free`
          : '';
        return (
          <div key={r.serviceId} className="grid gap-1">
            <h4 className="flex justify-between gap-2 text-sm font-semibold">
              <span className="min-w-0 truncate">{r.name}</span>
              <span className="flex-none font-medium text-muted-foreground">
                {[d?.closed ? 'Closed for pick-ups' : null, free, outOfUseLabel(d)]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </h4>
            {own.length + outages.length > 0 && (
              <ul className="grid">
                {own.map((b) => (
                  <li key={b.id} className="border-t first:border-t-0">
                    <Link
                      href={`/o/${organizationId}/bookings/${b.id}`}
                      className="flex justify-between gap-3 rounded-md py-2 hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                    >
                      <span className="min-w-0">
                        <span className="block font-medium">
                          {b.rental.serviceName} × {b.rental.count}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {b.guest.name}
                          {b.status === 'PENDING' ? ' · Pending' : ''} · {rentalSpan(b.rental)}
                        </span>
                      </span>
                      <span className="flex-none text-xs font-medium">
                        {dayRole(b.rental, date)}
                      </span>
                    </Link>
                  </li>
                ))}
                {outages.map((o) => (
                  <li
                    key={o.id}
                    className="flex justify-between gap-3 border-t py-2 first:border-t-0"
                    data-testid="day-outage"
                  >
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 font-medium">
                        <Wrench
                          className="size-3.5 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        Out of use × {o.count}
                      </span>
                      <span className="block text-xs break-words text-muted-foreground">
                        {o.note ? `${o.note} · ${outageUntil(o)}` : outageUntil(o)}
                      </span>
                    </span>
                    <TextLink
                      href={`/o/${organizationId}/services/${r.serviceId}`}
                      className="flex-none text-xs max-sm:py-2.5"
                      aria-label={`Open rental ${r.name}`}
                    >
                      Open rental
                    </TextLink>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}
