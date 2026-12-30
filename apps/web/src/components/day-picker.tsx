'use client';

import { CalendarIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatLocalDate } from '@/lib/departures';
import { fromPickerDate, toPickerDate } from '@/lib/public-dates';

/** A button that opens a calendar to pick one local date (YYYY-MM-DD), inside a dialog. */
export function DayPicker({
  label,
  value,
  first,
  last,
  onPick,
}: {
  /** Read before the day, such as "First day out". */
  label: string;
  value: string;
  first: string;
  last: string;
  onPick: (date: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    // Modal, so a calendar taller than the screen scrolls inside the dialog.
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="w-full justify-start font-normal max-sm:h-11"
        >
          <CalendarIcon aria-hidden="true" />
          <span className="sr-only">{label}: </span>
          {value === '' ? 'Pick a day' : formatLocalDate(value)}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="max-h-(--radix-popover-content-available-height) w-auto overflow-y-auto p-0"
        align="start"
      >
        <Calendar
          mode="single"
          selected={value === '' ? undefined : toPickerDate(value)}
          defaultMonth={toPickerDate(value === '' ? first : value)}
          startMonth={toPickerDate(first)}
          endMonth={toPickerDate(last)}
          disabled={[{ before: toPickerDate(first) }, { after: toPickerDate(last) }]}
          onSelect={(day) => {
            if (day) onPick(fromPickerDate(day));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
