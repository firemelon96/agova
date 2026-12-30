import {
  EMPTY_LISTING_DETAILS,
  type AccommodationSettings,
  type Service,
  type ServiceSeason,
} from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  accommodationSummary,
  amenityLabels,
  bedroomLine,
  bedroomsSummary,
  extraAdultExample,
  houseRoomLine,
  houseRuleLines,
  roomsToAdd,
  seasonCheckOutHint,
  seasonLine,
} from '../src/lib/accommodation';
import {
  checkInOutLabel,
  filterServices,
  guestsLabel,
  NO_SERVICE_FILTERS,
  parseServiceListQuery,
  priceColumn,
  roomsLabel,
  shownTab,
} from '../src/lib/service-list';

// The words on accommodation's form, page and list (NewStay, StayService, HouseService, StaySeason
// and Services by type boards).

const garden: AccommodationSettings = {
  roomCount: 2,
  guestsPerRoom: 3,
  adultsIncluded: 2,
  extraAdultFee: 50000,
  nightlyPrice: 300000,
  minNights: 1,
  checkInMinute: 840,
  checkOutMinute: 660,
  place: 'Corong-Corong, El Nido',
  refundDays: 14,
  details: EMPTY_LISTING_DETAILS,
  seasons: [],
  house: null,
  houseRooms: [],
};
const queen = { beds: [{ type: 'QUEEN' as const, count: 1 }], ownBathroom: false };
const family = {
  beds: [
    { type: 'BUNK' as const, count: 1 },
    { type: 'SINGLE' as const, count: 2 },
  ],
  ownBathroom: false,
};
const house = {
  ...garden,
  roomCount: 1,
  guestsPerRoom: 8,
  details: {
    ...EMPTY_LISTING_DETAILS,
    placeType: 'HOUSE' as const,
    bedrooms: [{ ...queen, ownBathroom: true }, queen, family],
  },
};

describe('the services list', () => {
  it('says how many, for how many guests, the times and the price', () => {
    expect(`${roomsLabel(garden)} · ${guestsLabel(garden)}`).toBe('2 rooms · up to 3 guests');
    expect(roomsLabel(house)).toBe('1 house');
    expect(checkInOutLabel(garden)).toBe('Check-in 14:00, out 11:00');
    const service = {
      kind: 'ACCOMMODATION' as const,
      joinerEnabled: false,
      adultPrice: null,
      privatePrice: null,
      privateTiers: [],
      accommodation: garden,
    };
    expect(priceColumn(service, 'PHP')).toEqual({ amount: '₱3,000.00', unit: 'per night' });
  });

  it('has its own tab', () => {
    const { filters } = parseServiceListQuery({ type: 'accommodation' });
    expect(filters.type).toBe('accommodation');
    const row = (name: string, kind: 'TOUR' | 'ACCOMMODATION') =>
      ({ name, kind, status: 'DRAFT', privateTiers: [] }) as never;
    const rows = [row('Tour A', 'TOUR'), row('Garden room', 'ACCOMMODATION')];
    expect(filterServices(rows, { ...NO_SERVICE_FILTERS, type: 'accommodation' })).toHaveLength(1);
    expect(shownTab('accommodation', rows)).toBe('accommodation');
  });
});

describe('the listing', () => {
  it('sums it up under its name', () => {
    expect(accommodationSummary(garden)).toBe('2 rooms, booked by the night.');
    expect(accommodationSummary(house)).toBe('Entire house · 3 bedrooms · up to 8 guests.');
  });

  it('counts bedrooms and beds', () => {
    expect(bedroomsSummary(house.details.bedrooms)).toBe('3 bedrooms · 5 beds');
    expect(house.details.bedrooms.map(bedroomLine)).toEqual([
      '1 queen bed · own bathroom',
      '1 queen bed',
      '1 bunk bed and 2 single beds',
    ]);
  });

  it('lists only the amenities ticked and the rules said', () => {
    expect(amenityLabels({ amenities: ['POOL', 'WIFI'], otherAmenities: ['Karaoke'] })).toEqual([
      'Wi-Fi',
      'Pool',
      'Karaoke',
    ]);
    expect(houseRuleLines(EMPTY_LISTING_DETAILS.houseRules)).toEqual([]);
    expect(
      houseRuleLines({
        smoking: 'OUTSIDE',
        pets: null,
        parties: 'ASK',
        quietHours: '22:00-07:00',
        other: 'Shower first.',
      }),
    ).toEqual([
      'Smoking: Outside only',
      'Parties and events: Ask first',
      'Quiet hours: 22:00 – 07:00',
      'Shower first.',
    ]);
  });

  it('shows what one adult more costs, once the numbers make sense', () => {
    const typed = {
      nightlyPrice: '3,000',
      extraAdultFee: '500',
      adultsIncluded: '2',
      guestsPerRoom: '3',
    };
    expect(extraAdultExample(typed, 'PHP')).toEqual({
      sum: '3 adults pay ₱3,000 + ₱500 = ',
      total: '₱3,500 a night',
      included: '2 adults and 1 child pay ₱3,000',
    });
    expect(extraAdultExample({ ...typed, extraAdultFee: '' }, 'PHP')).toBeNull();
    expect(extraAdultExample({ ...typed, guestsPerRoom: '2' }, 'PHP')).toBeNull();
    expect(extraAdultExample({ ...typed, adultsIncluded: 'x' }, 'PHP')).toBeNull();
  });
});

describe('season prices', () => {
  const season = (id: string, name: string, firstNight: string, lastNight: string) =>
    ({ id, name, firstNight, lastNight, nightlyPrice: 1 }) satisfies ServiceSeason;
  const all = [
    season('a', 'Christmas and New Year', '2026-12-20', '2027-01-03'),
    season('b', 'Peak season', '2027-01-04', '2027-05-31'),
    season('c', 'Holy Week', '2027-03-21', '2027-03-28'),
    season('d', 'Fiesta', '2027-06-12', '2027-06-12'),
  ];
  it('say their nights, and the longer season they are inside', () => {
    expect(all.map((s) => seasonLine(s, all))).toEqual([
      'Nights of 20 Dec 2026 to 3 Jan 2027 · 15 nights',
      'Nights of 4 Jan to 31 May 2027 · 148 nights',
      'Nights of 21 to 28 Mar 2027 · 8 nights · inside Peak season',
      'Night of 12 Jun 2027 · 1 night',
    ]);
    expect(seasonCheckOutHint('2027-01-03')).toBe('Guests check out on 4 Jan.');
  });
});

describe('an entire house and its rooms', () => {
  const room = { roomCount: 1, guestsPerRoom: 2, status: 'PUBLISHED' as const };

  it('says it is also rented by the room, and what each room is', () => {
    expect(accommodationSummary(house)).toBe('Entire house · 3 bedrooms · up to 8 guests.');
    const withRooms = {
      ...house,
      houseRooms: [
        { ...room, serviceId: 'r1', name: 'Queen room', adultsIncluded: 2, nightlyPrice: 330000 },
      ],
    };
    expect(accommodationSummary(withRooms)).toBe(
      'Entire house · 3 bedrooms · up to 8 guests. Rented whole, or by the room.',
    );
    expect(houseRoomLine(room)).toBe('1 room · up to 2 guests');
    expect(houseRoomLine({ roomCount: 2, guestsPerRoom: 3, status: 'DRAFT' })).toBe(
      '2 rooms · up to 3 guests each · draft',
    );
  });

  it('offers only rooms in no house, still in use, and never a house', () => {
    const service = (id: string, accommodation: AccommodationSettings | null, status = 'DRAFT') =>
      ({ id, name: id, status, accommodation }) as unknown as Service;
    const services = [
      service('free', garden),
      service('taken', { ...garden, house: { serviceId: 'h2', name: 'Other house' } }),
      service('old', garden, 'ARCHIVED'),
      service('h1', house),
      service('h2', house),
      service('tour', null),
    ];
    expect(roomsToAdd(services, 'h1')).toEqual([{ serviceId: 'free', name: 'free' }]);
  });
});
