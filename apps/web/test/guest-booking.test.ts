import { describe, expect, it } from 'vitest';
import {
  GUEST_FORM_STEP,
  guestBookingKind,
  guestBookingSteps,
  guestBookingSubtitle,
  partyLimit,
  partyRows,
  payOnDayFees,
  seatsLine,
} from '../src/lib/guest-booking';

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
