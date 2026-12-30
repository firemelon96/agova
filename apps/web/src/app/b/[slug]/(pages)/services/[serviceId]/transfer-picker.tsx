'use client';

import { depositFor, priceBooking } from '@agova/booking';
import {
  departureKey,
  hasPrivateOption,
  publicDeparturesResponseSchema,
  withDepartureKind,
  type PublicDeparture,
  type PublicService,
} from '@agova/validation';
import { ArrowLeftRight, ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { apiError, apiRequest } from '@/lib/api-client';
import { partyLabel } from '@/lib/bookings';
import { addDays, arrivalTime, formatLocalDate } from '@/lib/departures';
import { cardLabel } from '@/lib/public-dates';
import {
  askedDate,
  cannotTake,
  firstTripFor,
  openingPick,
  peopleIn,
  seatPicture,
  settlePick,
  sharedPriceLine,
  takesChildren,
  takesInfants,
  timetable,
  TIMETABLE_DAYS,
  TRIPS_AHEAD,
  transferGroupQuery,
  transferPickQuery,
  wholePriceLine,
  type Seat,
  type TransferGroup,
  type TransferPick,
} from '@/lib/public-transfer';
import { formatDuration, formatMoney } from '@/lib/services';
import { LoadRefused, useLoad } from '@/lib/use-load';
import { cn } from '@/lib/utils';
import { TransferRoad } from './transfer-road';

interface Range {
  from: string;
  to: string;
}

async function loadTrips(slug: string, serviceId: string, range: Range) {
  const params = new URLSearchParams({ from: range.from, to: range.to, serviceId });
  const res = await apiRequest(
    `/api/v1/public/organizations/${encodeURIComponent(slug)}/departures?${params}`,
    'GET',
  );
  if (!res.ok) {
    if (res.status < 500) throw new LoadRefused((await apiError(res)).message);
    throw new Error('departures');
  }
  return publicDeparturesResponseSchema.parse(await res.json()).departures;
}

const display = '[font-family:var(--site-heading,var(--font-display))] tracking-tight';
const heading = cn('text-2xl font-semibold text-balance', display);
const shortDate = (date: string) => formatLocalDate(date).replace(/ \d{4}$/, '');

interface TransferPickerProps {
  slug: string;
  businessName: string;
  currency: string;
  service: PublicService;
  /** The trips already loaded, and the days they cover; null when they could not be. */
  loaded: { range: Range; trips: PublicDeparture[] } | null;
  today: string;
  /** The last day guests can book. */
  last: string;
  /** `/b/<slug>`, or the widget's. */
  home: string;
  /** The business's transfer the other way, for the swap button. */
  opposite: string | null;
  /** The hosted page, with the price beside the choices on a wide screen. */
  wide: boolean;
  /** The vehicle's photos. */
  photos: ReactNode;
  /** What the business says about the transfer. */
  about: ReactNode;
  /** Shown in place of the button when guests cannot book it here. */
  notBookable: ReactNode;
}

/**
 * A transfer's own page (boards TransferGuest and TransferGuestDesktop): the route, who is going,
 * the week's trips, shared seats or the whole vehicle, and the price, all at once. The choices
 * stay in the page's address, so coming back from the booking form finds them again.
 */
export function TransferPicker({
  slug,
  businessName,
  currency,
  service,
  loaded,
  today,
  last,
  home,
  opposite,
  wide,
  photos,
  about,
  notBookable,
}: TransferPickerProps) {
  const [query] = useState(Object.fromEntries(useSearchParams()));
  const asked = askedDate(query, today, last);
  const [trips, setTrips] = useState(loaded?.trips ?? []);
  const [ranges, setRanges] = useState<Range[]>(loaded ? [loaded.range] : []);
  const [pick, setPick] = useState<TransferPick>(() => openingPick(service, trips, query, asked));
  // Until the guest changes something, trips that load later may still hold the one asked for.
  const [opening, setOpening] = useState(pick.departure === null);
  const [from, setFrom] = useState(() => {
    if (asked !== null) return asked;
    const first = trips.find((t) => departureKey(t) === pick.departure)?.localDate ?? today;
    return first > addDays(today, TIMETABLE_DAYS - 1) ? first : today;
  });
  const [say, setSay] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const min = (a: string, b: string) => (a < b ? a : b);
  const weekEnd = min(addDays(from, TIMETABLE_DAYS - 1), last);
  const known = ranges.some((r) => r.from <= from && r.to >= weekEnd);
  const load = useLoad<true>(known ? null : `${from}|${attempt}`, async () => {
    const range = { from, to: min(addDays(from, TRIPS_AHEAD - 1), last) };
    const found = await loadTrips(slug, service.id, range);
    const all = [...new Map([...trips, ...found].map((t) => [departureKey(t), t])).values()].sort(
      (a, b) => (a.startsAt < b.startsAt ? -1 : a.startsAt > b.startsAt ? 1 : 0),
    );
    setTrips(all);
    setRanges((r) => [...r, range]);
    if (opening) setPick(openingPick(service, all, query, asked));
    return true;
  });

  const trip = trips.find((t) => departureKey(t) === pick.departure) ?? null;

  /** Keeps the choice, in the page's address too, and the timetable on its day. */
  function change(next: TransferPick, moved: PublicDeparture | null = null) {
    const chosen = trips.find((t) => departureKey(t) === next.departure) ?? null;
    setOpening(false);
    setPick(next);
    setSay(
      moved
        ? `Your trip is now ${shortDate(moved.localDate)} at ${moved.localTime}: the one before does not fit these choices.`
        : null,
    );
    if (chosen && (chosen.localDate < from || chosen.localDate > weekEnd)) {
      setFrom(chosen.localDate);
    }
    window.history.replaceState(null, '', `?${transferPickQuery(next, chosen)}`);
  }
  function regroup(changes: Partial<TransferGroup>) {
    const { departure: _, ...group } = pick;
    const settled = settlePick(service, trips, pick, { ...group, ...changes });
    change(settled.pick, settled.moved);
  }

  const people = peopleIn(pick);
  const most = Math.max(people, ...trips.map((t) => t.capacity ?? t.seatsLeft));
  const { days, rows } = timetable(service, trips, from, last, pick);
  const priceOf = (whole: boolean) =>
    priceBooking(withDepartureKind(service), {
      adults: pick.adults,
      children: pick.children,
      infants: pick.infants,
      isPrivate: whole,
    });
  const quote = priceOf(pick.whole);
  const price = quote.ok ? quote.price : null;
  const deposit = price ? depositFor(price.priceAmount, service.depositPercent) : null;
  const onRequest = service.confirmationMode === 'ON_REQUEST';
  const nothingFits =
    trip !== null || !known || rows.length === 0
      ? null
      : firstTripFor(service, trips, pick) !== null
        ? 'Choose a trip with room for your group.'
        : pick.whole
          ? 'The whole vehicle is not free on these trips. Try later days.'
          : `No seats to book online for ${people === 1 ? 'one person' : `${people} people`} on these trips. Try later days, or contact ${businessName}.`;
  const problem = quote.ok ? nothingFits : quote.message;
  const ready = trip !== null && price !== null;
  const bookHref = `${home}/book?${transferPickQuery(pick, trip)}`;
  const arrives = trip ? arrivalTime(trip.localTime, service.durationMinutes) : null;
  const who = pick.whole
    ? `Whole vehicle, ${people} ${people === 1 ? 'person' : 'people'}`
    : partyLabel(pick);

  const next = (className?: string) =>
    ready ? (
      <Button asChild size="lg" className={cn('h-12 text-base', className)}>
        <Link href={bookHref}>Add your pick-up</Link>
      </Button>
    ) : (
      <Button type="button" size="lg" className={cn('h-12 text-base', className)} disabled>
        Add your pick-up
      </Button>
    );

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8" data-testid="transfer-picker">
      <section
        aria-label="Route"
        className="-mx-4 overflow-hidden bg-[var(--site-tint,var(--color-accent))] sm:mx-0 sm:rounded-2xl"
        data-testid="route"
      >
        <div
          className={cn(
            'flex items-center gap-3 px-4 pt-5 pb-1 text-3xl leading-tight font-bold sm:px-8 sm:pt-8',
            wide && 'sm:gap-8 sm:text-4xl lg:text-5xl',
            display,
          )}
        >
          <RouteEnd label="Leaves" time={trip?.localTime ?? null} place={service.routeFrom} />
          {opposite ? (
            <Button
              asChild
              size="icon"
              className="group size-12 shrink-0 rounded-full bg-slate-900 text-white hover:bg-slate-800 sm:size-14"
            >
              <Link
                href={`${home}/services/${opposite}?${new URLSearchParams({
                  ...(trip ? { date: trip.localDate } : {}),
                  ...transferGroupQuery(pick),
                })}`}
                aria-label="Swap: travel the other way"
              >
                <ArrowLeftRight
                  aria-hidden="true"
                  className="size-6 motion-safe:transition-transform motion-safe:group-hover:rotate-180"
                />
              </Link>
            </Button>
          ) : (
            <ChevronRight aria-hidden="true" className="size-8 shrink-0 text-muted-foreground" />
          )}
          <RouteEnd label="Arrives about" time={arrives} place={service.routeTo} end />
        </div>
        <TransferRoad wide={wide} />
      </section>

      <div
        className={cn(
          'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8',
          wide && 'lg:grid-cols-[minmax(0,1fr)_21.5rem] lg:items-start lg:gap-x-12 lg:gap-y-10',
        )}
      >
        <div className={cn('grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8', wide && 'lg:gap-10')}>
          <section aria-labelledby="who-heading" className="grid gap-3">
            <h3 id="who-heading" className={heading}>
              Who is going?
            </h3>
            <div className="flex max-w-xl flex-wrap gap-2.5 sm:gap-5">
              <Counter
                label="Adults"
                hint="12 and over"
                one="adult"
                value={pick.adults}
                min={1}
                canAdd={people < most}
                onChange={(adults) => regroup({ adults })}
              />
              {takesChildren(service) && (
                <Counter
                  label="Children"
                  hint="3 to 11"
                  one="child"
                  value={pick.children}
                  min={0}
                  canAdd={people < most}
                  onChange={(children) => regroup({ children })}
                />
              )}
              {takesInfants(service) && (
                <Counter
                  label="Infants"
                  hint={
                    service.joinerEnabled && service.infantPrice === 0 ? 'Under 3, free' : 'Under 3'
                  }
                  one="infant"
                  value={pick.infants}
                  min={0}
                  canAdd={people < most}
                  onChange={(infants) => regroup({ infants })}
                />
              )}
            </div>
            {!takesChildren(service) && (
              <p className="text-sm text-muted-foreground">This transfer does not take children.</p>
            )}
          </section>

          <section
            id="availability"
            aria-labelledby="trips-heading"
            className="grid min-w-0 scroll-mt-4 grid-cols-[minmax(0,1fr)] gap-3"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 id="trips-heading" className={heading}>
                  Choose your trip
                </h3>
                <p className="text-muted-foreground" data-testid="week">
                  {shortDate(from)} to {shortDate(weekEnd)}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-12"
                  aria-label="Earlier days"
                  disabled={from <= today}
                  onClick={() => {
                    const earlier = addDays(from, -TIMETABLE_DAYS);
                    setFrom(earlier < today ? today : earlier);
                  }}
                >
                  <ChevronLeft aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-12"
                  aria-label="Later days"
                  disabled={weekEnd >= last}
                  onClick={() => setFrom(addDays(from, TIMETABLE_DAYS))}
                >
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            </div>
            {!known && load.state === 'error' ? (
              <div className="grid justify-items-start gap-2 text-sm">
                <p role="alert" className="text-destructive-text">
                  {load.message ?? 'We could not load the trips right now.'}
                </p>
                <Button type="button" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
                  Try again
                </Button>
              </div>
            ) : !known ? (
              <p className="py-6 text-sm text-muted-foreground">Loading the trips…</p>
            ) : rows.length === 0 ? (
              <p className="rounded-lg bg-muted px-4 py-6 text-sm" data-testid="no-trips">
                No trips on these days. Try later days.
              </p>
            ) : (
              <>
                {/* Days down the side on a phone, across the top on a wider screen: the same cells,
                    one time after another, flowing down columns or along rows. */}
                <div
                  role="table"
                  aria-labelledby="trips-heading"
                  data-testid="timetable"
                  style={{ '--lines': days.length + 1, '--days': days.length } as CSSProperties}
                  className="-m-1 grid auto-cols-[minmax(4rem,1fr)] grid-flow-col grid-cols-[4rem] grid-rows-[repeat(var(--lines),auto)] items-center gap-1.5 overflow-x-auto p-1 sm:grid-flow-row sm:auto-cols-auto sm:grid-cols-[4rem_repeat(var(--days),minmax(0,1fr))] sm:grid-rows-none"
                >
                  <div role="row" className="contents">
                    <span role="columnheader" className="text-sm text-muted-foreground">
                      Leaves
                    </span>
                    {days.map((day) => {
                      const { weekday, day: number, month } = cardLabel(day);
                      return (
                        <span
                          key={day}
                          role="columnheader"
                          className="text-sm leading-tight sm:text-center"
                        >
                          <span className="font-semibold sm:font-normal sm:text-muted-foreground">
                            {weekday}
                          </span>
                          <span className="block text-muted-foreground sm:text-xl sm:font-bold sm:text-foreground">
                            {number}
                            <span className="sm:sr-only"> {month}</span>
                          </span>
                        </span>
                      );
                    })}
                  </div>
                  {rows.map((row) => (
                    <div key={row.time} role="row" className="contents">
                      <span
                        role="rowheader"
                        className={cn(
                          'text-center text-xl font-bold tabular-nums sm:text-left',
                          display,
                        )}
                      >
                        {row.time}
                      </span>
                      {row.cells.map((cell) => {
                        const on = cell.trip !== null && departureKey(cell.trip) === pick.departure;
                        return (
                          <span key={cell.date} role="cell">
                            <button
                              type="button"
                              aria-label={cell.label}
                              aria-pressed={on}
                              disabled={!cell.open}
                              onClick={() =>
                                cell.trip && change({ ...pick, departure: departureKey(cell.trip) })
                              }
                              className={cn(
                                'min-h-12 w-full rounded-lg border font-semibold tabular-nums outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:min-h-15',
                                on
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : cell.open
                                    ? 'cursor-pointer border-input bg-card hover:border-primary hover:bg-accent'
                                    : 'cursor-not-allowed border-transparent bg-muted font-normal text-muted-foreground',
                              )}
                            >
                              {cell.text}
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  ))}
                </div>
                <p className="text-sm text-muted-foreground">
                  The number is how many seats are left.
                </p>
              </>
            )}
            <p role="status" className="text-sm font-medium empty:hidden" data-testid="trip-note">
              {say ?? problem}
            </p>
          </section>

          <Ways
            service={service}
            businessName={businessName}
            currency={currency}
            pick={pick}
            trip={trip}
            trips={trips}
            priceOf={(whole) => {
              const q = priceOf(whole);
              return q.ok ? formatMoney(q.price.priceAmount, currency) : null;
            }}
            onWay={(whole) => regroup({ whole })}
            onTrip={(t) => change({ ...pick, whole: true, departure: departureKey(t) })}
          />
          {photos}
        </div>

        <aside
          aria-label="Your trip"
          className={cn(
            'overflow-hidden rounded-2xl bg-slate-900 text-white [--on-ticket:color-mix(in_oklab,var(--primary)_45%,white)]',
            wide && 'lg:sticky lg:top-6 lg:col-start-2 lg:row-span-2 lg:row-start-1',
          )}
          data-testid="ticket"
        >
          <div className="grid gap-4 p-6">
            <p className="font-semibold text-[var(--on-ticket)]">
              {trip ? formatLocalDate(trip.localDate) : 'Choose a trip'}
            </p>
            <div>
              <TicketStop time={trip?.localTime ?? null} place={service.routeFrom} line>
                Picked up at your hotel or address
              </TicketStop>
              <TicketStop time={arrives} place={service.routeTo}>
                About {formatDuration(service.durationMinutes)}
              </TicketStop>
            </div>
          </div>
          <div className="relative mx-3 border-t-2 border-dashed border-slate-400" aria-hidden>
            <span className="absolute -top-3 -left-6 size-6 rounded-full bg-background" />
            <span className="absolute -top-3 -right-6 size-6 rounded-full bg-background" />
          </div>
          <div className="grid gap-2.5 p-6">
            {price && (
              <>
                <TicketRow label={who} amount={formatMoney(price.priceAmount, currency)} />
                {price.lines
                  .filter((l) => l.kind === 'FEE' && l.collection === 'PAY_ON_DAY')
                  .map((l, i) => (
                    <TicketRow key={i} label={l.label} amount={formatMoney(l.amount, currency)} />
                  ))}
                {price.payOnDayAmount > 0 && deposit !== null && (
                  <TicketRow label="Total" amount={formatMoney(price.totalAmount, currency)} />
                )}
                {deposit !== null && (
                  <TicketRow
                    label="Pay on the day"
                    amount={formatMoney(price.totalAmount - deposit, currency)}
                  />
                )}
                <p className="mb-1 flex items-baseline justify-between gap-4">
                  <span className="font-semibold">
                    {deposit === null
                      ? 'Pay on the day'
                      : `${onRequest ? 'Pay once approved' : 'Pay now'} (${service.depositPercent}%)`}
                  </span>
                  <span
                    className={cn('text-3xl font-bold tabular-nums', display)}
                    data-testid="pay-now"
                  >
                    {formatMoney(deposit ?? price.totalAmount, currency)}
                  </span>
                </p>
              </>
            )}
            {notBookable ?? (
              <>
                {next('w-full')}
                <p className="text-sm text-slate-300">
                  {onRequest
                    ? `Next: where to pick you up, then your request. You pay nothing until ${businessName} says yes.`
                    : deposit === null
                      ? 'Next: where to pick you up. You pay nothing now.'
                      : 'Next: where to pick you up, then the deposit.'}
                </p>
              </>
            )}
          </div>
        </aside>

        <div className={cn('min-w-0', wide && 'lg:col-start-1')}>{about}</div>
      </div>

      {notBookable === null && (
        <div
          className={cn(
            'sticky bottom-0 z-10 -mx-4 flex items-center justify-between gap-3 border-t bg-background px-4 py-2.5 sm:-mx-6 sm:px-6',
            wide && 'lg:hidden',
          )}
          data-testid="trip-bar"
        >
          <p className="min-w-0 leading-tight">
            <span className="block font-semibold tabular-nums" data-testid="total">
              {price ? formatMoney(price.totalAmount, currency) : '–'}
            </span>
            <span className="text-sm text-muted-foreground">
              {trip ? `${shortDate(trip.localDate)}, ${trip.localTime}` : 'Choose a trip'}
            </span>
          </p>
          {next()}
        </div>
      )}
    </div>
  );
}

function RouteEnd({
  label,
  time,
  place,
  end = false,
}: {
  label: string;
  time: string | null;
  place: string | null;
  end?: boolean;
}) {
  return (
    <p className={cn('min-w-0 flex-1 basis-0 break-words', end && 'text-right')}>
      <span className="block font-sans text-sm leading-6 font-normal tracking-normal text-foreground/75 sm:text-base">
        {label} <span className="font-semibold tabular-nums">{time ?? '–'}</span>
      </span>
      {place}
    </p>
  );
}

function Counter({
  label,
  hint,
  one,
  value,
  min,
  canAdd,
  onChange,
}: {
  label: string;
  hint: string;
  one: string;
  value: number;
  min: number;
  canAdd: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div role="group" aria-label={label} className="min-w-24 flex-1 basis-0">
      <p className="font-semibold">{label}</p>
      <p className="mb-1.5 text-sm text-muted-foreground">{hint}</p>
      <div className="flex h-12 items-center justify-between rounded-lg border border-input bg-card">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-full w-10 sm:w-11"
          aria-label={`One fewer ${one}`}
          disabled={value <= min}
          onClick={() => onChange(value - 1)}
        >
          <Minus aria-hidden="true" />
        </Button>
        <output aria-live="polite" aria-label={label} className="font-semibold tabular-nums">
          {value}
        </output>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-full w-10 sm:w-11"
          aria-label={`One more ${one}`}
          disabled={!canAdd}
          onClick={() => onChange(value + 1)}
        >
          <Plus aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

/** Shared seats or the whole vehicle, each with its seats and price. */
function Ways({
  service,
  businessName,
  currency,
  pick,
  trip,
  trips,
  priceOf,
  onWay,
  onTrip,
}: {
  service: PublicService;
  businessName: string;
  currency: string;
  pick: TransferPick;
  trip: PublicDeparture | null;
  trips: readonly PublicDeparture[];
  priceOf: (whole: boolean) => string | null;
  onWay: (whole: boolean) => void;
  onTrip: (trip: PublicDeparture) => void;
}) {
  const hasWhole = hasPrivateOption(service);
  const both = service.joinerEnabled && hasWhole;
  const asWhole = { ...pick, whole: true };
  const wholeFree = trip === null || cannotTake(service, trip, asWhole) === null;
  // Booked online only with a deposit (ADR-0014 decision 6); otherwise with the business.
  const wholeOnline = service.depositPercent !== null && service.confirmationMode === 'INSTANT';
  const other =
    wholeOnline && !wholeFree
      ? firstTripFor(service, trips, asWhole, trip?.startsAt ?? null)
      : null;
  const people = peopleIn(pick);
  return (
    <section aria-labelledby="ways-heading" className="grid gap-4">
      <h3 id="ways-heading" className={heading}>
        {both
          ? 'Share the ride, or take it all'
          : service.joinerEnabled
            ? 'Your seats'
            : 'The whole vehicle is yours'}
      </h3>
      <div className="grid gap-4 sm:grid-cols-2">
        {service.joinerEnabled && (
          <Way
            title="Shared seats"
            price={priceOf(false)}
            text={`${sharedPriceLine(service, currency)}. You ride with others.`}
            picture={seatPicture(trip, people)}
            checked={!pick.whole}
            choice={both}
            onChoose={() => onWay(false)}
          />
        )}
        {hasWhole && (
          <Way
            title="Whole vehicle"
            price={priceOf(true)}
            text={`${wholePriceLine(service, currency)}. Only your group rides.`}
            picture={seatPicture(trip, wholeFree ? (trip?.seatsLeft ?? 0) : 0)}
            checked={pick.whole}
            choice={both}
            disabled={!wholeOnline || !wholeFree}
            onChoose={() => onWay(true)}
          >
            {!wholeOnline ? (
              <p className="text-sm font-medium">Contact {businessName} to book it.</p>
            ) : (
              !wholeFree && (
                <>
                  <p className="text-sm font-medium text-destructive-text">
                    {trip?.privateAvailable
                      ? 'This vehicle is too small for your group.'
                      : 'Other guests are already on this trip.'}
                  </p>
                  {other && (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-12 w-full text-base"
                      onClick={() => onTrip(other)}
                    >
                      Use {shortDate(other.localDate)} at {other.localTime}
                    </Button>
                  )}
                </>
              )
            )}
          </Way>
        )}
      </div>
    </section>
  );
}

function Way({
  title,
  price,
  text,
  picture,
  checked,
  choice,
  disabled = false,
  onChoose,
  children,
}: {
  title: string;
  price: string | null;
  text: string;
  picture: ReturnType<typeof seatPicture>;
  checked: boolean;
  /** Offered beside the other way: a radio button. */
  choice: boolean;
  disabled?: boolean;
  onChoose: () => void;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col rounded-xl border-2 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50',
        checked ? 'border-primary bg-[var(--site-tint,var(--color-accent))]/40' : 'bg-card',
      )}
    >
      <label className={cn('grid flex-1 content-start gap-3 p-4', !disabled && 'cursor-pointer')}>
        {choice && (
          <input
            type="radio"
            name="way"
            className="sr-only"
            checked={checked}
            disabled={disabled}
            onChange={onChoose}
          />
        )}
        {picture && <SeatPicture {...picture} />}
        <span
          className={cn(
            'flex flex-wrap items-baseline justify-between gap-x-3 text-xl font-bold',
            display,
          )}
        >
          <span>{title}</span>
          {price && <span className="tabular-nums">{price}</span>}
        </span>
        <span className="text-sm text-muted-foreground">{text}</span>
      </label>
      {children && <div className="grid gap-2.5 px-4 pb-4">{children}</div>}
    </div>
  );
}

const SEAT: Record<Seat, string> = {
  taken: 'border-slate-400 bg-slate-400',
  yours: 'border-primary bg-primary',
  free: 'border-slate-500 bg-white',
};

/** The vehicle from above, three seats across: how many are taken, not which. */
function SeatPicture({ seats, label }: { seats: Seat[]; label: string }) {
  const small = seats.length > 15;
  return (
    <span
      role="img"
      aria-label={label}
      className="flex h-23 max-w-full items-center justify-self-start rounded-l-xl rounded-r-[1.9rem] border-2 border-slate-900 bg-white py-2 pr-4 pl-2.5"
    >
      <span
        className={cn(
          'grid grid-flow-col grid-rows-3 gap-y-1.5',
          small ? 'auto-cols-[0.875rem] gap-x-1' : 'auto-cols-[1.6rem] gap-x-2',
        )}
      >
        {seats.map((seat, i) => (
          <span key={i} className={cn('h-4.5 rounded-[5px] border-[1.5px]', SEAT[seat])} />
        ))}
      </span>
      <span className="ml-2.5 self-stretch border-l-2 border-slate-900 pl-2">
        <span className="block h-5 w-3.5 rounded-[5px] bg-slate-900" />
      </span>
    </span>
  );
}

function TicketStop({
  time,
  place,
  line = false,
  children,
}: {
  time: string | null;
  place: string | null;
  /** The dashed line down to the next stop. */
  line?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex gap-3">
      <span className={cn('w-14 shrink-0 text-xl leading-7 font-bold tabular-nums', display)}>
        {time ?? '–'}
      </span>
      <span aria-hidden="true" className="flex w-4 shrink-0 flex-col items-center pt-1.5">
        <span
          className={cn(
            'size-4 shrink-0 rounded-full border-4 border-[var(--on-ticket)]',
            !line && 'bg-[var(--on-ticket)]',
          )}
        />
        {line && <span className="my-1 w-0 flex-1 border-l-[3px] border-dashed border-slate-400" />}
      </span>
      <p className={cn('min-w-0', line && 'pb-4')}>
        <span className={cn('block text-xl leading-7 font-bold break-words', display)}>
          {place}
        </span>
        <span className="text-sm text-slate-300">{children}</span>
      </p>
    </div>
  );
}

function TicketRow({ label, amount }: { label: string; amount: string }) {
  return (
    <p className="flex justify-between gap-4">
      <span className="min-w-0 break-words text-slate-300">{label}</span>
      <span className="shrink-0 tabular-nums">{amount}</span>
    </p>
  );
}
