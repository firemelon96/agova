'use client';

import { CalendarIcon, ChevronLeft, ChevronRight } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import type { DateRange } from 'react-day-picker';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { addDays, formatDateRange } from '@/lib/departures';
import { fromPickerDate, toPickerDate } from '@/lib/public-dates';
import { cn } from '@/lib/utils';

/** Quick ranges in the date picker, starting on the range's first day. */
const PRESETS = [7, 14, 30] as const;

export interface DateRangeToolbarProps {
  /** The page's path. */
  base: string;
  /** The page's other choices, such as filters, kept on every change. */
  params: Record<string, string>;
  from: string;
  to: string;
  today: string;
  /** The earliest and latest dates the page accepts. */
  earliest: string;
  latest: string;
  /** The longest range, in days. */
  maxDays: number;
  /** Prefix of the element ids and test ids, such as `departures`. */
  name: string;
  /** Filters shown after the date picker. */
  children?: ReactNode;
  /**
   * `card`: one white card, as the bookings calendar's controls (Current app board, Bookings:
   * month): the dates and the filters (labels beside them) then `end` on the first row; `below`
   * (a search) and the date picker on the second. `stacked`, the default: labels above, no card.
   */
  variant?: 'stacked' | 'card';
  /** With `card`: what ends the first row, such as the view toggle. */
  end?: ReactNode;
  /** With `card`: a second row, such as a search. */
  below?: ReactNode;
  /** The card's name for screen readers. */
  label?: string;
}

/**
 * A page's dates: earlier, today and later by the range's length, and a date range picker
 * (Departures, the bookings list). Every change opens the page with the range in the address,
 * so it can be shared and survives a refresh.
 */
export function DateRangeToolbar({
  base,
  params,
  from,
  to,
  today,
  earliest,
  latest,
  maxDays,
  name,
  children,
  variant = 'stacked',
  end,
  below,
  label = 'Booking controls',
}: DateRangeToolbarProps) {
  const card = variant === 'card';
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>();
  const span = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;

  const go = (next: { from: string; to: string }) =>
    router.push(`${base}?${new URLSearchParams({ ...params, ...next })}`, { scroll: false });
  const shift = (days: number) => go({ from: addDays(from, days), to: addDays(to, days) });
  const showsToday = from <= today && today <= to;

  /**
   * The first click starts a new range, the second ends it (either way round); the page opens
   * with it. Days too far from the first are greyed out.
   */
  function pick(day: Date) {
    const clicked = fromPickerDate(day);
    const start = draft?.from && !draft.to ? fromPickerDate(draft.from) : null;
    if (start === null) {
      setDraft({ from: day, to: undefined });
      return;
    }
    const [first, last] = clicked < start ? [clicked, start] : [start, clicked];
    setOpen(false);
    setDraft(undefined);
    go({ from: first, to: last });
  }
  const start = draft?.from && !draft.to ? fromPickerDate(draft.from) : null;
  const reach =
    start === null
      ? []
      : [
          { before: toPickerDate(addDays(start, -(maxDays - 1))) },
          { after: toPickerDate(addDays(start, maxDays - 1)) },
        ];

  const dates = (
    <nav aria-label="Dates" className="flex flex-wrap items-center gap-2">
      <div className="flex items-center">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="rounded-r-none"
          onClick={() => shift(-span)}
          disabled={addDays(from, -span) < earliest}
          aria-label={`Earlier ${span} days`}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="outline"
          className="-ml-px rounded-none"
          onClick={() => go({ from: today, to: addDays(today, span - 1) })}
          disabled={from === today}
        >
          Today
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="-ml-px rounded-l-none"
          onClick={() => shift(span)}
          disabled={addDays(to, span) > latest}
          aria-label={`Later ${span} days`}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
      <p className="text-sm font-medium" aria-live="polite" data-testid={`${name}-range`}>
        {formatDateRange(from, to)}
        <span
          className={cn(
            'ml-2 font-normal text-muted-foreground',
            // In the card the first row is as the calendar's; the count shows where there is room.
            card && 'hidden text-sm 2xl:inline',
          )}
        >
          {span} {span === 1 ? 'day' : 'days'}
          {showsToday && from !== today ? ', including today' : ''}
        </span>
      </p>
    </nav>
  );
  const picker = (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setDraft(undefined);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={`${name}-dates`}
          type="button"
          variant="outline"
          className={
            card
              ? 'h-9 min-w-0 flex-1 justify-start bg-card font-medium sm:w-56 sm:flex-none'
              : 'w-full justify-start font-normal sm:w-60'
          }
        >
          <CalendarIcon aria-hidden="true" />
          {formatDateRange(from, to)}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="end">
        <div className="flex flex-wrap gap-2 border-b p-3">
          {PRESETS.map((days) => (
            <Button
              key={days}
              type="button"
              variant={span === days && from === today ? 'secondary' : 'outline'}
              size="sm"
              onClick={() => {
                setOpen(false);
                go({ from: today, to: addDays(today, days - 1) });
              }}
            >
              Next {days} days
            </Button>
          ))}
        </div>
        <Calendar
          mode="range"
          numberOfMonths={2}
          selected={draft ?? { from: toPickerDate(from), to: toPickerDate(to) }}
          defaultMonth={toPickerDate(from)}
          startMonth={toPickerDate(earliest)}
          endMonth={toPickerDate(latest)}
          disabled={[{ before: toPickerDate(earliest) }, { after: toPickerDate(latest) }, ...reach]}
          onSelect={(_range, day) => pick(day)}
        />
        <p className="max-w-72 px-3 pb-3 text-xs text-muted-foreground">
          {start === null
            ? `Pick the first day, then the last: up to ${maxDays} days.`
            : `Now pick the last day.`}
        </p>
      </PopoverContent>
    </Popover>
  );

  if (card) {
    // The first row as the bookings calendar's (dates, filters, the view toggle); the date picker
    // and `below` (the search) share the second, or the picker ends the first when there is no
    // `below`.
    const datesField = (
      <div className="flex w-full min-w-0 items-center gap-1.5 sm:w-auto">
        <Label htmlFor={`${name}-dates`} className="text-[13px] font-normal text-muted-foreground">
          Dates
        </Label>
        {picker}
      </div>
    );
    return (
      <div
        role="group"
        aria-label={label}
        className="grid gap-2.5 rounded-xl border bg-card px-3 py-2.5 shadow-xs"
        data-testid={`${name}-toolbar`}
      >
        <div className="flex flex-wrap items-center gap-2">
          {dates}
          <span className="hidden flex-1 lg:block" />
          {children}
          {!below && datesField}
          {end}
        </div>
        {below && (
          <div className="flex flex-wrap items-center gap-2 border-t pt-2.5">
            <div className="min-w-0 flex-[1_1_320px]">{below}</div>
            {datesField}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-end justify-between gap-3" data-testid={`${name}-toolbar`}>
      {dates}
      <div className="flex w-full flex-wrap items-end gap-3 sm:w-auto">
        <div className="grid w-full gap-1.5 sm:w-auto">
          <Label htmlFor={`${name}-dates`}>Dates</Label>
          {picker}
        </div>
        {children}
      </div>
    </div>
  );
}
