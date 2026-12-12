'use client';

import { CalendarIcon, ChevronLeft, ChevronRight } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { DateRange } from 'react-day-picker';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { addDays, formatDateRange } from '@/lib/departures';
import { fromPickerDate, toPickerDate } from '@/lib/public-dates';

const ALL_SERVICES = 'all';
/** Quick ranges in the date picker, starting on the range's first day. */
const PRESETS = [7, 14, 30] as const;

export interface DeparturesToolbarProps {
  /** The departures page's path. */
  base: string;
  from: string;
  to: string;
  today: string;
  /** The earliest and latest dates the page accepts. */
  earliest: string;
  latest: string;
  /** The longest range, in days. */
  maxDays: number;
  services: { id: string; name: string }[];
  serviceId: string | null;
}

/**
 * The departures page's navigation and filters: earlier, today and later by the range's length,
 * a date range picker, and the service. Every change opens the page with the choice in the
 * address, so it can be shared and survives a refresh.
 */
export function DeparturesToolbar({
  base,
  from,
  to,
  today,
  earliest,
  latest,
  maxDays,
  services,
  serviceId,
}: DeparturesToolbarProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>();
  const span = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;

  function href(next: { from: string; to: string; service: string | null }) {
    const query = new URLSearchParams({ from: next.from, to: next.to });
    if (next.service) query.set('serviceId', next.service);
    return `${base}?${query}`;
  }
  const go = (next: { from: string; to: string; service?: string | null }) =>
    router.push(href({ service: serviceId, ...next }), { scroll: false });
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

  return (
    <div
      className="flex flex-wrap items-end justify-between gap-3"
      data-testid="departures-toolbar"
    >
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
        <p className="text-sm font-medium" aria-live="polite" data-testid="departures-range">
          {formatDateRange(from, to)}
          <span className="ml-2 font-normal text-muted-foreground">
            {span} {span === 1 ? 'day' : 'days'}
            {showsToday && from !== today ? ', including today' : ''}
          </span>
        </p>
      </nav>

      <div className="flex w-full flex-wrap items-end gap-3 sm:w-auto">
        <div className="grid w-full gap-1.5 sm:w-auto">
          <Label htmlFor="departures-dates">Dates</Label>
          <Popover
            open={open}
            onOpenChange={(next) => {
              setOpen(next);
              if (!next) setDraft(undefined);
            }}
          >
            <PopoverTrigger asChild>
              <Button
                id="departures-dates"
                type="button"
                variant="outline"
                className="w-full justify-start font-normal sm:w-60"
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
                disabled={[
                  { before: toPickerDate(earliest) },
                  { after: toPickerDate(latest) },
                  ...reach,
                ]}
                onSelect={(_range, day) => pick(day)}
              />
              <p className="max-w-72 px-3 pb-3 text-xs text-muted-foreground">
                {start === null
                  ? `Pick the first day, then the last: up to ${maxDays} days.`
                  : `Now pick the last day.`}
              </p>
            </PopoverContent>
          </Popover>
        </div>
        <div className="grid w-full gap-1.5 sm:w-auto">
          <Label htmlFor="departures-service">Service</Label>
          <Select
            value={serviceId ?? ALL_SERVICES}
            onValueChange={(value) =>
              go({ from, to, service: value === ALL_SERVICES ? null : value })
            }
          >
            <SelectTrigger id="departures-service" className="w-full sm:w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_SERVICES}>All services</SelectItem>
              {services.length > 0 && <SelectSeparator />}
              {services.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  );
}
