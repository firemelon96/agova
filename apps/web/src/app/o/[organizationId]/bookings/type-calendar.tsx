'use client';

import type { RentalDays, ServiceKind, StayNights } from '@agova/validation';
import {
  type DepartureBooking as Booking,
  type DepartureBookingDetail as BookingDetail,
} from '@/lib/bookings';
import { Lock, Wrench, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { ServiceTypeIcon } from '@/components/service-type-badge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import {
  dayCountText,
  dayPanel,
  daySummary,
  slotLabel,
  slotSeats,
  slotsByDay,
  tripDayText,
  summaryText,
  type DayTypeSummary,
  type Slot,
  type WeekGroup,
} from '@/lib/calendar-by-type';
import { formatLocalDate } from '@/lib/departures';
import { serviceTypeOf } from '@/lib/service-types';
import { cn } from '@/lib/utils';
import { BookingDialog } from './booking-dialogs';
import { NewRentalBookingDialog } from './new-rental-booking';
import { NewStayBookingDialog } from './new-stay-booking';
import {
  OutOfUseMark,
  RentalDaySection,
  RentalMonthLines,
  RentalWeekPhone,
  RentalWeekRows,
} from './rental-calendar';
import { StayDaySection, StayMonthLines, StayWeekPhone, StayWeekRows } from './stay-calendar';
import {
  outOfUseLabel,
  outOfUseTotal,
  outOn,
  rentalsOutLine,
  type RentalBooking,
} from '@/lib/rental-calendar';
import {
  inSeason,
  monthNightLabel,
  roomsTakenLine,
  stayNight,
  stayOn,
  type StayBooking,
} from '@/lib/stay-calendar';
import { NewBookingSteps } from './new-booking-steps';
import { NewBookingTrigger } from './new-booking-trigger';

// The type's colours (Services by type tokens): a tour's slots blue, a transfer's teal, a
// rental's amber, accommodation's violet.
const SLOT_TONE: Record<ServiceKind, string> = {
  TOUR: 'border-tour-border bg-tour-subtle text-tour-text',
  TRANSFER: 'border-transfer-border bg-transfer-subtle text-transfer-text',
  RENTAL: 'border-rental-border bg-rental-subtle text-rental-text',
  ACCOMMODATION: 'border-stay-border bg-stay-subtle text-stay-text',
};
const DOT_TONE: Record<ServiceKind, string> = {
  TOUR: 'bg-tour-text',
  TRANSFER: 'bg-transfer-text',
  RENTAL: 'bg-rental-text',
  ACCOMMODATION: 'bg-stay-text',
};
const CLOSED = 'border-dashed border-border bg-muted text-muted-foreground';

/** What each type's group says under its name in the week. */
const GROUP_HINT: Record<ServiceKind, string> = {
  TOUR: 'Departures: seats booked of seats',
  TRANSFER: 'Trips: seats booked of seats, or the whole vehicle',
  RENTAL: 'Items out of items you have',
  ACCOMMODATION: 'Rooms free each night',
};

const WEEKDAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' });
const weekday = (date: string) => WEEKDAY.format(new Date(`${date}T00:00:00Z`));
const dayNumber = (date: string) => String(Number(date.slice(8, 10)));

/**
 * Bookings Week and Month by type (owner decisions, 2026-12-22; boards TypeBookingsWeek,
 * TypeBookingsMonth and their phone boards). The week has a group per type and a row per service,
 * each tour departure and transfer trip a pill with its seats; the month sums up each type per
 * day. A pill or a day opens the day panel: its departures by type, with their bookings by guest
 * name, each opening the booking; the panel slides in as a sheet from the right (owner decision,
 * 2026-12-22). Phones get the week day by day, and the month with a dot per
 * type. Weeks start on Sunday (owner decision, 2026-12-12).
 */
export function TypeCalendar({
  organizationId,
  currency,
  view,
  days,
  month,
  today,
  latest,
  now,
  timezone,
  slots,
  groups,
  closedKinds,
  bookings,
  rentals,
  rentalBookings,
  rooms,
  stayBookings,
  seats,
  packageDays,
  kinds,
  kind,
  rangeLabel,
  filtered,
  clearHref,
  heading,
  tabs,
  navigation,
  filters,
  toolbar,
  children,
}: {
  organizationId: string;
  currency: string;
  view: 'month' | 'week';
  /** The week's 7 days, or the month's 42 (from the Sunday on or before the 1st). */
  days: string[];
  /** The month shown (`YYYY-MM`); null for the week. */
  month: string | null;
  today: string;
  /** The last date that can be booked. */
  latest: string;
  /** The organization's wall-clock time, `YYYY-MM-DDTHH:mm:ss`. */
  now: string;
  timezone: string;
  /** Every departure and open date in the range, of the tab's type and service. */
  slots: Slot[];
  /** The week's rows by type; empty for the month. */
  groups: WeekGroup[];
  /** The types with a service closed on each day (ADR-0015). */
  closedKinds: Record<string, ServiceKind[]>;
  /** Null when they could not be loaded. */
  bookings: Booking[] | null;
  /** Each rental's items day by day (ADR-0021 task 8); empty on Tours and Transfers. */
  rentals: readonly RentalDays[];
  /** The rental bookings out in the range. */
  rentalBookings: readonly RentalBooking[];
  /** Each accommodation's nights (ADR-0022); empty on the other tabs. */
  rooms: readonly StayNights[];
  /** The stays in the range. */
  stayBookings: readonly StayBooking[];
  /** Each departure's seats, by id, for the booking dialog. */
  seats: Record<string, { capacity: number; seatsTaken: number }>;
  /** Days of each package service, by id (ADR-0014). */
  packageDays: Record<string, number>;
  kinds: readonly ServiceKind[];
  kind: ServiceKind | null;
  /** "December 2026", or the week, for the messages. */
  rangeLabel: string;
  /** Whether a service is picked. */
  filtered: boolean;
  /** The same month or week without the service. */
  clearHref: string;
  heading: { title: string; description: string };
  tabs: ReactNode;
  navigation: ReactNode;
  filters: ReactNode;
  toolbar: ReactNode;
  children?: ReactNode;
}) {
  const router = useRouter();
  const byDay = useMemo(() => slotsByDay(slots), [slots]);
  const byId = useMemo(() => new Map((bookings ?? []).map((b) => [b.id, b])), [bookings]);
  const [selected, setSelected] = useState<{ day: string; first: string | null } | null>(null);
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [edited, setEdited] = useState<Booking | null>(null);
  const [newDate, setNewDate] = useState<string | null>(null);
  const [newKind, setNewKind] = useState<ServiceKind | null>(kind);
  const [rentalDate, setRentalDate] = useState<string | null>(null);
  const [stayDate, setStayDate] = useState<string | null>(null);
  const showType = kinds.length > 1 && kind === null;
  const booking =
    bookingId === null ? null : edited?.id === bookingId ? edited : (byId.get(bookingId) ?? null);

  function openNew(day: string, type: ServiceKind | null = kind) {
    const start = day < today ? today : day > latest ? latest : day;
    if (type === 'RENTAL') {
      setRentalDate(start);
      return;
    }
    if (type === 'ACCOMMODATION') {
      setStayDate(start);
      return;
    }
    setNewKind(type);
    setNewDate(start);
  }
  const open = (day: string, first: string | null = null) => setSelected({ day, first });
  // A business with one type has no tabs: it sees that type as on its tab, so one with only
  // rentals gets its bars in the week.
  const shownKind = kind ?? (kinds.length === 1 ? (kinds[0] ?? null) : null);
  const rentalsTab = shownKind === 'RENTAL';
  const staysTab = shownKind === 'ACCOMMODATION';
  const weekRows = [
    rentals.length > 0 && (
      <RentalWeekRows
        key="rentals"
        organizationId={organizationId}
        rentals={rentals}
        bookings={rentalBookings}
        days={days}
        today={today}
        detailed={rentalsTab}
        onOpen={(day) => open(day)}
      />
    ),
    rooms.length > 0 && (
      <StayWeekRows
        key="rooms"
        organizationId={organizationId}
        rooms={rooms}
        bookings={stayBookings}
        days={days}
        today={today}
        detailed={staysTab}
        onOpen={(day) => open(day)}
      />
    ),
  ].filter(Boolean);
  // What the month's days say of rentals and rooms, which have no departures.
  const monthExtras: MonthExtra[] = [
    ...(rentals.length > 0
      ? [
          {
            kind: 'RENTAL' as const,
            line: (day: string) => {
              if (rentalsTab) return <RentalMonthLines rentals={rentals} date={day} />;
              const line = rentalsOutLine(rentals, day);
              const out = outOfUseTotal(rentals, day);
              return (
                line && (
                  <span className="flex min-w-0 items-center gap-1 text-[11px] leading-4 text-rental-text">
                    <ServiceTypeIcon kind="RENTAL" className="size-3" />
                    <span className="truncate">{line}</span>
                    {out > 0 && <OutOfUseMark count={out} />}
                  </span>
                )
              );
            },
            text: (day: string) =>
              rentalsTab
                ? rentals
                    .map((r) => {
                      const d = r.days.find((x) => x.date === day);
                      return d
                        ? [`${r.name} ${d.free} of ${r.itemCount} free`, outOfUseLabel(d)]
                            .filter(Boolean)
                            .join(', ')
                        : '';
                    })
                    .filter(Boolean)
                    .join(', ')
                : [
                    `Rentals ${rentalsOutLine(rentals, day) ?? ''}`,
                    outOfUseLabel({ outOfUse: outOfUseTotal(rentals, day) }),
                  ]
                    .filter(Boolean)
                    .join(', '),
            on: (day: string) =>
              rentals.some((r) => (r.days.find((x) => x.date === day)?.out ?? 0) > 0),
          },
        ]
      : []),
    ...(rooms.length > 0
      ? [
          {
            kind: 'ACCOMMODATION' as const,
            line: (day: string) =>
              staysTab ? (
                <StayMonthLines rooms={rooms} date={day} />
              ) : (
                <span className="flex min-w-0 items-center gap-1 text-[11px] leading-4 text-stay-text">
                  <ServiceTypeIcon kind="ACCOMMODATION" className="size-3" />
                  <span className="truncate">{roomsTakenLine(rooms, day)}</span>
                </span>
              ),
            text: (day: string) =>
              staysTab
                ? rooms
                    .flatMap((r) => {
                      const n = stayNight(r, day);
                      return n
                        ? [
                            `${r.name} ${monthNightLabel(n)}${n.outOfUse > 0 ? `, ${n.outOfUse} out of use` : ''}`,
                          ]
                        : [];
                    })
                    .concat(inSeason(rooms, day) ? ['Season price'] : [])
                    .join(', ')
                : `Accommodation ${roomsTakenLine(rooms, day)} taken`,
            on: (day: string) => rooms.some((r) => (stayNight(r, day)?.booked ?? 0) > 0),
          },
        ]
      : []),
  ];
  const staysOnDay = selected ? stayBookings.filter((b) => stayOn(b.stay, selected.day)).length : 0;

  const panel = selected && (
    <DayPanel
      day={selected.day}
      first={selected.first}
      slots={byDay.get(selected.day) ?? []}
      today={today}
      bookable={selected.day >= today && selected.day <= latest}
      showType={showType}
      rentalCount={rentalBookings.filter((b) => outOnDay(b, selected.day)).length}
      stayCount={staysOnDay}
      outOfUse={
        outOfUseTotal(rentals, selected.day) > 0 ||
        rooms.some((r) => (stayNight(r, selected.day)?.outOfUse ?? 0) > 0)
      }
      extras={
        <>
          <RentalDaySection
            organizationId={organizationId}
            rentals={rentals}
            bookings={rentalBookings}
            date={selected.day}
            showType={showType}
          />
          <StayDaySection
            organizationId={organizationId}
            rooms={rooms}
            bookings={stayBookings}
            date={selected.day}
            showType={showType}
          />
        </>
      }
      kinds={kinds}
      kind={kind}
      onBooking={(id) => {
        setEdited(null);
        setBookingId(id);
      }}
      onNew={(type) => openNew(selected.day, type)}
      onClose={() => setSelected(null)}
    />
  );

  return (
    <>
      <PageHeader
        title={heading.title}
        description={heading.description}
        actionsClassName="w-full sm:w-auto"
        actions={
          <NewBookingTrigger
            kinds={kinds}
            kind={kind}
            className="h-11 w-full sm:h-10 sm:w-auto"
            onPick={(type) => openNew(today, type)}
          />
        }
      />
      {/* On a phone the view switch sits above the tabs (TypeBookingsWeekPhone, MonthPhone). */}
      <div className="sm:hidden">{toolbar}</div>
      {tabs}
      <div
        role="group"
        aria-label="Calendar controls"
        className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2.5 shadow-xs"
      >
        {navigation}
        <span className="hidden flex-1 lg:block" />
        {filters}
        <div className="hidden sm:contents">{toolbar}</div>
      </div>
      <Legend kinds={kinds} kind={shownKind} view={view} />
      {children}
      {bookings === null ? (
        <Notice tone="error">
          <span>
            We could not load the bookings for {rangeLabel}.{' '}
            <button
              type="button"
              onClick={() => router.refresh()}
              className="font-medium underline underline-offset-4"
            >
              Try again
            </button>
          </span>
        </Notice>
      ) : (
        slots.length === 0 &&
        rentals.length === 0 &&
        rooms.length === 0 &&
        filtered && (
          <Notice tone="info">
            <span data-testid="calendar-no-match">
              Nothing runs for this service in {rangeLabel}.{' '}
              <Link
                href={clearHref}
                scroll={false}
                className="font-medium underline underline-offset-4"
              >
                Show every service
              </Link>
            </span>
          </Notice>
        )
      )}
      <section
        aria-label={rangeLabel}
        className="min-w-0"
        data-testid="bookings-calendar"
        data-view={view}
      >
        {view === 'week' ? (
          <>
            <WeekGrid
              days={days}
              groups={groups}
              today={today}
              selected={selected}
              onOpen={open}
              extra={weekRows.length > 0 ? weekRows : null}
            />
            {!rentalsTab && !staysTab && (
              <WeekByDay days={days} byDay={byDay} groups={groups} today={today} onOpen={open} />
            )}
            {rentals.length > 0 && (
              <RentalWeekPhone
                organizationId={organizationId}
                rentals={rentals}
                bookings={rentalBookings}
                days={days}
                today={today}
                onOpen={(day) => open(day)}
              />
            )}
            {rooms.length > 0 && (
              <StayWeekPhone
                organizationId={organizationId}
                rooms={rooms}
                bookings={stayBookings}
                days={days}
                today={today}
                onOpen={(day) => open(day)}
              />
            )}
          </>
        ) : (
          <MonthGrid
            days={days}
            month={month ?? today.slice(0, 7)}
            byDay={byDay}
            closedKinds={closedKinds}
            today={today}
            selected={selected?.day ?? null}
            onOpen={open}
            extras={monthExtras}
            season={staysTab ? (day) => inSeason(rooms, day) : undefined}
          />
        )}
      </section>

      <Sheet
        open={selected !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setSelected(null);
        }}
      >
        <SheetContent
          side="right"
          showCloseButton={false}
          className="w-full gap-0 overflow-y-auto p-4 sm:max-w-md"
          data-testid="day-panel"
        >
          {panel}
        </SheetContent>
      </Sheet>

      <BookingDialog
        organizationId={organizationId}
        booking={booking}
        seats={booking ? seats[booking.departure.id] : undefined}
        tripDays={booking ? (packageDays[booking.departure.serviceId] ?? 1) : 1}
        timezone={timezone}
        now={now}
        onOpenChange={(isOpen) => {
          if (!isOpen) setBookingId(null);
        }}
        onSaved={(saved: BookingDetail) => {
          setEdited(saved);
          router.refresh();
        }}
      />
      <NewRentalBookingDialog
        organizationId={organizationId}
        currency={currency}
        today={today}
        latest={latest}
        date={rentalDate}
        onOpenChange={(isOpen) => {
          if (!isOpen) setRentalDate(null);
        }}
        onCreated={() => router.refresh()}
      />
      <NewStayBookingDialog
        organizationId={organizationId}
        currency={currency}
        today={today}
        latest={latest}
        date={stayDate}
        onOpenChange={(isOpen) => {
          if (!isOpen) setStayDate(null);
        }}
        onCreated={() => router.refresh()}
      />
      <NewBookingSteps
        organizationId={organizationId}
        currency={currency}
        today={today}
        latest={latest}
        date={newDate}
        kind={newKind}
        onOpenChange={(isOpen) => {
          if (!isOpen) setNewDate(null);
        }}
        onCreated={(created: BookingDetail) => {
          setEdited(created);
          router.refresh();
        }}
      />
    </>
  );
}

/** A departure or trip in the week: its time and seats, in its type's colour. */
function SlotPill({
  slot,
  pressed,
  onClick,
  fromBefore = false,
  goesOn = false,
}: {
  slot: Slot;
  pressed: boolean;
  onClick: () => void;
  /** A package that set off before the week: its left end is square. */
  fromBefore?: boolean;
  /** A package that runs on after the week: its right end is square. */
  goesOn?: boolean;
}) {
  const label = slotLabel(slot);
  const only = slot.bookings.length === 1 ? slot.bookings[0]?.guestName : undefined;
  const more = [slot.days > 1 ? `${slot.days} days` : null, only].filter(Boolean).join(' · ');
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      data-testid="calendar-slot"
      data-state={slot.state}
      className={cn(
        'flex w-full min-w-0 items-center gap-1 overflow-hidden rounded-md border px-2 py-1 text-left text-xs leading-4 whitespace-nowrap focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
        slot.state === 'closed' ? CLOSED : SLOT_TONE[slot.kind],
        fromBefore && 'rounded-l-none border-l-0',
        goesOn && 'rounded-r-none border-r-0',
        pressed && 'ring-2 ring-ring',
      )}
    >
      {slot.state === 'closed' && <Lock aria-hidden="true" className="size-3 shrink-0" />}
      <span className="min-w-0 truncate tabular-nums">
        <span className={cn((slot.state === 'full' || slot.state === 'whole') && 'font-semibold')}>
          {slotSeats(slot)}
        </span>
        {` · ${slot.localTime}`}
        {more ? ` · ${more}` : ''}
      </span>
    </button>
  );
}

/** A closed day of a tour with no departure that day (ADR-0015). */
function ClosedCell({ note }: { note: string }) {
  return (
    <span
      title={note ? `Closed: ${note}` : 'Closed: no new bookings'}
      data-testid="calendar-closed"
      className={cn(
        'flex w-full min-w-0 items-center gap-1 rounded-md border px-1.5 py-1 text-xs leading-4',
        CLOSED,
      )}
    >
      <Lock aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">Closed{note ? `: ${note}` : ''}</span>
    </span>
  );
}

/** The week from small screens up: a row per service, grouped by type (TypeBookingsWeek). */
function WeekGrid({
  days,
  groups,
  today,
  selected,
  onOpen,
  extra,
}: {
  days: string[];
  groups: WeekGroup[];
  today: string;
  selected: { day: string; first: string | null } | null;
  onOpen: (day: string, first?: string | null) => void;
  /** The rentals' and rooms' rows, after the tours and transfers. */
  extra: ReactNode;
}) {
  return (
    <div className="hidden overflow-x-auto rounded-xl border bg-card shadow-xs sm:block">
      <table className="w-full min-w-[760px] table-fixed border-collapse text-sm">
        <thead>
          <tr className="border-b">
            <th
              scope="col"
              className="w-44 px-3 py-2 text-left text-xs font-medium text-muted-foreground"
            >
              Service
            </th>
            {days.map((day) => (
              <th key={day} scope="col" className="px-1 py-1.5 font-normal">
                <button
                  type="button"
                  onClick={() => onOpen(day)}
                  aria-label={`${formatLocalDate(day)}${day === today ? ', today' : ''}: open the day`}
                  aria-current={day === today ? 'date' : undefined}
                  className="flex w-full flex-col items-center rounded-md py-1 hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <span className="text-xs text-muted-foreground">{weekday(day)}</span>
                  <span
                    className={cn(
                      'inline-grid h-6 min-w-6 place-items-center rounded-full px-1 text-xs font-medium tabular-nums',
                      day === today
                        ? 'bg-primary font-semibold text-primary-foreground'
                        : day < today
                          ? 'text-muted-foreground'
                          : 'text-foreground',
                    )}
                  >
                    {dayNumber(day)}
                  </span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        {groups.length === 0 && !extra ? (
          <tbody>
            <tr>
              <td colSpan={days.length + 1} className="px-3 py-8 text-center text-muted-foreground">
                No tours or transfers yet.
              </td>
            </tr>
          </tbody>
        ) : (
          groups.map(({ type, rows }) => (
            <tbody key={type.kind} data-testid={`week-${type.slug}`}>
              <tr className="border-b bg-muted/40">
                <th scope="colgroup" colSpan={days.length + 1} className="px-3 py-2 text-left">
                  <span className="flex items-center gap-2">
                    <ServiceTypeIcon kind={type.kind} className="text-muted-foreground" />
                    <span className="font-semibold">{type.plural}</span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {GROUP_HINT[type.kind]}
                    </span>
                  </span>
                </th>
              </tr>
              {rows.map((row) => (
                <tr key={row.serviceId} className="border-b last:border-b-0">
                  <th
                    scope="row"
                    title={row.name}
                    className="px-3 py-2 text-left align-top font-normal"
                  >
                    <span className="line-clamp-2 font-medium break-words">{row.name}</span>
                    <span className="line-clamp-2 text-xs break-words text-muted-foreground">
                      {row.line}
                    </span>
                  </th>
                  <td colSpan={days.length} className="relative p-0 align-top">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 grid"
                      style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
                    >
                      {days.map((day) => (
                        <span key={day} className={cn(day === today && 'bg-primary/5')} />
                      ))}
                    </div>
                    <div
                      className="relative grid grid-flow-row-dense gap-y-1 py-2"
                      style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
                    >
                      {row.bars.map(({ slot, start, span, fromBefore, goesOn }) => (
                        <div
                          key={slot.key}
                          className={cn(
                            'min-w-0',
                            fromBefore ? 'pl-0' : 'pl-1',
                            goesOn ? 'pr-0' : 'pr-1',
                          )}
                          style={{ gridColumn: `${start + 1} / span ${span}` }}
                        >
                          <SlotPill
                            slot={slot}
                            pressed={selected?.first === slot.key}
                            fromBefore={fromBefore}
                            goesOn={goesOn}
                            onClick={() => onOpen(slot.localDate, slot.key)}
                          />
                        </div>
                      ))}
                      {row.closed.map((note, i) =>
                        note !== null && row.days[i]?.length === 0 ? (
                          <div
                            key={`closed-${days[i]}`}
                            className="min-w-0 px-1"
                            style={{ gridColumn: `${i + 1} / span 1` }}
                          >
                            <ClosedCell note={note} />
                          </div>
                        ) : null,
                      )}
                      {row.bars.length === 0 && row.closed.every((n) => n === null) && (
                        <span className="col-span-full h-6" />
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          ))
        )}
        {extra}
      </table>
    </div>
  );
}

/** The week on a phone: a section per day, its departures by type (TypeBookingsWeekPhone). */
function WeekByDay({
  days,
  byDay,
  groups,
  today,
  onOpen,
}: {
  days: string[];
  byDay: Map<string, Slot[]>;
  groups: WeekGroup[];
  today: string;
  onOpen: (day: string, first?: string | null) => void;
}) {
  return (
    <div className="grid gap-4 sm:hidden" data-testid="week-by-day">
      {days.map((day, i) => {
        const daySlots = byDay.get(day) ?? [];
        const closed = groups.flatMap((g) =>
          g.rows.flatMap((row) => {
            const note = row.closed[i];
            return note !== null && note !== undefined && row.days[i]?.length === 0
              ? [{ kind: g.type.kind, name: row.name, note }]
              : [];
          }),
        );
        const panel = dayPanel(daySlots);
        return (
          <section
            key={day}
            aria-label={formatLocalDate(day)}
            className="grid gap-3 border-b pb-4 last:border-b-0"
          >
            <h3 className="flex items-center justify-between gap-2 text-base font-semibold">
              {formatLocalDate(day)}
              {day === today && (
                <span className="rounded-full bg-primary px-2 text-xs leading-[22px] font-semibold text-primary-foreground">
                  Today
                </span>
              )}
            </h3>
            {panel.length === 0 && closed.length === 0 && (
              <p className="text-xs text-muted-foreground">Nothing on.</p>
            )}
            {panel.map(({ type, slots: ofType }) => (
              <div key={type.kind} className="grid gap-2">
                <TypeLabel kind={type.kind} />
                {ofType.map((slot) => (
                  <SlotRow
                    key={slot.key}
                    slot={slot}
                    day={day}
                    onClick={() => onOpen(day, slot.key)}
                  />
                ))}
                {closed
                  .filter((c) => c.kind === type.kind)
                  .map((c) => (
                    <ClosedRow key={c.name} name={c.name} note={c.note} />
                  ))}
              </div>
            ))}
            {closed
              .filter((c) => !panel.some((g) => g.type.kind === c.kind))
              .map((c) => (
                <div key={c.name} className="grid gap-2">
                  <TypeLabel kind={c.kind} />
                  <ClosedRow name={c.name} note={c.note} />
                </div>
              ))}
          </section>
        );
      })}
    </div>
  );
}

function TypeLabel({ kind }: { kind: ServiceKind }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase',
        kind === 'TRANSFER' ? 'text-transfer-text' : 'text-tour-text',
      )}
    >
      <ServiceTypeIcon kind={kind} className="size-3.5" />
      {serviceTypeOf(kind).plural}
    </span>
  );
}

/** A departure on a phone: time, service, seats and a bar. */
function SlotRow({ slot, day, onClick }: { slot: Slot; day: string; onClick: () => void }) {
  const tripDay = tripDayText(slot, day);
  const percent = slot.capacity > 0 ? Math.round((slot.seatsTaken / slot.capacity) * 100) : 0;
  const strong = slot.state === 'full' || slot.state === 'whole';
  const only = slot.bookings.length === 1 ? slot.bookings[0]?.guestName : undefined;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={slotLabel(slot)}
      data-testid="calendar-slot"
      data-state={slot.state}
      className={cn(
        'flex min-h-14 items-center gap-3 rounded-lg border bg-card px-3 py-2 text-left focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
        slot.state === 'closed' && CLOSED,
      )}
    >
      <span className="w-11 shrink-0 font-semibold tabular-nums">{slot.localTime}</span>
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="truncate font-medium">
          {slot.serviceName}
          {tripDay ? ` · ${tripDay}` : ''}
        </span>
        <span
          className={cn(
            'text-xs',
            strong
              ? slot.kind === 'TRANSFER'
                ? 'font-semibold text-transfer-text'
                : 'font-semibold text-tour-text'
              : 'text-muted-foreground',
          )}
        >
          {slot.state === 'open'
            ? `${slot.seatsTaken} of ${slot.capacity} seats`
            : slot.state === 'full'
              ? `Full · ${slot.capacity} of ${slot.capacity} seats`
              : slot.state === 'whole'
                ? slot.kind === 'TRANSFER'
                  ? 'Whole vehicle, one group'
                  : 'Private, one group'
                : 'Closed: no new bookings'}
          {only ? ` · ${only}` : ''}
        </span>
        {(slot.state === 'open' || slot.state === 'full') && (
          <span aria-hidden="true" className="block h-1 overflow-hidden rounded-full bg-muted">
            <span
              className={cn('block h-1', DOT_TONE[slot.kind])}
              style={{ width: `${slot.state === 'full' ? 100 : percent}%` }}
            />
          </span>
        )}
      </span>
    </button>
  );
}

function ClosedRow({ name, note }: { name: string; note: string }) {
  return (
    <div
      className={cn('flex min-h-14 items-center gap-3 rounded-lg border px-3 py-2', CLOSED)}
      data-testid="calendar-closed"
    >
      <Lock aria-hidden="true" className="size-4 shrink-0 text-destructive-text" />
      <span className="grid min-w-0 gap-0.5">
        <span className="truncate font-medium text-foreground">{name}</span>
        <span className="text-xs">Closed{note ? `: ${note}` : ': no new bookings'}</span>
      </span>
    </div>
  );
}

/** What a month day says of a type that has no departures. */
interface MonthExtra {
  kind: 'RENTAL' | 'ACCOMMODATION';
  /** Its line or lines in the day's cell. */
  line: (day: string) => ReactNode;
  /** The same for screen readers. */
  text: (day: string) => string;
  /** Whether anything is booked that day, for the phone's dot. */
  on: (day: string) => boolean;
}

/**
 * The month: each day sums up each type (TypeBookingsMonth); on a phone a dot per type
 * (TypeBookingsMonthPhone). A day opens its panel.
 */
function MonthGrid({
  days,
  month,
  byDay,
  closedKinds,
  today,
  selected,
  onOpen,
  extras,
  season,
}: {
  days: string[];
  month: string;
  byDay: Map<string, Slot[]>;
  closedKinds: Record<string, ServiceKind[]>;
  today: string;
  selected: string | null;
  onOpen: (day: string) => void;
  /** What each day says of rentals (ADR-0021) and rooms (ADR-0022). */
  extras: readonly MonthExtra[];
  /** Whether to mark the night as at a season price; on the Accommodation tab only. */
  season?: ((day: string) => boolean) | undefined;
}) {
  return (
    <div className="rounded-xl border bg-card p-2 shadow-xs sm:p-3">
      <div className="grid grid-cols-7 gap-1" role="group" aria-label="Days">
        {days.slice(0, 7).map((day) => (
          <span
            key={`h-${day}`}
            aria-hidden="true"
            className="pb-1 text-center text-xs font-medium text-muted-foreground"
          >
            {weekday(day)}
          </span>
        ))}
        {days.map((day) => {
          const inMonth = day.startsWith(month);
          const summary = daySummary(byDay.get(day) ?? [], closedKinds[day] ?? []);
          const isSelected = selected === day;
          return (
            <button
              key={day}
              type="button"
              onClick={() => onOpen(day)}
              aria-label={`${monthDayLabel(day, summary, day === today)}${extras.map((e) => `. ${e.text(day)}`).join('')}`}
              aria-pressed={isSelected}
              aria-current={day === today ? 'date' : undefined}
              data-testid="calendar-day"
              className={cn(
                'flex min-h-14 min-w-0 flex-col items-center gap-1 rounded-md border p-1 text-left focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none sm:min-h-24 sm:items-stretch sm:p-1.5',
                isSelected ? 'border-foreground ring-1 ring-foreground' : 'hover:bg-accent',
                !inMonth ? 'bg-muted/40' : season?.(day) && 'bg-warning-subtle/60',
              )}
            >
              <span className="flex items-center justify-between self-center sm:self-stretch">
                <span
                  className={cn(
                    'inline-grid h-6 min-w-6 place-items-center rounded-full px-1 text-xs font-medium tabular-nums',
                    day === today
                      ? 'bg-primary font-semibold text-primary-foreground'
                      : !inMonth || day < today
                        ? 'text-muted-foreground'
                        : 'text-foreground',
                  )}
                >
                  {dayNumber(day)}
                </span>
                {inMonth && season?.(day) && (
                  <span
                    aria-hidden="true"
                    className="hidden text-[11px] font-medium text-warning-text sm:block"
                  >
                    Season
                  </span>
                )}
              </span>
              {/* Phones: a dot per type; a ring for a full tour, a lock for closed. */}
              <span className="flex items-center gap-1 sm:hidden" aria-hidden="true">
                {summary.map((s) =>
                  s.closed ? (
                    <Lock key={s.kind} className="size-3 text-destructive-text" />
                  ) : s.count > 0 ? (
                    <span
                      key={s.kind}
                      className={cn(
                        'size-2 rounded-full',
                        DOT_TONE[s.kind],
                        s.full && 'ring-2 ring-current ring-offset-1 ring-offset-card',
                      )}
                    />
                  ) : null,
                )}
                {extras.map(
                  (e) =>
                    e.on(day) && (
                      <span key={e.kind} className={cn('size-2 rounded-full', DOT_TONE[e.kind])} />
                    ),
                )}
              </span>
              <span className="hidden min-w-0 flex-col gap-0.5 sm:flex" aria-hidden="true">
                {summary.map((s) => (
                  <span
                    key={s.kind}
                    className={cn(
                      'flex min-w-0 items-center gap-1 text-[11px] leading-4',
                      s.closed
                        ? 'text-destructive-text'
                        : s.kind === 'TRANSFER'
                          ? 'text-transfer-text'
                          : 'text-tour-text',
                      s.full && 'font-semibold',
                    )}
                  >
                    {s.closed ? (
                      <Lock className="size-3 shrink-0" />
                    ) : (
                      <ServiceTypeIcon kind={s.kind} className="size-3" />
                    )}
                    <span className="truncate">{summaryText(s)}</span>
                  </span>
                ))}
                {extras.map((e) => (
                  <Fragment key={e.kind}>{e.line(day)}</Fragment>
                ))}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** A month day for screen readers: "14 December, today: Tours 2 · 8 guests, Transfers 1 pick-up". */
function monthDayLabel(day: string, summary: DayTypeSummary[], isToday: boolean): string {
  const date = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(`${day}T00:00:00Z`));
  const parts = summary.map((s) => `${serviceTypeOf(s.kind).plural} ${summaryText(s)}`);
  return `${date}${isToday ? ', today' : ''}: ${parts.length > 0 ? parts.join(', ') : 'nothing on'}`;
}

/**
 * A day's departures by type, with their seats and their bookings by guest name (owner decision,
 * 2026-12-22); a name opens the booking.
 */
function DayPanel({
  day,
  first,
  slots,
  today,
  bookable,
  showType,
  rentalCount,
  stayCount,
  outOfUse,
  extras,
  kinds,
  kind,
  onBooking,
  onNew,
  onClose,
}: {
  day: string;
  first: string | null;
  slots: Slot[];
  today: string;
  bookable: boolean;
  showType: boolean;
  /** Rental bookings out that day. */
  rentalCount: number;
  /** Stays arriving, staying or leaving that day. */
  stayCount: number;
  /** Some items or rooms are out of use that day, so it is not empty. */
  outOfUse: boolean;
  /** The rentals' and rooms' sections, after the departures. */
  extras: ReactNode;
  /** The types New booking offers, and the tab open. */
  kinds: readonly ServiceKind[];
  kind: ServiceKind | null;
  onBooking: (bookingId: string) => void;
  onNew: (type: ServiceKind | null) => void;
  onClose: () => void;
}) {
  const groups = dayPanel(slots, first);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex items-start justify-between gap-2">
        <div className="grid min-w-0 gap-0.5">
          <SheetTitle className="text-base">
            {formatLocalDate(day)}
            {day === today ? ' · Today' : ''}
          </SheetTitle>
          <SheetDescription className="text-xs">
            {[
              slots.length > 0 ? dayCountText(slots) : null,
              rentalCount > 0
                ? `${rentalCount} rental ${rentalCount === 1 ? 'booking' : 'bookings'}`
                : null,
              stayCount > 0 ? `${stayCount} ${stayCount === 1 ? 'stay' : 'stays'}` : null,
            ]
              .filter(Boolean)
              .join(' · ') || (outOfUse ? 'No bookings.' : 'Nothing on.')}
          </SheetDescription>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label="Close the day"
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      {groups.map(({ type, slots: ofType }) => (
        <div key={type.kind} className="grid grid-cols-[minmax(0,1fr)] gap-2">
          {(showType || groups.length > 1) && <TypeLabel kind={type.kind} />}
          {ofType.map((slot) => (
            <div
              key={slot.key}
              className={cn(
                'grid min-w-0 gap-1.5 rounded-lg border p-3',
                slot.key === first && 'border-foreground',
              )}
              data-testid="day-panel-slot"
            >
              <div className="flex min-w-0 items-baseline gap-2.5">
                <span className="shrink-0 font-semibold tabular-nums">{slot.localTime}</span>
                <span className="min-w-0 flex-1 font-medium break-words">
                  {slot.serviceName}
                  {tripDayText(slot, day) ? ` · ${tripDayText(slot, day)}` : ''}
                </span>
                <span
                  className={cn(
                    'shrink-0 text-xs',
                    slot.state === 'open' ? 'text-muted-foreground' : 'font-semibold',
                  )}
                >
                  {slot.state === 'open'
                    ? `${slot.seatsTaken} of ${slot.capacity} seats`
                    : slotSeats(slot)}
                </span>
              </div>
              {slot.bookings.length > 0 ? (
                <ul
                  aria-label="Bookings"
                  className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 pl-12"
                >
                  {slot.bookings.map((b) => (
                    <li key={b.id}>
                      <button
                        type="button"
                        onClick={() => onBooking(b.id)}
                        className="min-h-8 text-left text-sm break-words text-primary underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none"
                      >
                        {b.guestName}
                        <span className="text-muted-foreground">
                          {' '}
                          · {b.people}
                          {b.status === 'PENDING' ? ' · pending' : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="pl-12 text-xs text-muted-foreground">No bookings yet.</p>
              )}
            </div>
          ))}
        </div>
      ))}
      {extras}
      {bookable && (
        <NewBookingTrigger
          kinds={kinds}
          kind={kind}
          size="default"
          variant="outline"
          label="New booking on this day"
          testId="new-booking-on-day"
          className="justify-self-start"
          onPick={onNew}
        />
      )}
    </div>
  );
}

/** Whether a rental booking's items are out on `day`. */
function outOnDay(b: RentalBooking, day: string): boolean {
  return outOn(b.rental, day);
}

/** What an accommodation's violet means in this view. */
function stayLegend(kind: ServiceKind | null, view: 'week' | 'month'): string {
  if (view === 'week') {
    return kind === 'ACCOMMODATION'
      ? 'A stay, from midday to midday, so one guest can leave the day another arrives; dashed while pending'
      : 'Accommodation: the nights booked';
  }
  return kind === 'ACCOMMODATION'
    ? 'Rooms free that night'
    : 'Accommodation: rooms booked or out of use that night';
}

/** What the colours and marks mean, above the calendar. */
function Legend({
  kinds,
  kind,
  view,
}: {
  kinds: readonly ServiceKind[];
  kind: ServiceKind | null;
  view: 'week' | 'month';
}) {
  const shown = kind ? [kind] : kinds;
  const staysMonth = kind === 'ACCOMMODATION' && view === 'month';
  return (
    <ul
      aria-label="Legend"
      data-testid="calendar-legend"
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground"
    >
      {shown.map((k) => (
        <li key={k} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className={cn('size-3 rounded-[3px] border', SLOT_TONE[k])} />
          {k === 'TRANSFER'
            ? 'Transfer trip: seats booked of seats'
            : k === 'RENTAL'
              ? kind === 'RENTAL'
                ? 'Rental booking, pick-up to return; dashed while pending'
                : 'Rentals: the fewest free that day'
              : k === 'ACCOMMODATION'
                ? stayLegend(kind, view)
                : 'Tour departure: seats booked of seats'}
        </li>
      ))}
      {staysMonth && (
        <>
          <li className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-3 rounded-[3px] border border-destructive/30 bg-destructive/5"
            />
            No room free that night
          </li>
          <li className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-3 rounded-[3px] border border-warning/60 bg-warning-subtle"
            />
            Season price that night
          </li>
        </>
      )}
      {(shown.includes('RENTAL') || shown.includes('ACCOMMODATION')) && (
        <li className="inline-flex items-center gap-1.5">
          <Wrench aria-hidden="true" className="size-3" />{' '}
          {!shown.includes('RENTAL')
            ? 'Rooms out of use'
            : shown.includes('ACCOMMODATION')
              ? 'Rental items or rooms out of use'
              : 'Rental items out of use'}
        </li>
      )}
      {(shown.includes('TOUR') || shown.includes('TRANSFER')) && (
        <li className="inline-flex items-center gap-1.5">
          <span className="font-semibold text-foreground">Bold</span>: full, or booked by one group
        </li>
      )}
      <li className="inline-flex items-center gap-1.5">
        <Lock aria-hidden="true" className="size-3 text-destructive-text" /> Closed date: no new
        bookings
      </li>
    </ul>
  );
}
