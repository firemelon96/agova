'use client';

import { PUBLIC_DEPARTURE_RANGE_MAX_DAYS, publicDeparturesResponseSchema } from '@agova/validation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
  type RefObject,
  useRef,
} from 'react';
import { apiRequest } from '@/lib/api-client';
import { addDays } from '@/lib/departures';
import {
  knownSeats,
  nextFreeDay,
  STRIP_DAYS,
  suggestedDay,
  tripOnDay,
  type KnownSeats,
  type SearchTrip,
  type TripDays,
  type TripOnDay,
} from '@/lib/website-home';

export interface TripResult {
  trip: SearchTrip;
  /** Null until the seats are known. */
  onDay: TripOnDay | null;
  /** The next day the group can book it, among the days known. */
  next: string | null;
}

interface TripSearchState {
  days: readonly TripDays[];
  today: string;
  last: string;
  day: string;
  /** Chooses a day, and shows it in the strip. */
  pickDay: (day: string) => void;
  /** The first day the strip shows. */
  from: string;
  setFrom: (day: string) => void;
  adults: number;
  setAdults: (adults: number) => void;
  /** Every trip, those free for the group first. */
  results: TripResult[];
  /** The trips free that day; null until the seats are known. */
  freeCount: number | null;
  failed: boolean;
  retry: () => void;
  /** The search card, which the bar on phones watches. */
  card: RefObject<HTMLDivElement | null>;
}

const TripSearchContext = createContext<TripSearchState | null>(null);

export function useTripSearch(): TripSearchState {
  const state = useContext(TripSearchContext);
  if (!state) throw new Error('useTripSearch needs a TripSearchProvider');
  return state;
}

/**
 * The day and group chosen on the website's home, shared by the search card, the list of trips and
 * the bar on phones (board "Business website home, built to be found"). The trips come with the
 * page; only their seats load after, for the chosen day and the weeks after it.
 */
export function TripSearchProvider({
  slug,
  trips,
  days,
  today,
  last,
  children,
}: {
  slug: string;
  /** In the order to list them. */
  trips: readonly SearchTrip[];
  /** When the trips that can be booked online run. */
  days: readonly TripDays[];
  /** Today and the last day open for booking, in the business's timezone. */
  today: string;
  last: string;
  children: ReactNode;
}) {
  const [day, setDay] = useState(() => suggestedDay(days, today));
  const [from, setFrom] = useState(() => (day > addDays(today, STRIP_DAYS - 1) ? day : today));
  const [adults, setAdults] = useState(2);
  const [known, setKnown] = useState<KnownSeats | null>(null);
  /** The day whose seats could not be loaded. */
  const [failedDay, setFailedDay] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);

  const covered = known !== null && day >= known.from && day <= known.to;
  const failed = !covered && failedDay === day;

  useEffect(() => {
    if (covered || failed) return;
    const abort = new AbortController();
    const end = addDays(day, PUBLIC_DEPARTURE_RANGE_MAX_DAYS - 1);
    const asked = { from: day, to: end < last ? end : last };
    async function load() {
      try {
        const res = await apiRequest(
          `/api/v1/public/organizations/${encodeURIComponent(slug)}/departures?${new URLSearchParams(asked)}`,
          'GET',
        );
        if (!res.ok) throw new Error(`Seats: ${res.status}`);
        const answer = publicDeparturesResponseSchema.parse(await res.json());
        if (!abort.signal.aborted) setKnown(knownSeats(asked, answer));
      } catch {
        if (!abort.signal.aborted) setFailedDay(day);
      }
    }
    void load();
    return () => abort.abort();
  }, [slug, day, last, covered, failed]);

  const pickDay = useCallback((next: string) => {
    setDay(next);
    setFailedDay(null);
    setFrom((shown) => (next < shown || next > addDays(shown, STRIP_DAYS - 1) ? next : shown));
  }, []);

  const results = useMemo(() => {
    const all = trips.map((trip): TripResult => {
      if (!known || !covered) return { trip, onDay: null, next: null };
      const onDay = tripOnDay(trip, known, day, adults);
      return { trip, onDay, next: onDay.free ? null : nextFreeDay(trip, known, day, adults) };
    });
    // Free ones first; otherwise as listed (sorting keeps the order of equals).
    return all.sort((a, b) => Number(b.onDay?.free ?? false) - Number(a.onDay?.free ?? false));
  }, [trips, known, covered, day, adults]);

  return (
    <TripSearchContext.Provider
      value={{
        days,
        today,
        last,
        day,
        pickDay,
        from,
        setFrom,
        adults,
        setAdults,
        results,
        freeCount: covered ? results.filter((r) => r.onDay?.free).length : null,
        failed,
        retry: () => setFailedDay(null),
        card,
      }}
    >
      {children}
    </TripSearchContext.Provider>
  );
}
