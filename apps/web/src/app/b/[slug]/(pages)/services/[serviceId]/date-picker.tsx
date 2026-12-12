'use client';

import { CalendarIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatLocalDate } from '@/lib/departures';
import { fromPickerDate, toPickerDate, tripDates } from '@/lib/public-dates';

interface DatePickerProps {
  /** The tour page's path; the date picked is added as `?date=`. */
  base: string;
  today: string;
  /** The last date open for booking (SCHEDULE_AHEAD_MAX_DAYS ahead). */
  last: string;
  date: string | null;
  /** ISO days of the week the tour runs; the others are greyed out. */
  operatingWeekdays: number[];
  /** Dates the business closed: greyed out and struck through. */
  closedDates: string[];
  tourType: 'DAY' | 'PACKAGE';
  durationDays: number | null;
}

const isoWeekday = (value: Date) => (value.getDay() === 0 ? 7 : value.getDay());

/**
 * Picks a date beyond the date cards (ADR-0015 decision 7). For a package the guest picks the
 * start date; the start and end dates are highlighted and the days between marked, from its
 * length (decision 5).
 */
export function DatePicker({
  base,
  today,
  last,
  date,
  operatingWeekdays,
  closedDates,
  tourType,
  durationDays,
}: DatePickerProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const selected = date ? toPickerDate(date) : undefined;
  const trip = date ? tripDates({ tourType, durationDays }, date) : null;
  // Closed dates cannot start a trip; inside the trip chosen they are not struck through, as a
  // package only needs its start date open (ADR-0015 decision 5).
  const closed = closedDates.map(toPickerDate);
  const closedOutsideTrip = closedDates
    .filter((d) => !trip || d < trip.start || d > trip.end)
    .map(toPickerDate);
  // A package shows as a range: its start and end highlighted, the days between marked.
  const range =
    trip && trip.end !== trip.start
      ? {
          range_start: toPickerDate(trip.start),
          range_end: toPickerDate(trip.end),
          range_middle: {
            after: toPickerDate(trip.start),
            before: toPickerDate(trip.end),
          },
        }
      : {};

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <CalendarIcon aria-hidden="true" />
          {date ? formatLocalDate(date) : 'Pick a date'}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="end">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected ?? toPickerDate(today)}
          startMonth={toPickerDate(today)}
          endMonth={toPickerDate(last)}
          disabled={[
            { before: toPickerDate(today) },
            { after: toPickerDate(last) },
            (day: Date) => !operatingWeekdays.includes(isoWeekday(day)),
            ...closed,
          ]}
          modifiers={{ ...range, closed: closedOutsideTrip }}
          modifiersClassNames={{
            closed: 'line-through',
            // The trip's days stay highlighted even where they cannot start a trip.
            range_middle: 'opacity-100! [&>button]:opacity-100!',
            range_end: 'opacity-100! [&>button]:opacity-100!',
          }}
          onSelect={(day) => {
            if (!day) return;
            setOpen(false);
            router.push(`${base}?${new URLSearchParams({ date: fromPickerDate(day) })}`, {
              scroll: false,
            });
          }}
        />
        <p className="max-w-64 px-3 pb-3 text-xs text-muted-foreground">
          {closedDates.length > 0
            ? 'Greyed-out dates cannot be booked; struck-through dates are closed.'
            : 'Greyed-out dates cannot be booked.'}
        </p>
      </PopoverContent>
    </Popover>
  );
}
