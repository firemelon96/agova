import type { PublicDeparture } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  askedDate,
  cannotTake,
  firstTripFor,
  groupLine,
  openingPick,
  oppositeRoute,
  readTransferGroup,
  seatPicture,
  settlePick,
  sharedPriceLine,
  timetable,
  transferPickQuery,
  wholePriceLine,
} from '../src/lib/public-transfer';

// A transfer's own page (ADR-0020; boards TransferGuest and TransferGuestDesktop).

const both = {
  joinerEnabled: true,
  childPrice: 50_000,
  infantPrice: 0,
  privatePrice: 600_000,
  privateTiers: [],
  depositPercent: 50,
  confirmationMode: 'INSTANT' as const,
};
const group = { adults: 2, children: 0, infants: 0, whole: false };

function trip(date: string, time = '13:00', over: Partial<PublicDeparture> = {}): PublicDeparture {
  return {
    id: `${date}-${time}`,
    serviceId: 's',
    startsAt: `${date}T${time}:00.000Z`,
    localDate: date,
    localTime: time,
    periodName: null,
    seatsLeft: 12,
    capacity: 12,
    onlineSeatsLeft: 12,
    privateAvailable: true,
    privateOnline: true,
    closed: false,
    ...over,
  };
}
const partly = (left: number, online = left): Partial<PublicDeparture> => ({
  seatsLeft: left,
  onlineSeatsLeft: online,
  privateAvailable: false,
  privateOnline: false,
});

describe('the group in the address', () => {
  it('reads and writes the choices', () => {
    const pick = { adults: 2, children: 1, infants: 1, whole: true, departure: 'd1' };
    const query = transferPickQuery(pick, { localDate: '2027-03-01' });
    expect(query).toBe('departure=d1&date=2027-03-01&adults=2&children=1&infants=1&whole=1');
    expect(readTransferGroup(Object.fromEntries(new URLSearchParams(query)), both)).toEqual({
      adults: 2,
      children: 1,
      infants: 1,
      whole: true,
    });
  });

  it('is one adult in shared seats for anything missing, wrong or not taken', () => {
    const alone = { adults: 1, children: 0, infants: 0, whole: false };
    expect(readTransferGroup({}, both)).toEqual(alone);
    expect(readTransferGroup({ adults: '-2', children: 'x', infants: ['1', '2'] }, both)).toEqual(
      alone,
    );
    expect(
      readTransferGroup(
        { adults: '0', children: '2', infants: '1' },
        { ...both, childPrice: null, infantPrice: null },
      ),
    ).toEqual(alone);
  });

  it('is always the whole vehicle, for every age, when there are no shared seats', () => {
    expect(
      readTransferGroup(
        { children: '2' },
        { ...both, joinerEnabled: false, childPrice: null, infantPrice: null },
      ),
    ).toEqual({ adults: 1, children: 2, infants: 0, whole: true });
  });

  it('goes back to shared seats where the whole vehicle is not booked online', () => {
    const whole = (over: object) => readTransferGroup({ whole: '1' }, { ...both, ...over }).whole;
    expect(whole({})).toBe(true);
    expect(whole({ depositPercent: null })).toBe(false);
    expect(whole({ confirmationMode: 'ON_REQUEST' })).toBe(false);
    expect(whole({ privatePrice: null })).toBe(false);
  });

  it('takes a date only within what can be booked', () => {
    const ask = (date: string) => askedDate({ date }, '2027-03-01', '2027-12-31');
    expect(ask('2027-03-01')).toBe('2027-03-01');
    expect([ask('2027-02-28'), ask('2028-01-01'), ask('soon')]).toEqual([null, null, null]);
  });
});

describe('cannotTake', () => {
  it('counts every person, infants too, against the seats booked online', () => {
    const three = { ...group, infants: 1 };
    expect(cannotTake(both, trip('2027-03-01', '13:00', partly(3)), three)).toBeNull();
    expect(cannotTake(both, trip('2027-03-01', '13:00', partly(2)), three)).toBe(
      'Only 2 seats are left.',
    );
    expect(cannotTake(both, trip('2027-03-01', '13:00', partly(9, 2)), three)).toContain(
      'Only 2 seats can be booked online',
    );
    expect(cannotTake(both, trip('2027-03-01', '13:00', partly(9, 0)), group)).toBe(
      'contact the business to book',
    );
  });

  it('gives the whole vehicle only when nobody is on it, it is booked online, and it fits', () => {
    const whole = { ...group, whole: true };
    expect(cannotTake(both, trip('2027-03-01'), whole)).toBeNull();
    // Unpaid holds limit shared seats, not the whole vehicle.
    expect(cannotTake(both, trip('2027-03-01', '13:00', { onlineSeatsLeft: 6 }), whole)).toBeNull();
    expect(cannotTake(both, trip('2027-03-01', '13:00', partly(10)), whole)).not.toBeNull();
    expect(
      cannotTake(both, trip('2027-03-01', '13:00', { privateOnline: false }), whole),
    ).not.toBeNull();
    expect(cannotTake(both, trip('2027-03-01'), { ...whole, adults: 13 })).not.toBeNull();
  });
});

describe('timetable', () => {
  it('has a row for each time and a cell for each day, and says why a cell is shut', () => {
    const { days, rows } = timetable(
      both,
      [
        trip('2027-03-01', '13:00', partly(1)),
        trip('2027-03-02', '07:00'),
        trip('2027-03-02', '13:00', partly(0)),
        trip('2027-03-09', '05:00'),
      ],
      '2027-03-01',
      '2027-12-31',
      group,
    );
    expect(days).toHaveLength(7);
    expect(rows.map((r) => r.time)).toEqual(['07:00', '13:00']);
    expect(rows.map((r) => r.cells.slice(0, 3).map((c) => c.text))).toEqual([
      ['–', '12', '–'],
      ['1', 'Full', '–'],
    ]);
    expect(rows[1]!.cells[0]).toMatchObject({
      open: false,
      label: 'Mon, 1 Mar 2027 at 13:00: 1 seat left, Only 1 seat is left.',
    });
    expect(rows[0]!.cells[1]).toMatchObject({
      open: true,
      label: 'Tue, 2 Mar 2027 at 07:00: 12 seats left',
    });
  });

  it('stops at the last day guests can book', () => {
    expect(timetable(both, [], '2027-03-01', '2027-03-03', group).days).toHaveLength(3);
  });
});

describe('choosing a trip', () => {
  const trips = [
    trip('2027-03-01', '13:00', partly(3)),
    trip('2027-03-02', '13:00', partly(5)),
    trip('2027-03-03'),
  ];

  it('opens on the first trip that takes the group, or the one asked for', () => {
    expect(openingPick(both, trips, { adults: '4' }, null).departure).toBe('2027-03-02-13:00');
    expect(
      openingPick(both, trips, { departure: '2027-03-03-13:00' }, '2027-03-03').departure,
    ).toBe('2027-03-03-13:00');
  });

  it('never moves a guest off the date they asked for unasked', () => {
    expect(openingPick(both, trips, { adults: '4' }, '2027-03-01').departure).toBeNull();
  });

  it('keeps the trip while it fits, else moves on to the next and says so', () => {
    const current = { ...group, departure: '2027-03-02-13:00' };
    expect(settlePick(both, trips, current, { ...group, adults: 5 })).toEqual({
      pick: { ...group, adults: 5, departure: '2027-03-02-13:00' },
      moved: null,
    });
    const whole = settlePick(both, trips, current, { ...group, whole: true });
    expect(whole.pick.departure).toBe('2027-03-03-13:00');
    expect(whole.moved?.localDate).toBe('2027-03-03');
    expect(settlePick(both, trips, current, { ...group, adults: 13 })).toEqual({
      pick: { ...group, adults: 13, departure: null },
      moved: null,
    });
  });

  it('goes back to an earlier trip when no later one fits', () => {
    expect(firstTripFor(both, trips.slice(0, 2), group, '2027-03-05')?.id).toBe('2027-03-01-13:00');
  });
});

describe('the words and the picture', () => {
  it('prices shared seats and the whole vehicle', () => {
    expect(sharedPriceLine({ adultPrice: 70_000, childPrice: 50_000, infantPrice: 0 }, 'PHP')).toBe(
      '₱700 an adult, ₱500 a child, free for an infant',
    );
    expect(
      wholePriceLine(
        {
          privatePrice: null,
          privateTiers: [
            { upTo: 6, amount: 650_000 },
            { upTo: 12, amount: 800_000 },
          ],
        },
        'PHP',
      ),
    ).toBe('₱6,500 up to 6 people, ₱8,000 up to 12');
    expect(wholePriceLine({ privatePrice: 600_000, privateTiers: [] }, 'PHP')).toBe(
      '₱6,000 a trip',
    );
  });

  it('names the group, and says when it has the whole vehicle', () => {
    expect(groupLine({ ...group, children: 1, infants: 1 })).toBe('2 adults, 1 child, 1 infant');
    expect(groupLine({ ...group, whole: true })).toBe('Whole vehicle, 2 people');
    expect(groupLine({ ...group, adults: 1, whole: true })).toBe('Whole vehicle, 1 person');
  });

  it('counts the seats taken, yours and free', () => {
    const picture = seatPicture({ capacity: 12, seatsLeft: 9 }, 2);
    expect(picture?.label).toBe('3 of 12 seats taken, 2 for you');
    expect(picture?.seats.filter((s) => s === 'free')).toHaveLength(7);
    expect(seatPicture({ capacity: 12, seatsLeft: 12 }, 12)?.label).toBe(
      'All 12 seats for your group',
    );
  });

  it('draws no picture for a tour or a vehicle too large to draw', () => {
    expect(seatPicture({ capacity: null, seatsLeft: 9 }, 2)).toBeNull();
    expect(seatPicture({ capacity: 200, seatsLeft: 9 }, 2)).toBeNull();
  });

  it('finds the transfer the other way, whatever the capitals', () => {
    const one = (id: string, routeFrom: string | null, routeTo: string | null) => ({
      id,
      kind: routeFrom === null ? ('TOUR' as const) : ('TRANSFER' as const),
      routeFrom,
      routeTo,
    });
    const out = one('a', 'Puerto Princesa', 'El Nido');
    const back = one('b', 'el nido', 'Puerto Princesa ');
    expect(oppositeRoute([out, one('t', null, null), back], 'Puerto Princesa', 'El Nido')?.id).toBe(
      'b',
    );
    expect(
      oppositeRoute([out, one('c', 'El Nido', 'Coron')], 'Puerto Princesa', 'El Nido'),
    ).toBeNull();
  });
});
