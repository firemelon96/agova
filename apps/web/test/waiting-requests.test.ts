import type { DepartureBooking as Booking } from '../src/lib/bookings';
import { describe, expect, it } from 'vitest';
import { requestItems } from '../src/lib/waiting-requests';

// Requests in the top bar's bell (owner request, 2026-12-22).
function request(over: Partial<Booking>): Booking {
  return {
    id: 'b1',
    guest: { name: 'Ana Reyes', phone: '0917 000 0000', email: null },
    departure: {
      id: 'd1',
      serviceId: 's1',
      serviceName: 'Island hopping',
      startsAt: '2026-12-13T22:00:00.000Z',
      localDate: '2026-12-14',
      localTime: '06:00',
      periodName: null,
      serviceKind: 'TOUR',
      routeFrom: null,
      routeTo: null,
    },
    rental: null,
    stay: null,
    adults: 2,
    children: 1,
    infants: 0,
    holdExpiresAt: '2026-12-13T01:00:00.000Z',
    ...over,
  } as Booking;
}

describe('requestItems', () => {
  it('words each request in the organization’s timezone', () => {
    const [item] = requestItems([request({})], 'Asia/Manila');
    expect(item?.guestName).toBe('Ana Reyes');
    expect(item?.trip).toMatch(/^Island hopping, .*14 Dec 2026 at 06:00 · 2 adults, 1 child$/);
    expect(item?.answerBy).toMatch(/^Answer by 13 Dec.*09:00/);
  });

  it('leaves out the deadline when there is none, and keeps the order', () => {
    const items = requestItems(
      [request({ id: 'b1' }), request({ id: 'b2', holdExpiresAt: null })],
      'Asia/Manila',
    );
    expect(items.map((i) => i.id)).toEqual(['b1', 'b2']);
    expect(items[1]?.answerBy).toBeNull();
  });
});
