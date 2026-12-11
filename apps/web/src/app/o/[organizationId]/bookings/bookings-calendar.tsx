'use client';

import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/react/daygrid';
import interactionPlugin from '@fullcalendar/react/interaction';
import listPlugin from '@fullcalendar/react/list';
import classicThemePlugin from '@fullcalendar/react/themes/classic';
import '@fullcalendar/react/skeleton.css';
import '@fullcalendar/react/themes/classic/theme.css';
import './calendar.css';
import type { Booking, BookingDetail } from '@agova/validation';
import { Globe, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { bookingStatusLabel, sourceLabel } from '@/lib/bookings';
import { eventPeople, eventTone, toCalendarEvents, type EventTone } from '@/lib/calendar';
import { departureTimeLabel } from '@/lib/departures';
import { cn } from '@/lib/utils';
import { BookingDialog, NewBookingDialog } from './booking-dialogs';

const TONE_CLASSES: Record<EventTone, string> = {
  confirmed: 'border-primary/30 bg-primary/10 text-foreground',
  pending: 'border-warning/40 bg-warning-subtle text-warning-text',
  done: 'border-border bg-muted text-muted-foreground',
  problem: 'border-destructive/30 bg-destructive-subtle text-destructive-text',
  cancelled: 'border-dashed border-border bg-transparent text-muted-foreground line-through',
};

const NARROW = '(max-width: 639px)';

/** True on phone-sized screens, where the grids give way to a list. */
function useNarrow(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(NARROW);
      query.addEventListener('change', onChange);
      return () => query.removeEventListener('change', onChange);
    },
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
}

function eventLabel(b: Booking): string {
  const people = eventPeople(b);
  return [
    departureTimeLabel(b.departure),
    b.departure.serviceName,
    b.guest.name,
    `${people} ${people === 1 ? 'person' : 'people'}${b.isPrivate ? ', private' : ''}`,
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
  showCancelled,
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
  /** Null when they could not be loaded: the calendar is left out (the page says why). */
  bookings: Booking[] | null;
  showCancelled: boolean;
  /** The view toggle, beside "New booking". */
  toolbar: ReactNode;
  /** Navigation and notices, between the toolbar and the calendar. */
  children?: ReactNode;
}) {
  const router = useRouter();
  const narrow = useNarrow();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // A saved edit shows at once; the refreshed list replaces it.
  const [edited, setEdited] = useState<Booking | null>(null);
  const [newDate, setNewDate] = useState<string | null>(null);

  const byId = useMemo(() => new Map((bookings ?? []).map((b) => [b.id, b])), [bookings]);
  const events = useMemo(
    () => toCalendarEvents(bookings ?? [], showCancelled),
    [bookings, showCancelled],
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

  function openNew(day: string) {
    setNewDate(day < today ? today : day > latest ? latest : day);
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {toolbar}
        <Button type="button" onClick={() => openNew(date)} data-testid="new-booking">
          <Plus aria-hidden /> New booking
        </Button>
      </div>
      {children}
      {bookings !== null && (
        <div className="bookings-calendar" data-testid="bookings-calendar" data-view={initialView}>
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
            noEventsContent={showCancelled ? 'No bookings.' : 'No active bookings.'}
            dateClick={(info) => {
              const day = info.dateStr.slice(0, 10);
              if (day >= today && day <= latest) openNew(day);
            }}
            eventClick={(info) => {
              info.jsEvent.preventDefault();
              setEdited(null);
              setSelectedId(info.event.id);
            }}
            eventContent={(info) => {
              const b = byId.get(info.event.id);
              if (!b) return info.event.title;
              return (
                <span
                  title={eventLabel(b)}
                  aria-label={eventLabel(b)}
                  data-testid="calendar-event"
                  className={cn(
                    'flex w-full min-w-0 cursor-pointer items-center gap-1 overflow-hidden rounded-sm border px-1 py-0.5 text-xs leading-tight',
                    TONE_CLASSES[eventTone(b.status)],
                  )}
                >
                  <span className="shrink-0 font-mono tabular-nums">{b.departure.localTime}</span>
                  <span className="min-w-0 flex-1 truncate">{b.guest.name}</span>
                  <span className="shrink-0 tabular-nums">· {eventPeople(b)}</span>
                  {b.source === 'ONLINE' && (
                    <Globe aria-hidden="true" className="size-3 shrink-0" />
                  )}
                </span>
              );
            }}
          />
        </div>
      )}
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Globe aria-hidden="true" className="size-3" /> Online booking
        </span>
        <span className="hidden sm:inline">Click a day to add a booking.</span>
      </p>

      <BookingDialog
        organizationId={organizationId}
        booking={selected}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        onSaved={(saved: BookingDetail) => {
          setEdited(saved);
          router.refresh();
        }}
      />
      <NewBookingDialog
        organizationId={organizationId}
        currency={currency}
        today={today}
        latest={latest}
        date={newDate}
        onDateChange={setNewDate}
        onOpenChange={(open) => {
          if (!open) setNewDate(null);
        }}
        onCreated={(created: BookingDetail) => {
          setNewDate(null);
          setEdited(created);
          setSelectedId(created.id);
          router.refresh();
        }}
      />
    </>
  );
}
