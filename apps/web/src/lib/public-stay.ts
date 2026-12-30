import {
  AMENITY_GROUPS,
  localDateSchema,
  minuteToTimeInput,
  nightsBetween,
  type ListingDetails,
  type PublicStay,
  type PublicStayNight,
} from '@agova/validation';
import {
  priceStay,
  STAY_ONLINE_NIGHTS_MAX,
  stayNights,
  type StayPriceResult,
} from '@agova/booking';
import { bedroomsSummary, shortMoney } from './accommodation';
import { formatLocalDate } from './departures';
import { nightName } from './stay-booking';

// Guests booking a room or a house by the night (ADR-0022; boards StayWebsite, HouseWebsite and
// StayBookWebsite): the choices, kept in the page's address, which days can be picked, and the
// pages' lines. The API checks and prices everything again.

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What the guest picked; the check-out is null until both days are. */
export interface StayPick {
  checkIn: string | null;
  checkOut: string | null;
  adults: number;
  children: number;
}
export type CompleteStayPick = StayPick & { checkIn: string; checkOut: string };

export function isCompleteStay(pick: StayPick): pick is CompleteStayPick {
  return pick.checkIn !== null && pick.checkOut !== null;
}

export const isHouse = (stay: Pick<PublicStay, 'details'>) => stay.details.placeType === 'HOUSE';

/** "house", "cottage" or "room", for "Book this room". */
export const stayNoun = ({ details }: Pick<PublicStay, 'details'>) =>
  ({ HOUSE: 'house', COTTAGE: 'cottage', ROOM: 'room' })[details.placeType];

/**
 * The choices in a page's address. Nights that cannot be booked (passed, too far ahead, too short
 * or too long) are not picked.
 */
export function readStayPick(
  query: Record<string, string | string[] | undefined>,
  stay: Pick<PublicStay, 'guestsPerRoom' | 'minNights'>,
  today: string,
  last: string,
): StayPick {
  const date = (key: string) => {
    const parsed = localDateSchema.safeParse(query[key]);
    return parsed.success ? parsed.data : null;
  };
  const whole = (key: string, fallback: number, min: number) => {
    const value = query[key];
    return typeof value === 'string' && /^\d{1,3}$/.test(value)
      ? Math.min(stay.guestsPerRoom, Math.max(min, Number(value)))
      : fallback;
  };
  const adults = whole('adults', Math.min(2, stay.guestsPerRoom), 1);
  const party = { adults, children: whole('children', 0, 0) };
  const [checkIn, checkOut] = [date('checkIn'), date('checkOut')];
  if (checkIn === null || checkIn < today || checkIn > last) {
    return { checkIn: null, checkOut: null, ...party };
  }
  const nights = checkOut === null ? 0 : nightsBetween(checkIn, checkOut);
  const fits = nights >= stay.minNights && nights <= STAY_ONLINE_NIGHTS_MAX;
  return { checkIn, checkOut: fits ? checkOut : null, ...party };
}

/** The choices as the address keeps them. */
export function stayPickQuery(pick: StayPick): string {
  return new URLSearchParams({
    ...(pick.checkIn === null ? {} : { checkIn: pick.checkIn }),
    ...(pick.checkOut === null ? {} : { checkOut: pick.checkOut }),
    adults: String(pick.adults),
    children: String(pick.children),
  }).toString();
}

export type NightStates = ReadonlyMap<string, PublicStayNight['state']>;

/** Whether the night can be part of a new stay; one not loaded is left to the API. */
const canSleep = (states: NightStates, night: string) => {
  const state = states.get(night);
  return state === undefined || state === 'FREE' || state === 'LAST';
};

/** The first of the stay's nights that is not free, or null. */
export function nightInTheWay(
  states: NightStates,
  { checkIn, checkOut }: Pick<CompleteStayPick, 'checkIn' | 'checkOut'>,
): string | null {
  return stayNights(checkIn, checkOut).find((n) => !canSleep(states, n)) ?? null;
}

const HELD_SAY = 'Someone else is booking this right now. Try again in 15 minutes.';

/**
 * A day chosen on the calendar (StayWebsite board): the check-out of the nights begun, or a new
 * check-in. What cannot be booked changes nothing, and `say` tells why.
 */
export function pickStayDay(
  pick: StayPick,
  day: string,
  states: NightStates,
  { minNights }: Pick<PublicStay, 'minNights'>,
): { pick: StayPick; say: string | null } {
  const refuse = (say: string) => ({ pick, say });
  if (pick.checkIn !== null && pick.checkOut === null && day > pick.checkIn) {
    const nights = nightsBetween(pick.checkIn, day);
    if (nights < minNights) {
      return refuse(
        `The shortest stay is ${count(minNights, 'night')}. Choose a later day to leave.`,
      );
    }
    if (nights > STAY_ONLINE_NIGHTS_MAX) {
      return refuse(
        `You can book up to ${STAY_ONLINE_NIGHTS_MAX} nights here. For a longer stay, contact us.`,
      );
    }
    const blocked = nightInTheWay(states, { checkIn: pick.checkIn, checkOut: day });
    if (blocked !== null) {
      return refuse(
        states.get(blocked) === 'HELD'
          ? HELD_SAY
          : 'A night in between is taken. Choose an earlier check-out, or a new check-in.',
      );
    }
    return { pick: { ...pick, checkOut: day }, say: null };
  }
  if (!canSleep(states, day)) {
    return refuse(
      states.get(day) === 'HELD'
        ? HELD_SAY
        : `The night of ${nightName(day, true)} is taken. Choose another check-in.`,
    );
  }
  return { pick: { ...pick, checkIn: day, checkOut: null }, say: null };
}

/** The line over the calendar when nothing is wrong. */
export function pickHint(pick: StayPick, { minNights }: Pick<PublicStay, 'minNights'>): string {
  const shortest = minNights > 1 ? `${minNights} nights or more` : null;
  if (pick.checkIn === null) {
    return `Choose the day you arrive.${shortest ? ` Stays are ${shortest}.` : ''}`;
  }
  if (pick.checkOut === null) {
    return `Now choose the day you leave${shortest ? `, ${shortest}` : ''}.`;
  }
  return `Choose a new day to change your nights.${shortest ? ` Stays are ${shortest}.` : ''}`;
}

/** What screen readers hear for a day: "Friday, 18 December 2026, night taken, check-out only". */
export function dayLabel(
  day: string,
  {
    state,
    pick,
    past,
  }: { state: PublicStayNight['state'] | undefined; pick: StayPick; past: boolean },
): string {
  const name = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', dateStyle: 'full' }).format(
    new Date(`${day}T00:00:00Z`),
  );
  const parts = [name];
  if (past) parts.push('past');
  else if (state === 'TAKEN') parts.push('night taken, check-out only');
  else if (state === 'HELD') parts.push('being booked right now');
  else if (state === 'LAST') parts.push('1 left');
  else if (state === 'FREE') parts.push('free');
  if (day === pick.checkIn) parts.push('check-in');
  if (day === pick.checkOut) parts.push('check-out');
  return parts.join(', ');
}

/** The stay's price with the API's own rules, for one room. */
export function pickStayPrice(stay: PublicStay, pick: CompleteStayPick): StayPriceResult {
  return priceStay(
    {
      ...stay,
      roomCount: 1,
      // Guests are not told the seasons' names.
      seasons: stay.seasons.map((s) => ({ ...s, name: '' })),
    },
    { ...pick, rooms: 1 },
    { maxNights: STAY_ONLINE_NIGHTS_MAX },
  );
}

/** Too many guests for the room, or null. */
export function tooManyGuests(
  stay: Pick<PublicStay, 'name' | 'guestsPerRoom'>,
  { adults, children }: Pick<StayPick, 'adults' | 'children'>,
): string | null {
  return adults + children <= stay.guestsPerRoom
    ? null
    : `${stay.name} sleeps up to ${stay.guestsPerRoom}. Choose fewer guests, or contact us and we will help.`;
}

/** "Entire house · sleeps up to 8", on the listing's card. */
export function publicStayLine(stay: Pick<PublicStay, 'details' | 'guestsPerRoom'>): string {
  const type = { HOUSE: 'Entire house', COTTAGE: 'Cottage', ROOM: 'Room' }[stay.details.placeType];
  return `${type} · sleeps up to ${stay.guestsPerRoom}`;
}

/** The facts under the name: sleeps, bedrooms, bathrooms, size, and when guests come and go. */
export function stayFacts(stay: PublicStay): string[] {
  const { bedrooms, bathrooms, floorArea } = stay.details;
  const facts = [`Sleeps up to ${stay.guestsPerRoom}`];
  if (!isHouse(stay)) {
    facts.push(
      stay.roomCount > 1
        ? `${count(stay.roomCount, stayNoun(stay))} like this`
        : 'Only one like this',
    );
  }
  if (bedrooms.length > 0) facts.push(bedroomsSummary(bedrooms).replace(' · ', ', '));
  if (bathrooms !== null && bathrooms > 0) facts.push(count(bathrooms, 'bathroom'));
  if (floorArea !== null) facts.push(`${floorArea} m²`);
  facts.push(
    `In from ${minuteToTimeInput(stay.checkInMinute)}, out by ${minuteToTimeInput(stay.checkOutMinute)}`,
  );
  return facts;
}

const dayMonth = (date: string) => formatLocalDate(date).replace(/^\w+, /, '');
/** Seasons named under the price; the calendar prices the rest. */
const SEASONS_SHOWN = 3;

/** "For 2 adults. One more adult is ₱500 a night. Children stay free. From 20 Dec …, ₱4,500 …". */
export function stayPriceNotes(stay: PublicStay, currency: string): string[] {
  const { adultsIncluded: included, guestsPerRoom: most, extraAdultFee: fee } = stay;
  const money = (amount: number) => shortMoney(amount, currency);
  const extra =
    fee === 0 || included >= most
      ? `For up to ${count(most, 'guest')}.`
      : most - included === 1
        ? `For ${count(included, 'adult')}. One more adult is ${money(fee)} a night.`
        : `For ${count(included, 'adult')}. Each extra adult, up to ${most} guests, is ${money(fee)} a night.`;
  return [
    `${extra} Children stay free.`,
    ...stay.seasons
      .slice(0, SEASONS_SHOWN)
      .map((s) =>
        s.firstNight === s.lastNight
          ? `The night of ${dayMonth(s.firstNight)}: ${money(s.nightlyPrice)}.`
          : `Nights of ${dayMonth(s.firstNight)} to ${dayMonth(s.lastNight)}: ${money(s.nightlyPrice)} a night.`,
      ),
    ...(stay.seasons.length > SEASONS_SHOWN
      ? ['Other dates can cost more: choose your nights to see the price.']
      : []),
  ];
}

/** The ticked amenities in their groups, then the business's own words. */
export function amenityGroups({
  amenities,
  otherAmenities,
}: Pick<ListingDetails, 'amenities' | 'otherAmenities'>): { label: string; items: string[] }[] {
  const ticked = new Set<string>(amenities);
  return [
    ...AMENITY_GROUPS.map((g) => ({
      label: g.label,
      items: g.amenities.filter(([id]) => ticked.has(id)).map(([, label]) => label as string),
    })),
    { label: 'Also', items: otherAmenities },
  ].filter((g) => g.items.length > 0);
}

/** The house rules said, as guests read them (HouseWebsite board): "No smoking". */
export function guestHouseRules(rules: ListingDetails['houseRules']): string[] {
  return [
    rules.smoking &&
      { NO: 'No smoking', OUTSIDE: 'Smoking outside only', YES: 'Smoking allowed' }[rules.smoking],
    rules.pets && { NO: 'No pets', ASK: 'Pets: ask first', YES: 'Pets welcome' }[rules.pets],
    rules.parties &&
      {
        NO: 'No parties or events',
        ASK: 'Parties and events: ask first',
        YES: 'Parties and events allowed',
      }[rules.parties],
    rules.quietHours && `Quiet from ${rules.quietHours.replace('-', ' to ')}`,
    ...rules.other.split('\n').map((line) => line.trim()),
  ].filter((line): line is string => Boolean(line));
}

/** "18 Dec" and "Friday", for the check-in and check-out in the card. */
export function dayParts(date: string): { day: string; weekday: string } {
  const at = new Date(`${date}T00:00:00Z`);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options }).format(at);
  return { day: part({ day: 'numeric', month: 'short' }), weekday: part({ weekday: 'long' }) };
}

/** What the listing beside this one says for the nights picked (StayWebsite board). */
export function otherStayLine(
  other: PublicStay,
  pick: StayPick,
  states: NightStates | null,
  currency: string,
): string {
  if (!isCompleteStay(pick)) return 'Choose your nights to see if it is free too.';
  if (states === null) return 'Checking if it is free too…';
  if (nightInTheWay(states, pick) !== null) return 'Taken on one of your nights.';
  if (tooManyGuests(other, pick)) return 'Free on your nights, but too small for your group.';
  const quote = pickStayPrice(other, pick);
  if (!quote.ok) return quote.message;
  const nights = nightsBetween(pick.checkIn, pick.checkOut);
  return `Free on your nights. ${count(nights, 'night')} come${nights === 1 ? 's' : ''} to ${shortMoney(quote.price.totalAmount, currency)}.`;
}
