'use client';

import type { RentalOutage, StayNight, StayNights } from '@agova/validation';
import { Wrench } from 'lucide-react';
import Link from 'next/link';
import { ServiceTypeIcon } from '@/components/service-type-badge';
import { TextLink } from '@/components/text-link';
import { bookingStatusLabel } from '@/lib/bookings';
import { formatLocalDate } from '@/lib/departures';
import {
  barDetail,
  monthNightLabel,
  packBars,
  pendingWord,
  roomRowLine,
  roomsOutBar,
  roomsOutOn,
  stayBar,
  stayDayRole,
  stayNight,
  stayOn,
  takesRoomsOf,
  type HalfDayBar,
  type StayBooking,
} from '@/lib/stay-calendar';
import { roomsOutLabel, stayName, staySpan } from '@/lib/stay-booking';
import { cn } from '@/lib/utils';
import { OutOfUseMark } from './rental-calendar';

// Accommodation in Bookings Week, Month and the day sheet (ADR-0022). On its own tab each listing
// shows the rooms free each night (StayBookingsWeek, StayBookingsMonth); on All the week keeps the
// bars and the month counts the rooms taken (TypeBookingsWeek, TypeBookingsMonth).

const WEEKDAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' });
const weekday = (date: string) => WEEKDAY.format(new Date(`${date}T00:00:00Z`));

type Bar = { bar: HalfDayBar } & ({ booking: StayBooking } | { outage: RentalOutage });

/** The listing's stays and rooms out of use in the week, in the rows they fit. */
function barRows(r: StayNights, bookings: readonly StayBooking[], days: readonly string[]) {
  const stays = bookings
    .filter((b) => takesRoomsOf(b, r))
    .flatMap((booking): Bar[] => {
      const bar = stayBar(booking.stay.checkIn, booking.stay.checkOut, days);
      return bar ? [{ bar, booking }] : [];
    });
  const out = r.outages.flatMap((outage): Bar[] => {
    const bar = roomsOutBar(outage, days);
    return bar ? [{ bar, outage }] : [];
  });
  return packBars([...stays, ...out]);
}

function stayTone(b: StayBooking): string {
  return b.status === 'PENDING'
    ? 'border-dashed border-stay-text/60 bg-background text-stay-text'
    : 'border-stay-border bg-stay-subtle text-stay-text';
}
const OUTAGE_TONE = 'border-border bg-muted text-muted-foreground';

function StayText({
  booking: b,
  bar,
  listingId,
}: {
  booking: StayBooking;
  bar: HalfDayBar;
  listingId: string;
}) {
  const pending = pendingWord(b);
  return (
    <>
      <b className="font-semibold">
        {b.guest.name}
        {pending && ` · ${pending}`}
      </b>
      {` · ${barDetail(b, bar, listingId)}`}
    </>
  );
}

function OutageText({ outage: o }: { outage: RentalOutage }) {
  return (
    <>
      <Wrench className="mr-1 inline size-3 align-[-1px]" aria-hidden="true" />
      <b className="font-semibold">Out of use{o.count > 1 && ` × ${o.count}`}</b>
      {o.note && ` · ${o.note}`}
    </>
  );
}

/** One stay's or outage's link, with its words, colours and title. */
function barLink(organizationId: string, r: StayNights, item: Bar) {
  return 'booking' in item
    ? {
        key: item.booking.id,
        href: `/o/${organizationId}/bookings/${item.booking.id}`,
        title: `${item.booking.guest.name}, ${stayName(item.booking.stay)}, ${staySpan(item.booking.stay)}, ${bookingStatusLabel(item.booking.status)}`,
        tone: stayTone(item.booking),
        testId: 'stay-bar',
        text: <StayText booking={item.booking} bar={item.bar} listingId={r.serviceId} />,
      }
    : {
        key: item.outage.id,
        href: `/o/${organizationId}/services/${r.serviceId}`,
        title: `${r.name}, out of use: ${roomsOutLabel(item.outage)}${item.outage.note ? `, ${item.outage.note}` : ''}`,
        tone: OUTAGE_TONE,
        testId: 'room-outage-bar',
        text: <OutageText outage={item.outage} />,
      };
}

/** Bars side by side over the week's days, each from midday to midday. */
function BarLane({
  organizationId,
  listing,
  items,
  days,
}: {
  organizationId: string;
  listing: StayNights;
  items: readonly Bar[];
  days: readonly string[];
}) {
  return (
    <div className="relative">
      <div
        aria-hidden="true"
        className="absolute inset-0 grid"
        style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
      >
        {days.map((day) => (
          <span key={day} className="border-l border-border/60" />
        ))}
      </div>
      <div
        className="relative grid min-h-9 items-center py-1"
        style={{ gridTemplateColumns: `repeat(${days.length * 2}, minmax(0, 1fr))` }}
      >
        {items.map((item) => {
          const { bar } = item;
          const link = barLink(organizationId, listing, item);
          return (
            <Link
              key={link.key}
              href={link.href}
              title={link.title}
              data-testid={link.testId}
              style={{ gridRow: 1, gridColumn: `${bar.start + 1} / ${bar.end + 1}` }}
              className={cn(
                'mx-0.5 block min-w-0 truncate border px-1.5 py-1 text-xs leading-4 hover:brightness-95 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                link.tone,
                bar.fromBefore ? 'ml-0 rounded-l-none border-l-0' : 'rounded-l-lg',
                bar.goesOn ? 'mr-0 rounded-r-none border-r-0' : 'rounded-r-lg',
              )}
            >
              {link.text}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

const nightExtras = (r: StayNights, n: StayNight) =>
  [
    n.outOfUse > 0 ? `${n.outOfUse} out of use` : null,
    // The house is not booked itself: one of its rooms is booked or out of use.
    r.isHouse && n.free === 0 && n.booked === 0 ? 'A room is taken' : null,
    n.closed ? 'Closed' : null,
  ].filter((t) => t !== null);

const freeTone = (n: StayNight, roomCount: number) =>
  n.free === 0
    ? 'text-destructive'
    : n.free >= roomCount
      ? 'text-muted-foreground'
      : 'text-foreground';

/** The accommodation's rows in the week table. */
export function StayWeekRows({
  organizationId,
  rooms,
  bookings,
  days,
  today,
  detailed,
  onOpen,
}: {
  organizationId: string;
  rooms: readonly StayNights[];
  bookings: readonly StayBooking[];
  days: string[];
  today: string;
  /** The Accommodation tab: the rooms free each night too. */
  detailed: boolean;
  onOpen: (day: string) => void;
}) {
  return (
    <tbody data-testid="week-accommodation">
      <tr className="border-b bg-muted/40">
        <th scope="colgroup" colSpan={days.length + 1} className="px-3 py-2 text-left">
          <span className="flex items-center gap-2">
            <ServiceTypeIcon kind="ACCOMMODATION" className="text-muted-foreground" />
            <span className="font-semibold">Accommodation</span>
            <span className="text-xs font-normal text-muted-foreground">
              {detailed
                ? 'Rooms free each night, and each stay from check-in to check-out'
                : 'Rooms are counted, not named; a bar covers the nights booked'}
            </span>
          </span>
        </th>
      </tr>
      {rooms.map((r) => {
        const lanes = barRows(r, bookings, days);
        const name = (
          <>
            <span className="line-clamp-2 font-medium break-words">{r.name}</span>
            <span className="line-clamp-2 text-xs break-words text-muted-foreground">
              {roomRowLine(r)}
            </span>
          </>
        );
        const bars = lanes.map((items, i) => (
          <BarLane key={i} organizationId={organizationId} listing={r} items={items} days={days} />
        ));
        if (!detailed) {
          return (
            <tr key={r.serviceId} className="border-b last:border-b-0">
              <th scope="row" title={r.name} className="px-3 py-2 text-left font-normal">
                {name}
              </th>
              <td colSpan={days.length} className="p-0">
                {bars.length > 0 ? (
                  bars
                ) : (
                  <span className="px-3 text-xs text-muted-foreground">No stays this week.</span>
                )}
              </td>
            </tr>
          );
        }
        return [
          <tr key={r.serviceId} className="border-b bg-stay-subtle/40">
            <th scope="row" title={r.name} className="px-3 py-2 text-left align-top font-normal">
              {name}
            </th>
            {days.map((day) => {
              const n = stayNight(r, day);
              if (!n) return <td key={day} />;
              const extras = nightExtras(r, n);
              return (
                <td
                  key={day}
                  className={cn('p-0 text-center align-middle', day === today && 'bg-primary/5')}
                >
                  <button
                    type="button"
                    onClick={() => onOpen(day)}
                    className="w-full rounded-md px-1 py-2 text-xs font-semibold tabular-nums hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                    aria-label={`${r.name}, night of ${formatLocalDate(day)}: ${[`${n.free} free`, ...extras].join(', ')}. Open the day`}
                    data-testid="stay-free-cell"
                  >
                    <span className={freeTone(n, r.roomCount)}>{n.free} free</span>
                    {extras.map((text) => (
                      <span
                        key={text}
                        className="block text-[11px] font-normal text-muted-foreground"
                      >
                        {text}
                      </span>
                    ))}
                  </button>
                </td>
              );
            })}
          </tr>,
          ...(bars.length > 0
            ? [
                <tr key={`${r.serviceId}-stays`} className="border-b last:border-b-0">
                  <th scope="row" className="px-3 py-1 font-normal">
                    <span className="sr-only">{r.name}: stays</span>
                  </th>
                  <td colSpan={days.length} className="p-0">
                    {bars}
                  </td>
                </tr>,
              ]
            : []),
        ];
      })}
    </tbody>
  );
}

/** The accommodation in the week on a phone: each listing's nights, then its stays. */
export function StayWeekPhone({
  organizationId,
  rooms,
  bookings,
  days,
  today,
  onOpen,
}: {
  organizationId: string;
  rooms: readonly StayNights[];
  bookings: readonly StayBooking[];
  days: string[];
  today: string;
  onOpen: (day: string) => void;
}) {
  return (
    <section
      aria-label="Accommodation"
      className="grid gap-3 sm:hidden"
      data-testid="week-accommodation-phone"
    >
      <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-stay-text uppercase">
        <ServiceTypeIcon kind="ACCOMMODATION" /> Accommodation
      </h3>
      {rooms.map((r) => {
        const items = barRows(r, bookings, days).flat();
        return (
          <div key={r.serviceId} className="grid gap-2 rounded-xl border bg-card p-3">
            <div>
              <p className="font-medium break-words">{r.name}</p>
              <p className="text-xs text-muted-foreground">{roomRowLine(r)}. Free each night:</p>
            </div>
            <div className="grid grid-cols-7 gap-1">
              {days.map((day) => {
                const n = stayNight(r, day);
                if (!n) return <span key={day} />;
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => onOpen(day)}
                    className={cn(
                      'grid min-h-11 place-items-center rounded-md border px-0.5 py-1 text-center',
                      day === today && 'border-primary',
                    )}
                    aria-label={`${r.name}, night of ${formatLocalDate(day)}: ${[`${n.free} free`, ...nightExtras(r, n)].join(', ')}. Open the day`}
                  >
                    <span className="text-[11px] text-muted-foreground">
                      {weekday(day)} {Number(day.slice(8, 10))}
                    </span>
                    <span
                      className={cn('text-xs font-semibold tabular-nums', freeTone(n, r.roomCount))}
                    >
                      {n.closed ? 'Closed' : n.free}
                    </span>
                    {n.outOfUse > 0 && (
                      <span className="text-[11px]">
                        <OutOfUseMark count={n.outOfUse} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {items.length > 0 && (
              <ul className="grid gap-1">
                {items.map((item) => {
                  const link = barLink(organizationId, r, item);
                  return (
                    <li key={link.key}>
                      <Link
                        href={link.href}
                        className={cn(
                          'block truncate rounded-lg border px-2 py-1.5 text-xs',
                          link.tone,
                        )}
                      >
                        {link.text}
                        {'booking' in item && ` · ${staySpan(item.booking.stay)}`}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** Each listing's night in a month day's cell (StayBookingsMonth). */
export function StayMonthLines({ rooms, date }: { rooms: readonly StayNights[]; date: string }) {
  return (
    <>
      {rooms.map((r) => {
        const n = stayNight(r, date);
        if (!n) return null;
        return (
          <span
            key={r.serviceId}
            title={r.name}
            className={cn(
              'flex justify-between gap-1 rounded-md border px-1 py-0.5 text-[11px] leading-4',
              n.closed
                ? 'border-dashed border-border bg-muted text-muted-foreground'
                : n.free === 0
                  ? 'border-destructive/30 bg-destructive/5 text-destructive-text'
                  : 'border-stay-border bg-stay-subtle text-stay-text',
            )}
          >
            <span className="truncate">{r.name}</span>
            <span className="flex flex-none items-center gap-1 font-semibold whitespace-nowrap tabular-nums">
              {n.outOfUse > 0 && <OutOfUseMark count={n.outOfUse} />}
              {monthNightLabel(n)}
            </span>
          </span>
        );
      })}
    </>
  );
}

/** The accommodation in the day sheet: who arrives, stays and leaves, and what is free tonight. */
export function StayDaySection({
  organizationId,
  rooms,
  bookings,
  date,
  showType,
}: {
  organizationId: string;
  rooms: readonly StayNights[];
  bookings: readonly StayBooking[];
  date: string;
  showType: boolean;
}) {
  if (rooms.length === 0) return null;
  return (
    <section aria-label="Accommodation" className="grid gap-3" data-testid="day-accommodation">
      {showType && (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-stay-text uppercase">
          <ServiceTypeIcon kind="ACCOMMODATION" /> Accommodation
        </span>
      )}
      {rooms.map((r) => {
        const n = stayNight(r, date);
        const own = bookings.filter((b) => takesRoomsOf(b, r) && stayOn(b.stay, date));
        const outages = r.outages.filter((o) => roomsOutOn(o, date));
        return (
          <div key={r.serviceId} className="grid gap-1">
            <h4 className="flex justify-between gap-2 text-sm font-semibold">
              <span className="min-w-0 truncate">{r.name}</span>
              <span className="flex-none font-medium text-muted-foreground">
                {n &&
                  [`${n.free} of ${r.roomCount} free that night`, ...nightExtras(r, n)].join(' · ')}
              </span>
            </h4>
            {own.length + outages.length > 0 && (
              <ul className="grid">
                {own.map((b) => {
                  const { role, detail } = stayDayRole(b.stay, date);
                  const pending = pendingWord(b);
                  return (
                    <li key={b.id} className="border-t first:border-t-0">
                      <Link
                        href={`/o/${organizationId}/bookings/${b.id}`}
                        className="flex justify-between gap-3 rounded-md py-2 hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                      >
                        <span className="min-w-0">
                          <span className="block font-medium break-words">
                            {b.guest.name}
                            {b.stay.serviceId !== r.serviceId && ` · ${b.stay.serviceName}`}
                            {b.stay.rooms > 1 && ` · ${b.stay.rooms} rooms`}
                            {pending && ` · ${pending}`}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {detail} · {staySpan(b.stay)}
                          </span>
                        </span>
                        <span className="flex-none text-xs font-medium">{role}</span>
                      </Link>
                    </li>
                  );
                })}
                {outages.map((o) => (
                  <li
                    key={o.id}
                    className="flex justify-between gap-3 border-t py-2 first:border-t-0"
                    data-testid="day-room-outage"
                  >
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 font-medium">
                        <Wrench
                          className="size-3.5 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        Out of use
                      </span>
                      <span className="block text-xs break-words text-muted-foreground">
                        {o.note ? `${o.note} · ${roomsOutLabel(o)}` : roomsOutLabel(o)}
                      </span>
                    </span>
                    <TextLink
                      href={`/o/${organizationId}/services/${r.serviceId}`}
                      className="flex-none text-xs max-sm:py-2.5"
                      aria-label={`Open ${r.name}`}
                    >
                      Open room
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
