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
  tourType: 'DAY' | 'PACKAGE';
  durationDays: number | null;
}

const isoWeekday = (value: Date) => (value.getDay() === 0 ? 7 : value.getDay());

/**
 * Picks a date beyond the date cards (ADR-0015 decision 7). For a package the guest picks the
 * start date and its other days are marked, from its length (decision 5).
 */
export function DatePicker({
  base,
  today,
  last,
  date,
  operatingWeekdays,
  tourType,
  durationDays,
}: DatePickerProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const selected = date ? toPickerDate(date) : undefined;
  const trip = date ? tripDates({ tourType, durationDays }, date) : null;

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
          ]}
          modifiers={
            trip && trip.end !== trip.start
              ? { trip: { from: toPickerDate(trip.start), to: toPickerDate(trip.end) } }
              : {}
          }
          modifiersClassNames={{ trip: 'bg-accent text-accent-foreground rounded-none' }}
          onSelect={(day) => {
            if (!day) return;
            setOpen(false);
            router.push(`${base}?${new URLSearchParams({ date: fromPickerDate(day) })}`, {
              scroll: false,
            });
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
