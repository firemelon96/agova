import type { BookingStatus, Departure, ServiceKind } from '@agova/validation';
import type { DepartureBooking as Booking } from '../src/lib/bookings';
import { describe, expect, it } from 'vitest';
import {
  dayCountText,
  dayPanel,
  daySummary,
  slotLabel,
  slotSeats,
  runDays,
  slotsByDay,
  summaryText,
  tripDayText,
  toSlots,
  weekBars,
  weekGroups,
} from '../src/lib/calendar-by-type';

// Week and Month by type (owner decisions, 2026-12-22).

const TOUR = '01a24b82-a828-762d-a6e7-000000000001';
const KAYAK = '01a24b82-a828-762d-a6e7-000000000002';
const VAN = '01a24b82-a828-762d-a6e7-000000000003';

function departure(over: Partial<Departure> & { id: string | null; serviceId: string }): Departure {
  return {
    serviceName: 'Island hopping',
    serviceKind: 'TOUR',
    startsAt: '2026-12-14T22:00:00.000Z',
    localDate: '2026-12-14',
    localTime: '06:00',
    capacity: 20,
    seatsTaken: 0,
    seatsLeft: 20,
    isPrivate: false,
    periodName: null,
    status: 'SCHEDULED',
    closedByPackage: false,
    dateClosed: false,
    ...over,
  };
}

function booking(
  id: string,
  departureId: string,
  name: string,
  status: BookingStatus = 'CONFIRMED',
  people = { adults: 2, children: 0, infants: 0 },
): Booking {
  return {
    id,
    reference: id.toUpperCase(),
    status,
    holdExpiresAt: null,
    departure: {
      id: departureId,
      serviceId: TOUR,
      serviceName: 'Island hopping',
      startsAt: '2026-12-14T22:00:00.000Z',
      localDate: '2026-12-14',
      localTime: '06:00',
      periodName: null,
      serviceKind: 'TOUR',
      routeFrom: null,
      routeTo: null,
    },
    rental: null,
    stay: null,
    ...people,
    isPrivate: false,
    seatsHeld: people.adults + people.children + people.infants,
    source: 'WALK_IN',
    sourceNote: '',
    guest: { name, phone: '0917 000 0000', email: null },
    notes: '',
    pickupPlace: null,
    dropoffPlace: null,
    currency: 'PHP',
    price: {
      serviceName: 'Island hopping',
      lines: [],
      listPriceAmount: 0,
      priceAmount: 0,
      includedFeesAmount: 0,
      payOnDayAmount: 0,
      totalAmount: 0,
      overrideReason: null,
    },
    depositAmount: null,
    payment: { amountDue: 0, paidAmount: 0, refundedAmount: 0, balanceAmount: 0, status: 'PAID' },
    request: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    createdBy: null,
  };
}

const service = (
  id: string,
  name: string,
  kind: ServiceKind,
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' = 'PUBLISHED',
) => ({
  id,
  name,
  kind,
  status,
  defaultCapacity: kind === 'TRANSFER' ? 12 : 20,
  routeFrom: kind === 'TRANSFER' ? 'Airport' : null,
  routeTo: kind === 'TRANSFER' ? 'El Nido' : null,
});

describe('toSlots', () => {
  it('gives each departure its seats and the bookings that hold them, by guest name', () => {
    const [slot] = toSlots(
      [departure({ id: 'd1', serviceId: TOUR, seatsTaken: 5, seatsLeft: 15 })],
      [
        booking('b1', 'd1', 'Mark Santos'),
        booking('b2', 'd1', 'Carla Uy', 'PENDING', { adults: 2, children: 1, infants: 0 }),
        booking('b3', 'd1', 'Ana Reyes', 'CANCELLED'),
        booking('b4', 'other', 'Ben Ocampo'),
      ],
    );
    expect(slot).toMatchObject({ key: 'd1', state: 'open', guests: 5, days: 1 });
    expect(slot?.bookings.map((b) => b.guestName)).toEqual(['Carla Uy', 'Mark Santos']);
    expect(slot && slotSeats(slot)).toBe('5/20');
  });

  it('keys an open date by service and start, with nothing booked', () => {
    const [slot] = toSlots(
      [departure({ id: null, serviceId: TOUR, startsAt: '2026-12-15T22:00:00.000Z' })],
      [booking('b1', 'd1', 'Mark Santos')],
    );
    expect(slot).toMatchObject({
      key: `open|${TOUR}|2026-12-15T22:00:00.000Z`,
      departureId: null,
      bookings: [],
      guests: 0,
    });
  });

  it('tells full, whole, closed and package slots apart, and leaves out cancelled ones', () => {
    const slots = toSlots(
      [
        departure({ id: 'full', serviceId: TOUR, seatsTaken: 20, seatsLeft: 0 }),
        departure({
          id: 'whole',
          serviceId: VAN,
          serviceName: 'Van',
          serviceKind: 'TRANSFER',
          localTime: '05:00',
          isPrivate: true,
          capacity: 12,
          seatsTaken: 12,
          seatsLeft: 0,
        }),
        departure({ id: 'closed', serviceId: KAYAK, serviceName: 'Kayak', dateClosed: true }),
        departure({ id: 'held', serviceId: KAYAK, serviceName: 'Kayak', closedByPackage: true }),
        departure({ id: 'gone', serviceId: TOUR, status: 'CANCELLED' }),
      ],
      [],
      { [KAYAK]: 3 },
    );
    expect(slots.map((s) => [s.key, s.state, slotSeats(s)])).toEqual([
      ['whole', 'whole', 'Whole vehicle'],
      ['full', 'full', 'Full'],
      ['closed', 'closed', 'Closed'],
      ['held', 'closed', 'Closed'],
    ]);
    expect(slots.find((s) => s.key === 'closed')?.days).toBe(3);
  });

  it('labels a slot for screen readers, with the guest when there is one booking', () => {
    const [slot] = toSlots(
      [departure({ id: 'd1', serviceId: TOUR, seatsTaken: 2, seatsLeft: 18 })],
      [booking('b1', 'd1', 'Ana Reyes')],
    );
    expect(slot && slotLabel(slot)).toBe('06:00, Island hopping, 2 of 20 seats booked, Ana Reyes');
  });
});

describe('weekGroups', () => {
  const days = ['2026-12-13', '2026-12-14', '2026-12-15'];
  const slots = toSlots(
    [
      departure({ id: 'd1', serviceId: TOUR }),
      departure({ id: 'd2', serviceId: TOUR, localDate: '2026-12-15' }),
      departure({
        id: 'd3',
        serviceId: VAN,
        serviceName: 'Airport van',
        serviceKind: 'TRANSFER',
        localTime: '13:00',
      }),
    ],
    [],
  );

  it('groups rows by type in the types’ order, each with its slots per day', () => {
    const groups = weekGroups(
      [
        service(VAN, 'Airport van', 'TRANSFER'),
        service(TOUR, 'Island hopping', 'TOUR'),
        service(KAYAK, 'Archived kayak', 'TOUR', 'ARCHIVED'),
      ],
      slots,
      days,
    );
    expect(groups.map((g) => g.type.plural)).toEqual(['Tours', 'Transfers']);
    const [tours, transfers] = groups;
    expect(tours?.rows.map((r) => r.name)).toEqual(['Island hopping']);
    expect(tours?.rows[0]?.line).toBe('20 seats');
    expect(tours?.rows[0]?.days.map((d) => d.map((s) => s.key))).toEqual([[], ['d1'], ['d2']]);
    expect(transfers?.rows[0]).toMatchObject({ name: 'Airport van', line: 'Airport to El Nido' });
  });

  it('keeps an empty transfer row, and an archived service only with something on', () => {
    const groups = weekGroups(
      [
        service(TOUR, 'Island hopping', 'TOUR', 'ARCHIVED'),
        service(VAN, 'Unscheduled van', 'TRANSFER'),
      ],
      slots.filter((s) => s.serviceId === TOUR),
      days,
    );
    expect(groups.map((g) => g.rows.map((r) => r.name))).toEqual([
      ['Island hopping'],
      ['Unscheduled van'],
    ]);
    expect(weekGroups([service(KAYAK, 'Kayak', 'TOUR', 'ARCHIVED')], slots, days)).toEqual([]);
  });

  it('marks the days a service is closed, with its note', () => {
    const [tours] = weekGroups([service(KAYAK, 'Kayak', 'TOUR')], [], days, {
      [KAYAK]: { '2026-12-14': 'Typhoon', '2026-12-15': '' },
    });
    expect(tours?.rows[0]?.closed).toEqual([null, 'Typhoon', '']);
  });
});

describe('day summaries and the day panel', () => {
  const slots = toSlots(
    [
      departure({ id: 'a', serviceId: TOUR, seatsTaken: 4, seatsLeft: 16 }),
      departure({ id: 'b', serviceId: KAYAK, serviceName: 'Kayak', localTime: '05:30' }),
      departure({ id: 'c', serviceId: KAYAK, serviceName: 'Kayak', dateClosed: true }),
      departure({
        id: 'v',
        serviceId: VAN,
        serviceName: 'Van',
        serviceKind: 'TRANSFER',
        localTime: '13:00',
      }),
    ],
    [booking('b1', 'a', 'Carla Uy'), booking('b2', 'a', 'Ana Reyes'), booking('b3', 'v', 'Jun')],
  );

  it('sums each type: departures and guests for tours, pick-ups for transfers', () => {
    const [tours, transfers] = daySummary(slots);
    expect(tours).toMatchObject({ kind: 'TOUR', count: 2, guests: 4, full: false, closed: false });
    expect(tours && summaryText(tours)).toBe('2 · 4 guests');
    expect(transfers && summaryText(transfers)).toBe('1 pick-up');
    expect(daySummary([])).toEqual([]);
  });

  it('says Full for one full departure, and Closed when every one is closed', () => {
    const full = toSlots(
      [departure({ id: 'f', serviceId: TOUR, seatsTaken: 20, seatsLeft: 0 })],
      [],
    );
    expect(daySummary(full).map(summaryText)).toEqual(['1 · Full']);
    const closed = toSlots([departure({ id: 'x', serviceId: TOUR, dateClosed: true })], []);
    expect(daySummary(closed).map(summaryText)).toEqual(['Closed']);
    // A closed tour has no open dates that day: the closure alone says so.
    expect(daySummary([], ['TOUR']).map(summaryText)).toEqual(['Closed']);
    const vans = toSlots(
      ['v1', 'v2'].map((id) =>
        departure({ id, serviceId: VAN, serviceName: 'Van', serviceKind: 'TRANSFER' }),
      ),
      [],
    );
    expect(daySummary(vans).map(summaryText)).toEqual(['2 pick-ups']);
  });

  it('lists the day by type in time order, the picked slot first', () => {
    expect(dayPanel(slots).map((g) => [g.type.slug, g.slots.map((s) => s.key)])).toEqual([
      ['tours', ['b', 'a', 'c']],
      ['transfers', ['v']],
    ]);
    expect(dayPanel(slots, 'a')[0]?.slots.map((s) => s.key)).toEqual(['a', 'b', 'c']);
    expect(dayCountText(slots)).toBe('3 bookings · 2 types');
    expect(slotsByDay(slots).get('2026-12-14')).toHaveLength(4);
  });
});

describe('weekBars', () => {
  const days = ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16'];
  const PKG = '01a24b82-a828-762d-a6e7-000000000004';
  const BOOKED = { seatsTaken: 4, seatsLeft: 16 };
  const slots = toSlots(
    [
      departure({ id: 'before', serviceId: PKG, localDate: '2026-12-12', ...BOOKED }),
      departure({ id: 'inside', serviceId: PKG, localDate: '2026-12-14', ...BOOKED }),
      departure({ id: 'after', serviceId: PKG, localDate: '2026-12-15', ...BOOKED }),
      departure({ id: 'gone', serviceId: PKG, localDate: '2026-12-10', ...BOOKED }),
      departure({ id: 'empty', serviceId: PKG, localDate: '2026-12-13' }),
      departure({ id: 'day', serviceId: TOUR, localDate: '2026-12-16' }),
    ],
    [],
    { [PKG]: 3 },
  );

  it('spans a package over its days, cut at the week’s edges', () => {
    const bars = weekBars(slots, days).map((b) => ({
      key: b.slot.key,
      start: b.start,
      span: b.span,
      fromBefore: b.fromBefore,
      goesOn: b.goesOn,
    }));
    expect(bars).toEqual([
      { key: 'before', start: 0, span: 2, fromBefore: true, goesOn: false },
      { key: 'empty', start: 0, span: 1, fromBefore: false, goesOn: false },
      { key: 'inside', start: 1, span: 3, fromBefore: false, goesOn: false },
      { key: 'after', start: 2, span: 2, fromBefore: false, goesOn: true },
      { key: 'day', start: 3, span: 1, fromBefore: false, goesOn: false },
    ]);
  });

  it('puts a booked package on each day it runs, an empty one on its first day', () => {
    const byDay = slotsByDay(slots);
    expect(byDay.get('2026-12-13')?.map((s) => s.key)).toEqual(['before', 'empty']);
    expect(byDay.get('2026-12-16')?.map((s) => s.key)).toEqual(['inside', 'after', 'day']);
    expect(byDay.has('2026-12-11')).toBe(true);
    const empty = slots.find((s) => s.key === 'empty')!;
    expect(runDays(empty)).toBe(1);
    const inside = slots.find((s) => s.key === 'inside')!;
    expect(runDays(inside)).toBe(3);
    expect(tripDayText(inside, '2026-12-14')).toBe('3 days');
    expect(tripDayText(inside, '2026-12-16')).toBe('Day 3 of 3');
    expect(
      tripDayText(
        slots.find((s) => s.key === 'day')!,
        '2026-12-16',
      ),
    ).toBe('');
  });
});
