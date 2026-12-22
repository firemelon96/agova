'use client';

import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/react/daygrid';
import interactionPlugin from '@fullcalendar/react/interaction';
import listPlugin from '@fullcalendar/react/list';
import classicThemePlugin from '@fullcalendar/react/themes/classic';
import '@fullcalendar/react/skeleton.css';
import '@fullcalendar/react/themes/classic/theme.css';
import './calendar.css';
import type { Booking, BookingDetail, ServiceKind } from '@agova/validation';
import { CalendarRange, Clock, Globe, Lock } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { ServiceTypeIcon } from '@/components/service-type-badge';
import { bookingStatusLabel, privateWord, sourceLabel } from '@/lib/bookings';
import {
  eventPeople,
  eventTone,
  showsCancelled,
  toCalendarEvents,
  tripEnd,
  type ClosedDayNote,
  type EventTone,
  type StatusFilter,
} from '@/lib/calendar';
import { departureTimeLabel, formatLocalDate } from '@/lib/departures';
import { cn } from '@/lib/utils';
import { BookingAside, BookingDialog } from './booking-dialogs';
import { NewBookingSteps } from './new-booking-steps';
import { NewBookingTrigger } from './new-booking-trigger';

// Booking colours (wireframes canvas, Bookings calendar): the status triplets; pending also has
// a clock icon, so colour is never the only signal.
const TONE_CLASSES: Record<EventTone, string> = {
  confirmed: 'border-success/30 bg-success-subtle text-success-text',
  pending: 'border-warning/40 bg-warning-subtle text-warning-text',
  done: 'border-border bg-muted text-muted-foreground',
  cancelled: 'border-dashed border-border bg-transparent text-muted-foreground line-through',
};

// A package booking is one bar across its days, marked by a solid edge where the trip starts and
// a date-range icon, so it reads apart from the day tours' chips (owner request, 2026-12-12).
const PACKAGE_EDGE: Record<EventTone, string> = {
  confirmed: 'border-l-success',
  pending: 'border-l-warning',
  done: 'border-l-muted-foreground',
  cancelled: 'border-l-muted-foreground',
};

const NARROW = '(max-width: 639px)';
// From here the booking preview sits beside the calendar (Current app board, Bookings: month).
const WIDE = '(min-width: 1280px)';

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** A day cell's date as `YYYY-MM-DD` (FullCalendar runs in UTC mode on local dates). */
function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function eventLabel(b: Booking, days = 1): string {
  const people = eventPeople(b);
  const start = b.departure.localDate;
  return [
    ...(days > 1
      ? [
          `Package, ${days} days, ${formatLocalDate(start)} to ${formatLocalDate(tripEnd(start, days))}`,
        ]
      : []),
    departureTimeLabel(b.departure),
    b.departure.serviceName,
    b.guest.name,
    `${people} ${people === 1 ? 'person' : 'people'}${b.isPrivate ? `, ${privateWord(b)}` : ''}`,
    bookingStatusLabel(b.status),
    sourceLabel(b.source),
  ].join(', ');
}

/**
 * The bookings calendar (owner decisions, 2026-12-07 and 2026-12-09): FullCalendar month and
 * week views with every booking, staff and online, as an event at its departure's local time.
 * Read-only: a booking's time is its departure's, so nothing is dragged. Clicking a day from today
 * on opens "New booking" for it; clicking a booking opens its summary. Phones get a list.
 * The week is a day grid, not a time grid: many bookings share one departure time, and a time
 * grid squeezes them side by side into slivers.
 */
export function BookingsCalendar({
  organizationId,
  currency,
  view,
  date,
  today,
  latest,
  now,
  bookings,
  status,
  packageDays,
  closedDays,
  seats,
  timezone,
  rangeLabel,
  filtered,
  clearHref,
  heading,
  requests,
  kinds,
  kind,
  tabs,
  navigation,
  filters,
  toolbar,
  children,
}: {
  organizationId: string;
  currency: string;
  view: 'month' | 'week';
  /** A date in the month or week shown. */
  date: string;
  today: string;
  /** The last date that can be booked. */
  latest: string;
  /** The organization's wall-clock time, `YYYY-MM-DDTHH:mm:ss`. */
  now: string;
  /** Null when they could not be loaded: the grid stays, empty, under the error. */
  bookings: Booking[] | null;
  status: StatusFilter;
  /** Days of each package service, by id (ADR-0014). */
  packageDays: Record<string, number>;
  /** Closed dates of the tours shown, by day (ADR-0015). */
  closedDays: Record<string, ClosedDayNote>;
  /** Each departure's seats, by id, for the booking preview. */
  seats: Record<string, { capacity: number; seatsTaken: number }>;
  /** The organization's IANA timezone. */
  timezone: string;
  /** "December 2026", or the week, for the messages. */
  rangeLabel: string;
  /** Whether a service or status filter is set. */
  filtered: boolean;
  /** The same month or week without filters. */
  clearHref: string;
  /** The page's title and description; "New booking" is added beside them. */
  heading: { title: string; description: string };
  /** Guests' requests waiting for an answer, between the heading and the controls. */
  requests: ReactNode;
  /** The types the business has: New booking asks which with more than one. */
  kinds: readonly ServiceKind[];
  /** The type tab open, whose trips New booking lists; null on All. */
  kind: ServiceKind | null;
  /** The type tabs, above the controls; null with one type. */
  tabs: ReactNode;
  /** Previous, Today, Next and the month or week shown. */
  navigation: ReactNode;
  /** The service and status filters. */
  filters: ReactNode;
  /** The view toggle, at the end of the controls. */
  toolbar: ReactNode;
  /** Notices, between the legend and the calendar. */
  children?: ReactNode;
}) {
  const router = useRouter();
  const narrow = useMedia(NARROW);
  const wide = useMedia(WIDE);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // A saved edit shows at once; the refreshed list replaces it.
  const [edited, setEdited] = useState<Booking | null>(null);
  const [newDate, setNewDate] = useState<string | null>(null);
  const [newKind, setNewKind] = useState<ServiceKind | null>(kind);
  // On All with several types, each event shows its type's icon.
  const showType = kinds.length > 1 && kind === null;

  const byId = useMemo(() => new Map((bookings ?? []).map((b) => [b.id, b])), [bookings]);
  const events = useMemo(
    () => toCalendarEvents(bookings ?? [], status, packageDays),
    [bookings, status, packageDays],
  );
  const shadedDays = useMemo(
    () =>
      Object.entries(closedDays)
        .filter(([date, note]) => note.shaded && /^\d{4}-\d{2}-\d{2}$/.test(date))
        .map(([date]) => date),
    [closedDays],
  );
  const selected =
    selectedId === null
      ? null
      : edited?.id === selectedId
        ? edited
        : (byId.get(selectedId) ?? null);

  const initialView =
    view === 'month'
      ? narrow
        ? 'listMonth'
        : 'dayGridMonth'
      : narrow
        ? 'listWeek'
        : 'dayGridWeek';

  /** New booking on `day`, for `type`'s trips: the tab's when a day is picked. */
  function openNew(day: string, type: ServiceKind | null = kind) {
    setNewKind(type);
    setNewDate(day < today ? today : day > latest ? latest : day);
  }

  return (
    <>
      <PageHeader
        title={heading.title}
        description={heading.description}
        actions={
          <NewBookingTrigger kinds={kinds} kind={kind} onPick={(type) => openNew(date, type)} />
        }
      />
      {requests}
      {tabs}
      <div
        role="group"
        aria-label="Calendar controls"
        className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2.5 shadow-xs"
      >
        {navigation}
        <span className="hidden flex-1 lg:block" />
        {filters}
        {toolbar}
      </div>
      <Legend status={status} />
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
        events.length === 0 &&
        filtered && (
          <Notice tone="info">
            <span data-testid="calendar-no-match">
              No bookings match these filters in {rangeLabel}.{' '}
              <Link
                href={clearHref}
                scroll={false}
                className="font-medium underline underline-offset-4"
              >
                Clear filters
              </Link>
            </span>
          </Notice>
        )
      )}
      <div className="flex flex-wrap items-start gap-4">
        <section
          aria-label={rangeLabel}
          className="bookings-calendar min-w-0 flex-[999_1_640px] rounded-xl border bg-card shadow-xs"
          data-testid="bookings-calendar"
          data-view={initialView}
        >
          {/* The theme sets the day cells' classes, so a closed day of the one tour shown is shaded
            by its date. The dates come checked from the API (YYYY-MM-DD). */}
          {shadedDays.length > 0 && (
            <style>
              {`${shadedDays.map((d) => `.bookings-calendar [data-date="${d}"]`).join(',')}{background:var(--destructive-subtle)}`}
            </style>
          )}
          <FullCalendar
            key={`${initialView}-${date}`}
            plugins={[dayGridPlugin, listPlugin, interactionPlugin, classicThemePlugin]}
            initialView={initialView}
            initialDate={date}
            // Floating local times: events and "today" are the organization's, not the browser's.
            timeZone="UTC"
            now={now}
            firstDay={0}
            headerToolbar={false}
            height="auto"
            editable={false}
            selectable={false}
            eventInteractive
            // Month: three a day, then "+N more"; the week has room for every booking.
            dayMaxEvents={view === 'month' ? 3 : false}
            eventColor="transparent"
            eventDisplay="block"
            displayEventEnd={false}
            events={events}
            noEventsContent={filtered ? 'No bookings match these filters.' : 'No active bookings.'}
            dateClick={(info) => {
              const day = info.dateStr.slice(0, 10);
              if (day >= today && day <= latest) openNew(day);
            }}
            eventClick={(info) => {
              info.jsEvent.preventDefault();
              setEdited(null);
              setSelectedId(String(info.event.extendedProps['bookingId']));
            }}
            dayCellTopContent={(info) => {
              const note = info.isOther ? undefined : closedDays[isoDay(info.date)];
              return (
                <span
                  data-cell-top=""
                  className="flex w-full min-w-0 flex-col gap-0.5 px-1.5 pt-1.5"
                >
                  <span className="flex items-center justify-between gap-1">
                    <span
                      className={cn(
                        'inline-grid h-6 min-w-6 shrink-0 place-items-center rounded-full px-1 text-xs font-medium tabular-nums',
                        info.isToday
                          ? 'bg-primary font-semibold text-primary-foreground'
                          : info.isOther || info.isPast
                            ? 'text-muted-foreground'
                            : 'text-foreground',
                      )}
                      aria-current={info.isToday ? 'date' : undefined}
                    >
                      {info.dayNumberText}
                    </span>
                    {note && (
                      <span
                        className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-destructive-text"
                        title={note.text ? `Closed: ${note.text}` : 'Closed'}
                        data-testid="calendar-closed"
                      >
                        <Lock aria-hidden="true" className="size-2.5" />
                        Closed
                      </span>
                    )}
                  </span>
                  {note?.text && (
                    <span className="truncate text-[11px] leading-[14px] text-muted-foreground">
                      {note.text}
                    </span>
                  )}
                </span>
              );
            }}
            dayHeaderContent={(info) => (
              <span className="block w-full px-2.5 py-2 text-left text-xs font-medium text-muted-foreground">
                {info.text}
              </span>
            )}
            moreLinkContent={(info) => (
              <span className="px-1 text-[11px] font-medium text-primary">{info.text}</span>
            )}
            eventContent={(info) => {
              const b = byId.get(String(info.event.extendedProps['bookingId']));
              if (!b) return info.event.title;
              const days = Number(info.event.extendedProps['days']);
              const label = eventLabel(b, days);
              const tone = eventTone(b.status);
              if (days > 1) {
                // A package: one bar from the first to the last day. A bar that carries on from the
                // week before, or into the next, has no edge or rounding on that side.
                return (
                  <span
                    title={label}
                    aria-label={label}
                    data-testid="calendar-event"
                    data-package=""
                    className={cn(
                      'flex w-full min-w-0 cursor-pointer items-center gap-1 overflow-hidden rounded-[4px] border px-1.5 py-0.5 text-[11px] leading-4',
                      TONE_CLASSES[tone],
                      info.isStart
                        ? cn('border-l-4 [border-left-style:solid]', PACKAGE_EDGE[tone])
                        : 'rounded-l-none border-l-0',
                      !info.isEnd && 'rounded-r-none border-r-0',
                    )}
                  >
                    {b.status === 'PENDING' && (
                      <Clock aria-hidden="true" className="size-3 shrink-0" />
                    )}
                    {showType && (
                      <ServiceTypeIcon kind={b.departure.serviceKind} className="size-3" />
                    )}
                    <CalendarRange aria-hidden="true" className="size-3 shrink-0" />
                    {info.isStart && (
                      <span className="shrink-0 font-semibold tabular-nums">
                        {b.departure.localTime}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate">
                      {b.guest.name}
                      {info.isStart ? '' : ' (continued)'}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      · {eventPeople(b)} · {days} days
                    </span>
                    {b.source === 'ONLINE' && (
                      <Globe aria-hidden="true" className="size-3 shrink-0" />
                    )}
                  </span>
                );
              }
              return (
                <span
                  title={label}
                  aria-label={label}
                  data-testid="calendar-event"
                  className={cn(
                    'flex w-full min-w-0 cursor-pointer items-center gap-1 overflow-hidden rounded-[4px] border px-1.5 py-0.5 text-[11px] leading-4',
                    TONE_CLASSES[tone],
                  )}
                >
                  {b.status === 'PENDING' && (
                    <Clock aria-hidden="true" className="size-[11px] shrink-0" />
                  )}
                  {showType && (
                    <ServiceTypeIcon kind={b.departure.serviceKind} className="size-3" />
                  )}
                  <span className="shrink-0 font-semibold tabular-nums">
                    {b.departure.localTime}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {b.guest.name} · {eventPeople(b)}
                  </span>
                  {b.source === 'ONLINE' && (
                    <Globe aria-hidden="true" className="size-3 shrink-0" />
                  )}
                </span>
              );
            }}
          />
        </section>
        {wide && selected && (
          <BookingAside
            organizationId={organizationId}
            booking={selected}
            seats={seats[selected.departure.id]}
            tripDays={packageDays[selected.departure.serviceId] ?? 1}
            timezone={timezone}
            now={now}
            onClose={() => setSelectedId(null)}
            onSaved={(saved: BookingDetail) => {
              setEdited(saved);
              router.refresh();
            }}
          />
        )}
      </div>

      <BookingDialog
        organizationId={organizationId}
        booking={wide ? null : selected}
        seats={selected ? seats[selected.departure.id] : undefined}
        tripDays={selected ? (packageDays[selected.departure.serviceId] ?? 1) : 1}
        timezone={timezone}
        now={now}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        onSaved={(saved: BookingDetail) => {
          setEdited(saved);
          router.refresh();
        }}
      />
      <NewBookingSteps
        organizationId={organizationId}
        currency={currency}
        today={today}
        latest={latest}
        date={newDate}
        kind={newKind}
        onOpenChange={(open) => {
          if (!open) setNewDate(null);
        }}
        onCreated={(created: BookingDetail) => {
          setEdited(created);
          router.refresh();
        }}
      />
    </>
  );
}

/** A small square in a status's colours, for the legend. */
function Square({ className }: { className: string }) {
  return <span aria-hidden="true" className={cn('size-3 rounded-[3px] border', className)} />;
}

/**
 * What the colours and marks mean (Current app board, Bookings: month), above the calendar.
 * Cancelled and expired only when the filter can show them.
 */
function Legend({ status }: { status: StatusFilter }) {
  return (
    <ul
      aria-label="Legend"
      data-testid="calendar-legend"
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground"
    >
      <li className="inline-flex items-center gap-1.5">
        <Square className="border-success/50 bg-success-subtle" /> Confirmed
      </li>
      <li className="inline-flex items-center gap-1.5">
        <Clock aria-hidden="true" className="size-3 text-warning-text" /> Pending
      </li>
      <li className="inline-flex items-center gap-1.5">
        <Square className="border-border bg-muted" /> Completed, no-show
      </li>
      {showsCancelled(status) && (
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="line-through">
            Abc
          </span>{' '}
          Cancelled, expired
        </li>
      )}
      <li className="inline-flex items-center gap-1.5">
        <Lock aria-hidden="true" className="size-3 text-destructive-text" /> Closed date: no new
        bookings
      </li>
      <li className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className={cn(
            'inline-flex h-3 w-6 items-center rounded-[3px] border border-l-4',
            TONE_CLASSES.confirmed,
            PACKAGE_EDGE.confirmed,
          )}
        />
        Package tour: one bar across its days
      </li>
      <li className="inline-flex items-center gap-1.5">
        <Globe aria-hidden="true" className="size-3" /> Online booking
      </li>
      <li className="hidden sm:inline">
        Click a day to add a booking. Click a booking to preview it.
      </li>
    </ul>
  );
}
