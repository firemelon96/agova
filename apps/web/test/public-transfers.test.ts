import { describe, expect, it } from 'vitest';
import type { GuestBooking } from '@agova/validation';
import { arrivalTime } from '../src/lib/departures';
import {
  guestBookingStatus,
  guestBookingSubtitle,
  priceLineLabel,
  seatsLine,
} from '../src/lib/guest-booking';
import { requestState } from '../src/lib/booking-requests';
import { depositState } from '../src/lib/payments';
import { departureOffer } from '../src/lib/public-availability';
import { publicServiceLine } from '../src/lib/services';

// Transfers on the public pages and the widget (ADR-0020).

describe('arrivalTime', () => {
  it('adds the trip length to the time it leaves', () => {
    expect(arrivalTime('07:00', 330)).toBe('12:30');
    expect(arrivalTime('13:45', 20)).toBe('14:05');
  });

  it('wraps past midnight', () => {
    expect(arrivalTime('22:30', 120)).toBe('00:30');
  });
});

describe('publicServiceLine', () => {
  const base = {
    tourType: 'DAY' as const,
    durationMinutes: 330,
    durationDays: null,
    durationNights: null,
  };

  it('names a transfer, its route and about how long it takes', () => {
    expect(
      publicServiceLine({
        ...base,
        kind: 'TRANSFER',
        routeFrom: 'Puerto Princesa',
        routeTo: 'El Nido',
      }),
    ).toBe('Transfer · Puerto Princesa to El Nido · about 5 h 30 min');
  });

  it('keeps a tour as it was', () => {
    expect(publicServiceLine({ ...base, kind: 'TOUR', routeFrom: null, routeTo: null })).toBe(
      'Day tour · 5 h 30 min',
    );
  });
});

describe('departureOffer for a transfer', () => {
  it('calls the private trip the whole vehicle', () => {
    const offer = departureOffer(
      { joinerEnabled: true, kind: 'TRANSFER' },
      {
        seatsLeft: 12,
        onlineSeatsLeft: 12,
        privateAvailable: true,
        privateOnline: true,
        closed: false,
      },
    );
    expect(offer.label).toBe('12 seats left · Whole vehicle available');
    expect(
      departureOffer(
        { joinerEnabled: false, kind: 'TRANSFER' },
        {
          seatsLeft: 12,
          onlineSeatsLeft: 12,
          privateAvailable: true,
          privateOnline: false,
          closed: false,
        },
      ).label,
    ).toBe('Whole vehicle: contact the business');
  });
});

describe('the transfer booking form', () => {
  it('asks where to pick the guest up', () => {
    expect(guestBookingSubtitle('deposit', 'Coast Vans', true)).toBe(
      'Tell us who is coming and where to pick you up, then pay the deposit to confirm.',
    );
    expect(guestBookingSubtitle('request', 'Coast Vans', true)).toContain(
      'nothing is paid until Coast Vans says yes',
    );
    expect(guestBookingSubtitle('pay-on-day', 'Coast Vans', true)).toContain(
      'You pay Coast Vans on the day',
    );
  });

  it('says the whole vehicle is the group’s', () => {
    expect(seatsLine({ seatsLeft: 12, onlineSeatsLeft: 12 }, true, true)).toBe(
      'Only your group rides: one price for the whole vehicle.',
    );
    expect(seatsLine({ seatsLeft: 12, onlineSeatsLeft: 12 }, false, true)).toBe(
      '12 seats left on this departure.',
    );
  });

  it('shows a transfer’s private price line as the whole vehicle', () => {
    expect(priceLineLabel('Private trip, up to 6 guests', true)).toBe(
      'Whole vehicle, up to 6 guests',
    );
    expect(priceLineLabel('Private trip', false)).toBe('Private trip');
    expect(priceLineLabel('Adult', true)).toBe('Adult');
  });
});

describe('a confirmed transfer booking', () => {
  it('says to show the page when picked up, not at a meeting point', () => {
    const booking: GuestBooking = {
      reference: '3SGSYFPQ',
      status: 'CONFIRMED',
      businessName: 'Coast Vans',
      serviceName: 'Puerto Princesa to El Nido',
      startsAt: '2026-12-26T05:00:00.000Z',
      localDate: '2026-12-26',
      localTime: '13:00',
      periodName: null,
      routeFrom: 'Puerto Princesa',
      routeTo: 'El Nido',
      pickupPlace: 'Hotel Covelandia',
      dropoffPlace: null,
      rental: null,
      stay: null,
      adults: 2,
      children: 0,
      infants: 0,
      isPrivate: false,
      guest: { name: 'Ana Reyes', phone: '•••• 4567', email: null },
      currency: 'PHP',
      price: { lines: [], payOnDayAmount: 0, totalAmount: 140000 },
      request: null,
      toPayAmount: 0,
      deposit: null,
    };
    const status = guestBookingStatus(
      booking,
      depositState(booking, false),
      requestState(booking),
      'Asia/Manila',
    );
    expect(status.line).toContain('when you are picked up');
    expect(status.line).not.toContain('meeting point');
  });
});
