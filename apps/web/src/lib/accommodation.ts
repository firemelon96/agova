import {
  AMENITY_GROUPS,
  BED_LABELS,
  parseMoneyInput,
  seasonNights,
  type AccommodationSettings,
  type Bedroom,
  type HouseRoom,
  type Service,
  type ListingDetails,
  type ServiceSeason,
} from '@agova/validation';
import { addDays, formatLocalDate } from './departures';
import { guestsLabel, roomsLabel } from './service-list';
import { formatMoney } from './services';

// What the accommodation form and page say (ADR-0022; NewStay, StayService, HouseService and
// StaySeason boards).

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** "₱4,500", or "₱4,500.50" when there are centavos. */
export function shortMoney(minor: number, currency: string): string {
  return formatMoney(minor, currency).replace(/\.00$/, '');
}

export const PLACE_TYPE_OPTIONS = [
  { value: 'HOUSE', label: 'Entire house', hint: 'The group has the whole place to itself.' },
  { value: 'COTTAGE', label: 'Cottage', hint: 'A separate small building.' },
  { value: 'ROOM', label: 'Room', hint: 'A room in a building with other guests.' },
] as const;

export const SMOKING_OPTIONS = [
  { value: 'NO', label: 'Not allowed' },
  { value: 'OUTSIDE', label: 'Outside only' },
  { value: 'YES', label: 'Allowed' },
] as const;
export const ASK_OPTIONS = [
  { value: 'NO', label: 'Not allowed' },
  { value: 'ASK', label: 'Ask first' },
  { value: 'YES', label: 'Allowed' },
] as const;
export const QUIET_HOURS_OPTIONS = [
  { value: 'NONE', label: 'None' },
  { value: '21:00-06:00', label: '21:00 – 06:00' },
  { value: '22:00-06:00', label: '22:00 – 06:00' },
  { value: '22:00-07:00', label: '22:00 – 07:00' },
  { value: '23:00-07:00', label: '23:00 – 07:00' },
] as const;

/** "1 bunk bed and 2 single beds · own bathroom". */
export function bedroomLine(bedroom: Bedroom): string {
  const beds = bedroom.beds.map((b) => count(b.count, BED_LABELS[b.type]));
  const last = beds.at(-1) ?? '';
  const list = beds.length > 1 ? `${beds.slice(0, -1).join(', ')} and ${last}` : last;
  return bedroom.ownBathroom ? `${list} · own bathroom` : list;
}

/** "3 bedrooms · 5 beds". */
export function bedroomsSummary(bedrooms: readonly Bedroom[]): string {
  if (bedrooms.length === 0) return 'None added yet.';
  const beds = bedrooms.reduce((sum, r) => sum + r.beds.reduce((s, b) => s + b.count, 0), 0);
  return `${count(bedrooms.length, 'bedroom')} · ${count(beds, 'bed')}`;
}

/** The ticked amenities in the lists' order, then the business's own. */
export function amenityLabels(
  details: Pick<ListingDetails, 'amenities' | 'otherAmenities'>,
): string[] {
  const ticked = new Set<string>(details.amenities);
  return [
    ...AMENITY_GROUPS.flatMap((g) =>
      g.amenities.filter(([id]) => ticked.has(id)).map(([, label]) => label),
    ),
    ...details.otherAmenities,
  ];
}

/** The house rules said, "Pets: Ask first", in the form's order. */
export function houseRuleLines(rules: ListingDetails['houseRules']): string[] {
  const label = (options: readonly { value: string; label: string }[], value: string) =>
    options.find((o) => o.value === value)?.label ?? value;
  return [
    rules.smoking && `Smoking: ${label(SMOKING_OPTIONS, rules.smoking)}`,
    rules.pets && `Pets: ${label(ASK_OPTIONS, rules.pets)}`,
    rules.parties && `Parties and events: ${label(ASK_OPTIONS, rules.parties)}`,
    rules.quietHours && `Quiet hours: ${label(QUIET_HOURS_OPTIONS, rules.quietHours)}`,
    ...rules.other.split('\n'),
  ].filter((line): line is string => Boolean(line));
}

/** The line under the name: "2 rooms, booked by the night." or "Entire house · 3 bedrooms · …". */
export function accommodationSummary(a: AccommodationSettings): string {
  if (a.details.placeType !== 'HOUSE') return `${roomsLabel(a)}, booked by the night.`;
  return [
    'Entire house',
    a.details.bedrooms.length > 0 && count(a.details.bedrooms.length, 'bedroom'),
    guestsLabel(a),
  ]
    .filter(Boolean)
    .join(' · ')
    .concat('.', a.houseRooms.length > 0 ? ' Rented whole, or by the room.' : '');
}

/** "2 rooms · up to 3 guests each", a house's room in its list; and its status until published. */
export function houseRoomLine(
  room: Pick<HouseRoom, 'roomCount' | 'guestsPerRoom' | 'status'>,
): string {
  return [
    count(room.roomCount, 'room'),
    `${guestsLabel(room)}${room.roomCount > 1 ? ' each' : ''}`,
    room.status === 'DRAFT' && 'draft',
    room.status === 'ARCHIVED' && 'archived',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The listings that could be a room of this house (the API's rules in addHouseRoom). */
export function roomsToAdd(
  services: readonly Service[],
  houseId: string,
): { serviceId: string; name: string }[] {
  return services
    .filter(
      ({ id, status, accommodation: a }) =>
        a !== null &&
        id !== houseId &&
        status !== 'ARCHIVED' &&
        a.house === null &&
        a.houseRooms.length === 0 &&
        a.details.placeType !== 'HOUSE',
    )
    .map((s) => ({ serviceId: s.id, name: s.name }));
}

/**
 * What one adult more costs, from what is typed: "3 adults in one room pay ₱3,000 + ₱500 = " and
 * "₱3,500 a night". Null while a field is not a number, or no more adults fit or pay.
 */
export function extraAdultExample(
  typed: {
    nightlyPrice: string;
    extraAdultFee: string;
    adultsIncluded: string;
    guestsPerRoom: string;
  },
  currency: string,
): { sum: string; total: string; included: string } | null {
  const price = parseMoneyInput(typed.nightlyPrice);
  const fee = parseMoneyInput(typed.extraAdultFee);
  const adults = Number(typed.adultsIncluded);
  const most = Number(typed.guestsPerRoom);
  if (!price || !fee || !Number.isInteger(adults) || !Number.isInteger(most)) return null;
  if (adults < 1 || adults >= most) return null;
  const money = (minor: number) => shortMoney(minor, currency);
  return {
    sum: `${adults + 1} adults pay ${money(price)} + ${money(fee)} = `,
    total: `${money(price + fee)} a night`,
    included: `${count(adults, 'adult')} and 1 child pay ${money(price)}`,
  };
}

const dayMonth = (date: string, year: boolean) =>
  formatLocalDate(date)
    .replace(/^\w+, /, '')
    .replace(year ? /$/ : / \d{4}$/, '');

/** "Nights of 20 Dec 2026 to 3 Jan 2027", "Nights of 21 to 28 Mar 2027", "Night of 24 Dec 2026". */
export function seasonPeriodLabel(season: Pick<ServiceSeason, 'firstNight' | 'lastNight'>): string {
  const { firstNight: first, lastNight: last } = season;
  if (first === last) return `Night of ${dayMonth(first, true)}`;
  const from =
    first.slice(0, 7) === last.slice(0, 7)
      ? String(Number(first.slice(8)))
      : dayMonth(first, first.slice(0, 4) !== last.slice(0, 4));
  return `Nights of ${from} to ${dayMonth(last, true)}`;
}

/** "8 nights · inside Peak season", when a longer season covers all of it. */
export function seasonLine(season: ServiceSeason, all: readonly ServiceSeason[]): string {
  const around = all
    .filter(
      (s) =>
        s.id !== season.id &&
        s.firstNight <= season.firstNight &&
        s.lastNight >= season.lastNight &&
        seasonNights(s) > seasonNights(season),
    )
    .sort((a, b) => seasonNights(a) - seasonNights(b))[0];
  return [
    seasonPeriodLabel(season),
    count(seasonNights(season), 'night'),
    around && `inside ${around.name}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** "Guests check out on 4 Jan." for a season whose last night is 3 January. */
export function seasonCheckOutHint(lastNight: string): string {
  return `Guests check out on ${dayMonth(addDays(lastNight, 1), false)}.`;
}
