import type { Booking } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  partyText,
  routeText,
  rowCells,
  shortDate,
  statusText,
  whenText,
} from '../src/lib/booking-rows';

// The List table by type (owner decisions, 2026-12-22).
type Row = Omit<Partial<Booking>, 'departure'> & { departure?: Partial<Booking['departure']> };
function row(over: Row = {}) {
  const { departure, ...rest } = over;
  return {
    adults: 2,
    children: 1,
    infants: 0,
    isPrivate: false,
    seatsHeld: 3,
    ...rest,
    departure: {
      id: 'd1',
      serviceId: 's1',
      serviceName: 'Island hopping',
      startsAt: '2026-12-13T22:00:00.000Z',
      localDate: '2026-12-14',
      localTime: '06:00',
      periodName: null,
      serviceKind: 'TOUR' as const,
      routeFrom: null,
      routeTo: null,
      ...departure,
    },
  };
}
const TRANSFER = {
  serviceKind: 'TRANSFER' as const,
  routeFrom: 'Airport',
  routeTo: 'El Nido',
  localTime: '13:00',
};

describe('whenText', () => {
  it('gives a day tour or a transfer its date and departure time', () => {
    expect(shortDate('2026-12-14')).toBe('Mon 14 Dec');
    expect(whenText(row())).toBe('Mon 14 Dec · 06:00');
    expect(whenText(row({ departure: TRANSFER }))).toBe('Mon 14 Dec · 13:00');
    expect(whenText(row({ departure: { periodName: 'Morning' } }))).toMatch(
      /^Mon 14 Dec · Morning/,
    );
  });

  it('gives a package its days, across a month end too', () => {
    expect(whenText(row(), 3)).toBe('Mon 14 – Wed 16 Dec · 3 days');
    expect(whenText(row({ departure: { localDate: '2026-12-30' } }), 3)).toBe(
      'Wed 30 Dec – Fri 1 Jan · 3 days',
    );
  });
});

describe('partyText', () => {
  it('words a tour by its party, a shared transfer by seats, a whole vehicle by people', () => {
    expect(partyText(row())).toBe('2 adults, 1 child');
    expect(partyText(row({ isPrivate: true }))).toBe('2 adults, 1 child · private');
    expect(partyText(row({ departure: TRANSFER }))).toBe('3 seats');
    expect(partyText(row({ seatsHeld: 1, departure: TRANSFER }))).toBe('1 seat');
    expect(partyText(row({ isPrivate: true, adults: 5, children: 1, departure: TRANSFER }))).toBe(
      '6 people',
    );
  });
});

describe('routeText', () => {
  it('gives a transfer its route and how it travels, a tour nothing', () => {
    expect(routeText(row())).toBeNull();
    expect(routeText(row({ departure: TRANSFER }))).toBe('Airport to El Nido · shared');
    expect(routeText(row({ isPrivate: true, departure: TRANSFER }))).toBe(
      'Airport to El Nido · whole vehicle',
    );
  });
});

describe('statusText', () => {
  it('calls a request waiting for an answer a request, else gives the status', () => {
    const waiting = { approvedAt: null, replyBy: '2026-12-13T01:00:00.000Z' };
    expect(statusText({ status: 'PENDING', request: waiting } as never)).toBe('Request');
    expect(statusText({ status: 'PENDING', request: null })).toBe('Pending');
    expect(statusText({ status: 'CONFIRMED', request: null })).toBe('Confirmed');
  });
});

describe('rowCells', () => {
  it('words a tour or transfer as before, with no rental columns', () => {
    const b = { ...row(), rental: null } as unknown as Booking;
    expect(rowCells(b, new Map([['s1', 3]]))).toEqual({
      kind: 'TOUR',
      what: 'Island hopping',
      route: null,
      when: 'Mon 14 – Wed 16 Dec · 3 days',
      party: '2 adults, 1 child',
      rental: null,
    });
    const t = { ...row({ departure: TRANSFER }), rental: null } as unknown as Booking;
    expect(rowCells(t, new Map()).route).toBe('Airport to El Nido · shared');
  });

  it('words a stay by its room, nights and guests, with no rental columns', () => {
    const b = {
      ...row(),
      departure: null,
      rental: null,
      stay: {
        serviceId: 's2',
        serviceName: 'Garden room',
        checkIn: '2026-12-30',
        checkOut: '2027-01-02',
        nights: 3,
        rooms: 2,
        checkInMinute: 840,
        checkOutMinute: 660,
        refundDays: null,
        place: '',
      },
    } as unknown as Booking;
    expect(rowCells(b, new Map())).toEqual({
      kind: 'ACCOMMODATION',
      what: 'Garden room × 2',
      route: null,
      when: '30 Dec 2026 – 2 Jan 2027 · 3 nights',
      party: '2 adults, 1 child',
      rental: null,
    });
  });
});
