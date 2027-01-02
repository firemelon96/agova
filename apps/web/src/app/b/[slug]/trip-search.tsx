'use client';

import { ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { addDays, formatLocalDate } from '@/lib/departures';
import { cardLabel } from '@/lib/public-dates';
import { cn } from '@/lib/utils';
import {
  runsOn,
  SEARCH_ADULTS_MAX,
  shortDay,
  STRIP_DAYS,
  suggestedDay,
  type TripDays,
} from '@/lib/website-home';

const round = 'size-11 rounded-full';

/**
 * "Which day, and how many of you?" at the top of the website (board "Business website home,
 * built to be found"). Days no trip runs cannot be picked.
 */
export function TripSearch({
  trips,
  today,
  last,
}: {
  trips: readonly TripDays[];
  /** Today and the last day open for booking, in the business's timezone. */
  today: string;
  last: string;
}) {
  const [day, setDay] = useState(() => suggestedDay(trips, today));
  const [adults, setAdults] = useState(2);
  const [from, setFrom] = useState(() => (day > addDays(today, STRIP_DAYS - 1) ? day : today));
  const days = Array.from({ length: STRIP_DAYS }, (_, i) => addDays(from, i));
  const end = addDays(from, STRIP_DAYS - 1);
  const span = [from, end].map((d) => {
    const label = cardLabel(d);
    return `${label.day} ${label.month}`;
  });
  const earlier = addDays(from, -STRIP_DAYS);

  return (
    <div
      role="group"
      aria-label="Check dates"
      className="grid gap-3.5 rounded-2xl border border-slate-300 bg-card p-4 shadow-[0_1px_2px_rgb(15_23_42/0.08),0_14px_40px_rgb(15_23_42/0.1)] sm:p-5"
      data-testid="trip-search"
    >
      <div>
        <div className="flex items-center justify-between gap-2">
          <p id="search-day" className="font-semibold">
            Which day?
          </p>
          <div className="flex items-center">
            <span className="text-sm text-muted-foreground" aria-live="polite">
              {span.join(' to ')}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={round}
              aria-label="Earlier days"
              disabled={from <= today}
              onClick={() => setFrom(earlier < today ? today : earlier)}
            >
              <ChevronLeft aria-hidden className="size-5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={round}
              aria-label="Later days"
              disabled={end >= last}
              onClick={() => setFrom(addDays(from, STRIP_DAYS))}
            >
              <ChevronRight aria-hidden className="size-5" />
            </Button>
          </div>
        </div>
        <div
          role="group"
          aria-labelledby="search-day"
          className="grid grid-cols-7 gap-1 sm:gap-1.5"
        >
          {days.map((date) => {
            const label = cardLabel(date);
            const open = date <= last && trips.some((trip) => runsOn(trip, date));
            return (
              <button
                key={date}
                type="button"
                aria-label={`${formatLocalDate(date)}${open ? '' : ', no trips'}`}
                aria-pressed={date === day}
                disabled={!open}
                onClick={() => setDay(date)}
                className={cn(
                  'grid h-[62px] min-w-0 content-center rounded-[10px] border text-[13px] leading-[18px] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  date === day
                    ? 'border-primary bg-primary text-primary-foreground'
                    : open
                      ? 'border-slate-400 bg-card hover:border-primary'
                      : 'border-dashed border-slate-300 text-muted-foreground line-through',
                )}
              >
                <span>{label.weekday}</span>
                <b className="text-lg leading-6 font-semibold">{label.day}</b>
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <p id="search-adults">
          <span className="font-semibold">Adults</span>
          <span className="block text-sm leading-tight text-muted-foreground">
            Add children on the next page
          </span>
        </p>
        <div role="group" aria-labelledby="search-adults" className="flex items-center">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className={cn(round, 'border-slate-500')}
            aria-label="Fewer adults"
            disabled={adults <= 1}
            onClick={() => setAdults(adults - 1)}
          >
            <Minus aria-hidden />
          </Button>
          <output aria-live="polite" className="min-w-9 text-center font-semibold">
            {adults}
          </output>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className={cn(round, 'border-slate-500')}
            aria-label="More adults"
            disabled={adults >= SEARCH_ADULTS_MAX}
            onClick={() => setAdults(adults + 1)}
          >
            <Plus aria-hidden />
          </Button>
        </div>
      </div>
      <Button asChild size="lg" className="h-[54px] rounded-xl text-base font-semibold">
        <a href="#trips">See tours for {shortDay(day)}</a>
      </Button>
    </div>
  );
}
