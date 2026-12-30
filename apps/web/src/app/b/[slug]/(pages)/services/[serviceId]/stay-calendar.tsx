'use client';

import type { ComponentProps } from 'react';
import { Calendar, CalendarDayButton } from '@/components/ui/calendar';
import { addDays } from '@/lib/departures';
import { fromPickerDate, toPickerDate } from '@/lib/public-dates';
import { dayLabel, type NightStates, type StayPick } from '@/lib/public-stay';
import { cn } from '@/lib/utils';

/** A day with "1 left" under its number, as the StayWebsite board shows it. */
function NightButton({
  children,
  modifiers,
  className,
  ...props
}: ComponentProps<typeof CalendarDayButton>) {
  return (
    <CalendarDayButton
      {...props}
      modifiers={modifiers}
      aria-pressed={Boolean(modifiers['end'])}
      className={cn(
        'aspect-auto h-13 w-full min-w-0 gap-0 rounded-md bg-transparent text-base font-semibold hover:bg-accent/60',
        modifiers['taken'] && 'font-normal text-muted-foreground line-through',
        modifiers['end'] &&
          'bg-primary text-primary-foreground no-underline hover:bg-primary hover:text-primary-foreground',
        className,
      )}
    >
      {children}
      {modifiers['last'] && !modifiers['end'] && (
        <span className="text-[11px] leading-3 font-normal whitespace-nowrap">1 left</span>
      )}
    </CalendarDayButton>
  );
}

/**
 * The nights, two months at a time (one on a phone). A night is drawn from the middle of its day
 * to the middle of the next, so a guest sees they can check out on the day a taken night starts.
 */
export function StayCalendar({
  pick,
  states,
  today,
  last,
  month,
  onMonth,
  onDay,
}: {
  pick: StayPick;
  states: NightStates;
  today: string;
  /** The last day a stay may start. */
  last: string;
  /** The first month shown, by its first day. */
  month: string;
  onMonth: (month: string) => void;
  onDay: (day: string) => void;
}) {
  const { checkIn, checkOut } = pick;
  const mine = (night: string) =>
    checkIn !== null && checkOut !== null && night >= checkIn && night < checkOut;
  const taken = (night: string) => {
    const state = states.get(night);
    return state === 'TAKEN' || state === 'HELD';
  };
  const on = (test: (day: string) => boolean) => (day: Date) => test(fromPickerDate(day));
  const before = (day: string) => addDays(day, -1);
  return (
    <Calendar
      className="w-full p-0 [--night-mine:color-mix(in_oklab,var(--primary)_30%,transparent)] [--night-taken:var(--border)]"
      showOutsideDays={false}
      numberOfMonths={2}
      weekStartsOn={0}
      month={toPickerDate(month)}
      onMonthChange={(next) => onMonth(fromPickerDate(next))}
      startMonth={toPickerDate(today)}
      endMonth={toPickerDate(addDays(last, 30))}
      // A day can be picked once its night, or the one before, is known: a click before that would
      // have nothing to go by.
      disabled={[
        { before: toPickerDate(today) },
        { after: toPickerDate(addDays(last, 30)) },
        on((d) => d <= last && !states.has(d) && !states.has(before(d))),
      ]}
      onDayClick={(day, modifiers) => {
        if (!modifiers['disabled']) onDay(fromPickerDate(day));
      }}
      labels={{
        labelDayButton: (date) => {
          const day = fromPickerDate(date);
          return dayLabel(day, { state: states.get(day), pick, past: day < today });
        },
      }}
      modifiers={{
        end: on((d) => d === checkIn || d === checkOut),
        taken: on((d) => d >= today && taken(d) && !mine(d)),
        last: on((d) => states.get(d) === 'LAST' && !mine(d)),
        mineAfter: on(mine),
        mineBefore: on((d) => mine(before(d))),
        takenAfter: on((d) => d >= today && taken(d) && !mine(d)),
        takenBefore: on((d) => before(d) >= today && taken(before(d)) && !mine(before(d))),
      }}
      modifiersClassNames={{
        mineAfter: '[--night-after:var(--night-mine)]',
        mineBefore: '[--night-before:var(--night-mine)]',
        takenAfter: '[--night-after:var(--night-taken)]',
        takenBefore: '[--night-before:var(--night-taken)]',
      }}
      classNames={{
        root: 'w-full',
        months: 'relative flex min-w-0 flex-col gap-6 sm:flex-row',
        // One month on a phone: the second comes with "next month".
        month: 'flex w-full min-w-0 flex-col gap-3 max-sm:nth-[n+3]:hidden',
        today: '',
        day: 'group/day relative h-13 w-full min-w-0 flex-1 bg-[linear-gradient(90deg,var(--night-before,transparent)_50%,var(--night-after,transparent)_50%)] p-0 text-center select-none',
        week: 'mt-1 flex w-full',
      }}
      components={{ DayButton: NightButton }}
    />
  );
}
