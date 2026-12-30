import { describe, expect, it } from 'vitest';
import {
  GUEST_FORM_STEP,
  guestBookingKind,
  guestBookingStatus,
  guestBookingSteps,
  guestBookingSubtitle,
  partyLimit,
  partyRows,
  payOnDayFees,
  seatsLine,
} from '../src/lib/guest-booking';
import type { GuestBooking } from '@agova/validation';
import { requestState } from '../src/lib/booking-requests';
import { depositState } from '../src/lib/payments';

const shared = {
  joinerEnabled: true,
  adultPrice: 180000,
  childPrice: 120000,
  infantPrice: 0,
};

describe('guestBookingKind', () => {
  it('is a request whenever the business approves bookings, deposit or not', () => {
    expect(guestBookingKind({ confirmationMode: 'ON_REQUEST', depositPercent: 30 })).toBe(
      'request',
    );
    expect(guestBookingKind({ confirmationMode: 'ON_REQUEST', depositPercent: null })).toBe(
      'request',
    );
  });

  it('pays a deposit, or on the day without one', () => {
    expect(guestBookingKind({ confirmationMode: 'INSTANT', depositPercent: 30 })).toBe('deposit');
    expect(guestBookingKind({ confirmationMode: 'INSTANT', depositPercent: null })).toBe(
      'pay-on-day',
    );
  });
});

describe('guestBookingSteps', () => {
  it('has the design’s four steps for a deposit, the departure under the first', () => {
    const steps = guestBookingSteps('deposit', 'Sat, 19 Dec 2026 · 08:00');
    expect(steps.map((s) => s.label)).toEqual([
      'Trip and date',
      'Your details',
      'Pay deposit',
      'Confirmed',
    ]);
    expect(steps[0]!.detail).toBe('Sat, 19 Dec 2026 · 08:00');
    expect(steps[GUEST_FORM_STEP]!.label).toBe('Your details');
  });

  it('has no payment step for a request or a booking paid on the day', () => {
    expect(guestBookingSteps('request', 'x').map((s) => s.label)).toEqual([
      'Trip and date',
      'Your details',
      'Request sent',
    ]);
    expect(guestBookingSteps('pay-on-day', 'x').map((s) => s.label)).toEqual([
      'Trip and date',
      'Your details',
      'Booked',
    ]);
  });
});

describe('guestBookingSubtitle', () => {
  it('says what happens after the form', () => {
    expect(guestBookingSubtitle('deposit', 'El Nido Tours')).toContain('pay the deposit');
    expect(guestBookingSubtitle('request', 'El Nido Tours')).toContain(
      'nothing is paid until El Nido Tours says yes',
    );
    expect(guestBookingSubtitle('pay-on-day', 'El Nido Tours')).toContain(
      'You pay El Nido Tours on the day',
    );
  });
});

describe('partyRows', () => {
  it('prices each age, with free infants taking a seat', () => {
    const rows = partyRows(shared, 'PHP', false);
    expect(rows.map((r) => [r.name, r.min])).toEqual([
      ['adults', 1],
      ['children', 0],
      ['infants', 0],
    ]);
    expect(rows[0]!.hint).toBe('₱1,800.00 each');
    expect(rows[1]!.hint).toBe('₱1,200.00 each');
    expect(rows[2]!.hint).toBe('Free, but they take a seat');
  });

  it('leaves out the ages a shared tour does not take', () => {
    const rows = partyRows({ ...shared, childPrice: null, infantPrice: null }, 'PHP', false);
    expect(rows.map((r) => r.name)).toEqual(['adults']);
  });

  it('takes every age on a private-only tour, in the group price', () => {
    const rows = partyRows(
      { joinerEnabled: false, adultPrice: null, childPrice: null, infantPrice: null },
      'PHP',
      true,
    );
    expect(rows.map((r) => r.name)).toEqual(['adults', 'children', 'infants']);
    expect(rows.every((r) => r.hint === 'In the group price')).toBe(true);
  });

  it('says the group price once a shared tour is made private', () => {
    expect(partyRows(shared, 'PHP', true)[0]!.hint).toBe('In the group price');
  });
});

describe('partyLimit and seatsLine', () => {
  it('allows the seats a shared party can book online', () => {
    expect(partyLimit({ seatsLeft: 11, onlineSeatsLeft: 11 }, false)).toBe(11);
    expect(partyLimit({ seatsLeft: 11, onlineSeatsLeft: 4 }, false)).toBe(4);
    expect(seatsLine({ seatsLeft: 11, onlineSeatsLeft: 11 }, false)).toBe(
      '11 seats left on this departure.',
    );
    expect(seatsLine({ seatsLeft: 1, onlineSeatsLeft: 1 }, false)).toBe(
      '1 seat left on this departure.',
    );
    expect(seatsLine({ seatsLeft: 11, onlineSeatsLeft: 4 }, false)).toBe(
      '4 seats can be booked online on this departure.',
    );
  });

  it('allows every seat for a private trip', () => {
    expect(partyLimit({ seatsLeft: 20, onlineSeatsLeft: 3 }, true)).toBe(20);
    expect(seatsLine({ seatsLeft: 20, onlineSeatsLeft: 3 }, true)).toBe(
      'The whole departure is yours: one price for the group.',
    );
  });
});

describe('payOnDayFees', () => {
  it('lists only the fees paid on the day, per adult and child', () => {
    expect(
      payOnDayFees(
        {
          fees: [
            { name: 'Eco-tourism fee', amount: 40000, collection: 'PAY_ON_DAY' },
            { name: 'Lunch', amount: 30000, collection: 'INCLUDED' },
          ],
        },
        'PHP',
      ),
    ).toEqual(['Eco-tourism fee: ₱400.00 per adult and child, paid on the day.']);
  });
});

describe('guestBookingStatus', () => {
  const base: GuestBooking = {
    reference: '3SGSYFPQ',
    status: 'CONFIRMED',
    businessName: 'El Nido Tours',
    serviceName: 'Tour A',
    startsAt: '2026-12-19T00:00:00.000Z',
    localDate: '2026-12-19',
    localTime: '08:00',
    periodName: null,
    routeFrom: null,
    routeTo: null,
    pickupPlace: null,
    dropoffPlace: null,
    travelMinutes: null,
    rental: null,
    stay: null,
    adults: 2,
    children: 0,
    infants: 0,
    isPrivate: false,
    guest: { name: 'Ana Reyes', phone: '•••• 4567', email: 'a•••@example.ph' },
    currency: 'PHP',
    price: { lines: [], payOnDayAmount: 0, totalAmount: 360000 },
    request: null,
    toPayAmount: 252000,
    deposit: { amount: 108000, paid: true, payUrl: null, holdExpiresAt: null },
  };
  const status = (b: GuestBooking, returned = false) =>
    guestBookingStatus(b, depositState(b, returned), requestState(b), 'Asia/Manila');

  it('confirmed: every step ticked, greets the guest by first name', () => {
    const s = status(base);
    expect(s).toMatchObject({
      state: 'confirmed',
      tone: 'success',
      badge: 'Confirmed',
      heading: 'You’re booked, Ana',
      steps: { kind: 'deposit', current: 3, finished: true },
    });
    expect(s.line).toContain('We sent the details to a•••@example.ph.');
  });

  it('confirmed without a deposit ends on "Booked", and says nothing of an email it lacks', () => {
    const s = status({
      ...base,
      deposit: null,
      guest: { ...base.guest, email: null },
    });
    expect(s.steps).toEqual({ kind: 'pay-on-day', current: 2, finished: true });
    expect(s.line).not.toContain('sent the details');
  });

  it('a deposit to pay is on "Pay deposit", with the hold’s end in the business’s time', () => {
    const s = status({
      ...base,
      status: 'PENDING',
      deposit: {
        amount: 108000,
        paid: false,
        payUrl: 'https://checkout.paymongo.com/x',
        holdExpiresAt: '2026-12-15T01:30:00.000Z',
      },
    });
    expect(s).toMatchObject({
      state: 'deposit-to-pay',
      tone: 'warning',
      badge: 'Waiting for your deposit',
      steps: { kind: 'deposit', current: 2, finished: false },
    });
    expect(s.line).toContain('by 15 Dec 2026, 09:30');
  });

  it('back from PayMongo before the webhook: confirming, still on "Pay deposit"', () => {
    const s = status(
      {
        ...base,
        status: 'PENDING',
        deposit: {
          amount: 108000,
          paid: false,
          payUrl: 'https://p.example/x',
          holdExpiresAt: null,
        },
      },
      true,
    );
    expect(s.state).toBe('deposit-confirming');
    expect(s.steps?.current).toBe(2);
  });

  it('a request waiting is on "Request sent", and names the later deposit', () => {
    const s = status({
      ...base,
      status: 'PENDING',
      request: { approved: false, replyBy: '2026-12-16T01:00:00.000Z' },
      deposit: { amount: 108000, paid: false, payUrl: null, holdExpiresAt: null },
    });
    expect(s).toMatchObject({
      state: 'request-waiting',
      tone: 'info',
      badge: 'Request sent',
      steps: { kind: 'request', current: 2, finished: true },
    });
    expect(s.line).toContain('El Nido Tours will answer by 16 Dec 2026, 09:00.');
    expect(s.line).toContain('a deposit of ₱1,080.00');
  });

  it('an approved request with its deposit to pay says so', () => {
    const s = status({
      ...base,
      status: 'PENDING',
      request: { approved: true, replyBy: null },
      deposit: { amount: 108000, paid: false, payUrl: 'https://p.example/x', holdExpiresAt: null },
    });
    expect(s.heading).toBe('Request approved: pay your deposit');
    expect(s.line).toMatch(/^El Nido Tours said yes\./);
  });

  it('ended bookings have no steps', () => {
    expect(status({ ...base, status: 'CANCELLED', deposit: null })).toMatchObject({
      state: 'cancelled',
      tone: 'danger',
      steps: null,
    });
    expect(status({ ...base, status: 'CANCELLED' }).state).toBe('deposit-refund');
    expect(
      status({
        ...base,
        status: 'EXPIRED',
        deposit: { amount: 1, paid: false, payUrl: null, holdExpiresAt: null },
      }).state,
    ).toBe('deposit-expired');
    expect(
      status({ ...base, status: 'CANCELLED', request: { approved: false, replyBy: null } }).state,
    ).toBe('request-declined');
    expect(
      status({ ...base, status: 'EXPIRED', request: { approved: false, replyBy: null } }).state,
    ).toBe('request-unanswered');
  });
});

describe('a rental booking (ADR-0021)', () => {
  const base: GuestBooking = {
    reference: '3SGSYFPQ',
    status: 'CONFIRMED',
    businessName: 'El Nido Rentals',
    serviceName: 'Scooter',
    startsAt: '2026-12-17T01:00:00.000Z',
    localDate: '2026-12-17',
    localTime: '09:00',
    periodName: null,
    routeFrom: null,
    routeTo: null,
    pickupPlace: null,
    dropoffPlace: null,
    travelMinutes: null,
    rental: {
      count: 2,
      unit: 'DAY',
      length: 2,
      returnDate: '2026-12-19',
      returnTime: '09:00',
      place: 'Front desk',
      heldAtPickup: null,
    },
    stay: null,
    adults: 3,
    children: 0,
    infants: 0,
    isPrivate: false,
    guest: { name: 'Ana Reyes', phone: '•••• 4567', email: 'a•••@example.ph' },
    currency: 'PHP',
    price: { lines: [], payOnDayAmount: 0, totalAmount: 200000 },
    request: null,
    toPayAmount: 200000,
    deposit: null,
  };
  const status = (extra: Partial<GuestBooking> = {}) => {
    const b = { ...base, ...extra };
    return guestBookingStatus(b, depositState(b), requestState(b), 'Asia/Manila');
  };

  it('is shown at pick-up, and claims no email: staff made it', () => {
    expect(status().line).toBe(
      'Your items are booked. Show this page or your reference at pick-up.',
    );
    expect(status({ rental: { ...base.rental!, count: 1 } }).line).toContain('Your item is booked');
  });

  it('never speaks of seats or a trip, whatever its state', () => {
    const unpaid = { amount: 60000, paid: false, payUrl: null, holdExpiresAt: null };
    const lines = [
      status(),
      status({ status: 'CANCELLED' }),
      status({ status: 'EXPIRED' }),
      status({ status: 'COMPLETED' }),
      status({ status: 'NO_SHOW' }),
      status({ status: 'EXPIRED', deposit: unpaid }),
      status({ status: 'PENDING', deposit: unpaid }),
      status({
        status: 'PENDING',
        deposit: { ...unpaid, payUrl: 'https://checkout.paymongo.com/x' },
      }),
      status({ status: 'PENDING', request: { approved: false, replyBy: null } }),
      status({ status: 'CANCELLED', request: { approved: false, replyBy: null } }),
      status({ status: 'EXPIRED', request: { approved: false, replyBy: null } }),
    ];
    for (const s of lines) expect(`${s.heading} ${s.line}`).not.toMatch(/seat|trip|meeting/i);
    expect(status({ status: 'COMPLETED' }).heading).toBe('Rental completed');
  });

  it('names its first step for the rental', () => {
    expect(guestBookingSteps('pay-on-day', 'x', 'rental')[0]!.label).toBe('Rental and dates');
  });
});

describe('a stay (ADR-0022)', () => {
  const base: GuestBooking = {
    reference: '4SGSYFPQ',
    status: 'CONFIRMED',
    businessName: 'Corong Stays',
    serviceName: 'Garden room',
    startsAt: '2026-12-17T16:00:00.000Z',
    localDate: '2026-12-18',
    localTime: '00:00',
    periodName: null,
    routeFrom: null,
    routeTo: null,
    pickupPlace: null,
    dropoffPlace: null,
    travelMinutes: null,
    rental: null,
    stay: {
      rooms: 1,
      checkIn: '2026-12-18',
      checkOut: '2026-12-20',
      nights: 2,
      checkInMinute: 840,
      checkOutMinute: 660,
      place: 'Corong-Corong, El Nido',
      refundDays: 14,
    },
    adults: 2,
    children: 1,
    infants: 0,
    isPrivate: false,
    guest: { name: 'Grace Lim', phone: '•••• 4567', email: null },
    currency: 'PHP',
    price: { lines: [], payOnDayAmount: 0, totalAmount: 600000 },
    request: null,
    toPayAmount: 300000,
    deposit: { amount: 300000, paid: true, payUrl: null, holdExpiresAt: null },
  };
  const status = (extra: Partial<GuestBooking> = {}) => {
    const b = { ...base, ...extra };
    return guestBookingStatus(b, depositState(b), requestState(b), 'Asia/Manila');
  };

  it('says when and where to check in, and what is left to pay', () => {
    expect(status()).toMatchObject({
      heading: 'See you on Friday, Grace',
      line: 'Your stay is booked. Check in on Fri, 18 Dec 2026 from 14:00 at Corong-Corong, El Nido. Pay the ₱3,000.00 left.',
    });
  });

  it('says when a cancelled stay’s deposit is returned', () => {
    const { heading, line } = status({ status: 'CANCELLED' });
    expect(heading).toBe('Booking cancelled');
    expect(line).toContain(
      'returned in full if Corong Stays cancelled, or if you cancelled by Fri, 4 Dec 2026',
    );
  });

  it('never speaks of seats, items or a trip', () => {
    const unpaid = { amount: 300000, paid: false, payUrl: null, holdExpiresAt: null };
    for (const s of [
      status(),
      status({ status: 'CANCELLED' }),
      status({ status: 'EXPIRED' }),
      status({ status: 'EXPIRED', deposit: unpaid }),
      status({
        status: 'PENDING',
        deposit: { ...unpaid, payUrl: 'https://checkout.paymongo.com/x' },
      }),
      status({ status: 'COMPLETED' }),
      status({ status: 'NO_SHOW' }),
    ]) {
      expect(`${s.heading} ${s.line}`).not.toMatch(/seat|trip|item|rental/i);
    }
    expect(guestBookingSteps('deposit', 'x', 'stay')[0]!.label).toBe('Nights and guests');
  });
});
