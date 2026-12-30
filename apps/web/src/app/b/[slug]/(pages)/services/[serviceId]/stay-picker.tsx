'use client';

import { depositFor, stayNights } from '@agova/booking';
import {
  GUESTS_PER_ROOM_MAX,
  minuteToTimeInput,
  nightsBetween,
  publicStayNightsResponseSchema,
  PUBLIC_STAY_NIGHTS_MAX,
  type PublicStay,
} from '@agova/validation';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { shortMoney } from '@/lib/accommodation';
import { apiError, apiRequest } from '@/lib/api-client';
import { addDays } from '@/lib/departures';
import {
  dayParts,
  isCompleteStay,
  nightInTheWay,
  otherStayLine,
  pickHint,
  pickStayDay,
  pickStayPrice,
  readStayPick,
  stayNoun,
  stayPickQuery,
  tooManyGuests,
  type NightStates,
  type StayPick,
} from '@/lib/public-stay';
import { formatMoney } from '@/lib/services';
import { groupedRows, nightsLabel } from '@/lib/stay-booking';
import { LoadRefused, useLoad } from '@/lib/use-load';
import { cn } from '@/lib/utils';
import { StayCalendar } from './stay-calendar';
import { Stepper } from './stepper';

const firstOfMonth = (date: string) => `${date.slice(0, 7)}-01`;

/** A listing's nights from `from`, as many as the API answers at once. */
async function loadNights(slug: string, serviceId: string, from: string): Promise<NightStates> {
  const params = new URLSearchParams({ from, to: addDays(from, PUBLIC_STAY_NIGHTS_MAX - 1) });
  const res = await apiRequest(
    `/api/v1/public/organizations/${encodeURIComponent(slug)}/accommodation/${encodeURIComponent(serviceId)}/nights?${params}`,
    'GET',
  );
  if (!res.ok) {
    if (res.status < 500) throw new LoadRefused((await apiError(res)).message);
    throw new Error('nights');
  }
  const { nights } = publicStayNightsResponseSchema.parse(await res.json());
  return new Map(nights.map((n) => [n.night, n.state]));
}

interface StayPickerProps {
  slug: string;
  businessName: string;
  currency: string;
  stay: PublicStay;
  /** Another listing guests can book, shown under the nights on the hosted page. */
  other: PublicStay | null;
  today: string;
  /** The last day a stay may start. */
  last: string;
  /** `/b/<slug>`, or the widget's. */
  home: string;
  wide: boolean;
}

/**
 * Which nights and who (boards StayWebsite and StayPhone): the calendar, then the nights picked
 * with the guests and the price, from the API's own rules. The choices stay in the page's address,
 * so coming back from the booking form finds them again.
 */
export function StayPicker({
  slug,
  businessName,
  currency,
  stay,
  other,
  today,
  last,
  home,
  wide,
}: StayPickerProps) {
  const query = useSearchParams();
  const [pick, setPick] = useState(() =>
    readStayPick(Object.fromEntries(query), stay, today, last),
  );
  const [say, setSay] = useState<string | null>(null);
  const [month, setMonth] = useState(() => firstOfMonth(pick.checkIn ?? today));
  const [attempt, setAttempt] = useState(0);
  const [states, setStates] = useState<NightStates>(new Map());

  // The month before too: nights begun there may end in the months shown.
  const monthBefore = firstOfMonth(addDays(month, -1));
  const from = monthBefore > today ? monthBefore : today;
  const load = useLoad<true>(`${from}|${attempt}`, async () => {
    const nights = await loadNights(slug, stay.id, from);
    setStates((known) => new Map([...known, ...nights]));
    return true;
  });

  function change(next: StayPick) {
    setPick(next);
    window.history.replaceState(null, '', `?${stayPickQuery(next)}`);
  }

  const complete = isCompleteStay(pick);
  const blocked = complete ? nightInTheWay(states, pick) : null;
  const tooMany = tooManyGuests(stay, pick);
  const quote = complete && !tooMany ? pickStayPrice(stay, pick) : null;
  const deposit = quote?.ok ? depositFor(quote.price.priceAmount, stay.depositPercent) : null;
  const problem =
    say ??
    (blocked !== null
      ? 'One of your nights has just been taken. Choose new ones.'
      : quote && !quote.ok
        ? quote.message
        : null);
  // Known already, or as far as the API says: other months may still be loading.
  const known =
    load.state === 'ok' ||
    (complete && stayNights(pick.checkIn, pick.checkOut).every((n) => states.has(n)));
  const ready = complete && blocked === null && known && quote?.ok === true;
  const ends = [
    {
      label: 'Check in',
      date: pick.checkIn,
      time: `from ${minuteToTimeInput(stay.checkInMinute)}`,
    },
    {
      label: 'Check out',
      date: pick.checkOut,
      time: `by ${minuteToTimeInput(stay.checkOutMinute)}`,
    },
  ];

  return (
    <div
      className={cn(
        'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6',
        wide && 'lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:items-start lg:gap-x-10',
      )}
      data-testid="stay-picker"
    >
      <section
        id="nights"
        aria-labelledby="nights-heading"
        className="grid min-w-0 scroll-mt-4 gap-4"
      >
        <div className="grid gap-1">
          <h3
            id="nights-heading"
            className={cn('text-xl font-semibold tracking-tight', wide && 'lg:text-2xl')}
          >
            Which nights?
          </h3>
          <p
            role="status"
            className={cn('text-sm', problem ? 'text-destructive-text' : 'text-muted-foreground')}
            data-testid="nights-hint"
          >
            {problem ?? pickHint(pick, stay)}
          </p>
        </div>
        <StayCalendar
          pick={pick}
          states={states}
          today={today}
          last={last}
          month={month}
          onMonth={setMonth}
          onDay={(day) => {
            const checkingOut =
              pick.checkIn !== null && pick.checkOut === null && day > pick.checkIn;
            if (day > last && !checkingOut) {
              setSay('This day is too far ahead to book. Choose an earlier check-in.');
              return;
            }
            const next = pickStayDay(pick, day, states, stay);
            setSay(next.say);
            change(next.pick);
          }}
        />
        {load.state === 'error' && (
          <div className="grid justify-items-start gap-2 text-sm">
            <p role="alert" className="text-destructive-text">
              {load.message ?? 'We could not check which nights are free.'}
            </p>
            <Button type="button" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </div>
        )}
        <p className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-2">
            <span aria-hidden="true" className="h-3.5 w-7 bg-primary/30" />
            Your nights
          </span>
          <span className="inline-flex items-center gap-2">
            <span aria-hidden="true" className="h-3.5 w-7 bg-border" />
            Taken
          </span>
          <span>You can check out on the day a taken night starts.</span>
        </p>
      </section>

      <section
        aria-label="Your stay"
        className="grid gap-4 rounded-xl border bg-card p-5 text-card-foreground lg:sticky lg:top-4"
      >
        <div className="grid grid-cols-2 gap-3">
          {ends.map(({ label, date, time }, i) => (
            <div key={label} className={cn('grid text-sm', i === 1 && 'text-right')}>
              <span className="text-muted-foreground">{label}</span>
              <span className="text-2xl font-semibold tracking-tight" data-testid={`stay-end-${i}`}>
                {date ? dayParts(date).day : '–'}
              </span>
              <span>{date ? dayParts(date).weekday : 'Choose a day'}</span>
              <span className="text-muted-foreground">{time}</span>
            </div>
          ))}
        </div>
        <p className="border-y py-3 text-sm font-semibold" data-testid="stay-nights">
          {complete ? nightsLabel(nightsBetween(pick.checkIn, pick.checkOut)) : 'How many nights?'}
        </p>
        <Stepper
          label="Adults"
          hint="12 and up"
          value={pick.adults}
          min={1}
          max={GUESTS_PER_ROOM_MAX}
          onChange={(adults) => change({ ...pick, adults })}
          testId="stay-adults"
        />
        <Stepper
          label="Children"
          hint="2 to 11, free. Don’t count infants under 2."
          value={pick.children}
          min={0}
          max={GUESTS_PER_ROOM_MAX}
          onChange={(children) => change({ ...pick, children })}
          testId="stay-children"
        />
        {tooMany && (
          <p
            role="alert"
            className="rounded-lg border border-warning/60 bg-warning-subtle px-3 py-2.5 text-sm break-words text-warning-text"
          >
            {tooMany}
          </p>
        )}
        <div className="grid gap-2 border-t pt-4 text-sm">
          {quote?.ok ? (
            <>
              {groupedRows(quote.price.lines, currency).map((row, i) => (
                <p key={i} className="flex justify-between gap-3 text-muted-foreground">
                  <span>{row.label}</span>
                  <span className="tabular-nums">{shortMoney(row.amount, currency)}</span>
                </p>
              ))}
              <p className="text-3xl font-bold tracking-tight tabular-nums" data-testid="total">
                {formatMoney(quote.price.totalAmount, currency)}
              </p>
              <p className="text-muted-foreground" data-testid="deposit-now">
                {deposit === null
                  ? `Nothing to pay now: you pay ${businessName} at check-in.`
                  : `${formatMoney(deposit, currency)} deposit now, the rest at check-in`}
              </p>
            </>
          ) : (
            <p className="text-muted-foreground">The price shows here</p>
          )}
        </div>
        {ready ? (
          <Button asChild size="lg" className="w-full">
            <Link href={`${home}/book?stay=${stay.id}&${stayPickQuery(pick)}`}>
              Book this {stayNoun(stay)}
            </Link>
          </Button>
        ) : (
          <Button type="button" size="lg" className="w-full" disabled>
            Book this {stayNoun(stay)}
          </Button>
        )}
      </section>

      {wide && other && (
        <OtherStay slug={slug} home={home} currency={currency} stay={other} pick={pick} />
      )}
    </div>
  );
}

/** Another place to stay, and whether it is free on the nights picked (StayWebsite board). */
function OtherStay({
  slug,
  home,
  currency,
  stay,
  pick,
}: {
  slug: string;
  home: string;
  currency: string;
  stay: PublicStay;
  pick: StayPick;
}) {
  const nights = useLoad<NightStates>(isCompleteStay(pick) ? pick.checkIn : null, () =>
    loadNights(slug, stay.id, pick.checkIn ?? ''),
  );
  return (
    <section
      aria-label="Another place to stay"
      className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-[var(--site-tint,var(--color-muted))] p-5 lg:col-span-2"
      data-testid="other-stay"
    >
      <div className="grid min-w-0 gap-1">
        <h3 className="text-lg font-semibold break-words">{stay.name}</h3>
        <p className="text-sm">
          {nights.state === 'error'
            ? 'See if it is free on your nights.'
            : otherStayLine(stay, pick, nights.state === 'ok' ? nights.data : null, currency)}
        </p>
      </div>
      <Button asChild variant="outline">
        <Link href={`${home}/services/${stay.id}?${stayPickQuery(pick)}`}>See this one</Link>
      </Button>
    </section>
  );
}
