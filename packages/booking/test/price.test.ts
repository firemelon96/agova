import { BOOKING_AMOUNT_MAX_MINOR, bookingPriceSchema } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import { priceBooking, seatsFor, type PricedService } from '../src';

const tour: PricedService = {
  name: 'Tour A',
  kind: 'TOUR',
  joinerEnabled: true,
  adultPrice: 140000,
  childPrice: 100000,
  infantPrice: 0,
  privatePrice: 900000,
  privateTiers: [],
  fees: [
    { name: 'Environmental fee', amount: 20000, collection: 'PAY_ON_DAY' },
    { name: 'Boat fee', amount: 5000, collection: 'INCLUDED' },
  ],
};

function priced(result: ReturnType<typeof priceBooking>) {
  if (!result.ok) throw new Error(result.message);
  return bookingPriceSchema.parse(result.price);
}

describe('priceBooking', () => {
  it('prices adults, children and infants, with fees for adults and children only', () => {
    const price = priced(
      priceBooking(tour, { adults: 2, children: 1, infants: 1, isPrivate: false }),
    );
    expect(price.lines).toEqual([
      { kind: 'ADULT', label: 'Adult', quantity: 2, unitAmount: 140000, amount: 280000 },
      { kind: 'CHILD', label: 'Child', quantity: 1, unitAmount: 100000, amount: 100000 },
      { kind: 'INFANT', label: 'Infant', quantity: 1, unitAmount: 0, amount: 0 },
      {
        kind: 'FEE',
        label: 'Environmental fee',
        quantity: 3,
        unitAmount: 20000,
        amount: 60000,
        collection: 'PAY_ON_DAY',
      },
      {
        kind: 'FEE',
        label: 'Boat fee',
        quantity: 3,
        unitAmount: 5000,
        amount: 15000,
        collection: 'INCLUDED',
      },
    ]);
    expect(price).toMatchObject({
      serviceName: 'Tour A',
      listPriceAmount: 380000,
      priceAmount: 380000,
      includedFeesAmount: 15000,
      payOnDayAmount: 60000,
      totalAmount: 440000,
      overrideReason: null,
    });
  });

  it('leaves out child and infant lines when there are none', () => {
    const price = priced(
      priceBooking(tour, { adults: 1, children: 0, infants: 0, isPrivate: false }),
    );
    expect(price.lines.map((l) => l.kind)).toEqual(['ADULT', 'FEE', 'FEE']);
  });

  it('prices a private trip per group, fees still per adult and child', () => {
    const price = priced(
      priceBooking(tour, { adults: 4, children: 2, infants: 1, isPrivate: true }),
    );
    expect(price.lines[0]).toEqual({
      kind: 'PRIVATE',
      label: 'Private trip',
      quantity: 1,
      unitAmount: 900000,
      amount: 900000,
    });
    expect(price).toMatchObject({
      listPriceAmount: 900000,
      payOnDayAmount: 120000,
      totalAmount: 1020000,
    });
  });

  it('replaces the price with an override and still adds fees paid on the day', () => {
    const price = priced(
      priceBooking(
        tour,
        { adults: 4, children: 0, infants: 0, isPrivate: false },
        { amount: 400000, reason: 'Hotel net rate' },
      ),
    );
    expect(price).toMatchObject({
      listPriceAmount: 560000,
      priceAmount: 400000,
      payOnDayAmount: 80000,
      totalAmount: 480000,
      overrideReason: 'Hotel net rate',
    });
  });

  it('accepts an override of zero', () => {
    const price = priced(
      priceBooking(
        tour,
        { adults: 1, children: 0, infants: 0, isPrivate: false },
        { amount: 0, reason: 'Complimentary' },
      ),
    );
    expect(price.totalAmount).toBe(20000);
  });

  it.each([
    [
      { ...tour, childPrice: null },
      { adults: 1, children: 1, infants: 0, isPrivate: false },
      'NO_CHILDREN',
    ],
    [
      { ...tour, infantPrice: null },
      { adults: 1, children: 0, infants: 1, isPrivate: false },
      'NO_INFANTS',
    ],
    [
      { ...tour, privatePrice: null },
      { adults: 1, children: 0, infants: 0, isPrivate: true },
      'NO_PRIVATE',
    ],
  ] as const)('refuses what the service does not offer (%#)', (service, party, refusal) => {
    const result = priceBooking(service, party);
    expect(result).toMatchObject({ ok: false, refusal });
  });

  it('refuses children and infants on a private trip of a service that does not take them', () => {
    expect(
      priceBooking(
        { ...tour, childPrice: null },
        { adults: 1, children: 1, infants: 0, isPrivate: true },
      ),
    ).toMatchObject({ ok: false, refusal: 'NO_CHILDREN' });
    expect(
      priceBooking(
        { ...tour, infantPrice: null },
        { adults: 1, children: 0, infants: 1, isPrivate: true },
      ),
    ).toMatchObject({ ok: false, refusal: 'NO_INFANTS' });
  });

  it('refuses shared seats on a private-only tour (ADR-0014)', () => {
    const privateOnly = {
      ...tour,
      joinerEnabled: false,
      adultPrice: null,
      childPrice: null,
      infantPrice: null,
    };
    const result = priceBooking(privateOnly, {
      adults: 2,
      children: 0,
      infants: 0,
      isPrivate: false,
    });
    expect(result).toEqual({
      ok: false,
      refusal: 'NO_SHARED',
      message: 'This tour is private only. Book it as a private trip.',
    });
  });

  it('takes every age on a private-only tour, priced per group (ADR-0014)', () => {
    const privateOnly = {
      ...tour,
      joinerEnabled: false,
      adultPrice: null,
      childPrice: null,
      infantPrice: null,
    };
    const price = priced(
      priceBooking(privateOnly, { adults: 2, children: 2, infants: 1, isPrivate: true }),
    );
    expect(price.lines[0]).toEqual({
      kind: 'PRIVATE',
      label: 'Private trip',
      quantity: 1,
      unitAmount: 900000,
      amount: 900000,
    });
    expect(price.listPriceAmount).toBe(900000);
  });

  describe('private rates by group size (owner decision 2026-12-18)', () => {
    const tiered: PricedService = {
      ...tour,
      privatePrice: null,
      privateTiers: [
        { upTo: 2, amount: 200000 },
        { upTo: 4, amount: 350000 },
      ],
      fees: [],
    };
    const party = (adults: number, children = 0, infants = 0) => ({
      adults,
      children,
      infants,
      isPrivate: true,
    });

    it('charges the first rate that fits the adults and children, infants not counted', () => {
      expect(priced(priceBooking(tiered, party(1))).lines).toEqual([
        {
          kind: 'PRIVATE',
          label: 'Private trip, up to 2 guests',
          quantity: 1,
          unitAmount: 200000,
          amount: 200000,
        },
      ]);
      expect(priced(priceBooking(tiered, party(2, 0, 2))).priceAmount).toBe(200000);
      expect(priced(priceBooking(tiered, party(2, 1))).priceAmount).toBe(350000);
      expect(priced(priceBooking(tiered, party(2, 2))).lines[0]?.label).toBe(
        'Private trip, up to 4 guests',
      );
    });

    it('refuses a group larger than the last rate', () => {
      expect(priceBooking(tiered, party(3, 2))).toEqual({
        ok: false,
        refusal: 'PRIVATE_GROUP_TOO_LARGE',
        message: 'Private rates go up to 4 guests. For a larger group, contact the business.',
      });
    });

    it('books a larger group at an override, listed as the group price', () => {
      const price = priced(
        priceBooking(tiered, party(5, 1), { amount: 500000, reason: 'Group of six' }),
      );
      expect(price.lines[0]).toEqual({
        kind: 'PRIVATE',
        label: 'Private trip, 6 guests',
        quantity: 1,
        unitAmount: 500000,
        amount: 500000,
      });
      expect(price).toMatchObject({ priceAmount: 500000, overrideReason: 'Group of six' });
    });

    it('takes every age on a private-only tour with rates', () => {
      const privateOnly = { ...tiered, joinerEnabled: false, adultPrice: null, childPrice: null };
      expect(priced(priceBooking(privateOnly, party(1, 1, 1))).priceAmount).toBe(200000);
    });

    it('refuses a private trip when the tour has no private option', () => {
      expect(priceBooking({ ...tiered, privateTiers: [] }, party(2))).toMatchObject({
        refusal: 'NO_PRIVATE',
      });
    });
  });

  describe('a transfer (ADR-0020)', () => {
    const transfer: PricedService = { ...tour, kind: 'TRANSFER', fees: [] };
    const whole = { adults: 3, children: 0, infants: 0, isPrivate: true };

    it('lists a private booking as the whole vehicle', () => {
      expect(priced(priceBooking(transfer, whole)).lines).toEqual([
        {
          kind: 'PRIVATE',
          label: 'Whole vehicle',
          quantity: 1,
          unitAmount: 900000,
          amount: 900000,
        },
      ]);
    });

    it('words rates by group size and their refusals for the vehicle', () => {
      const tiered: PricedService = {
        ...transfer,
        privatePrice: null,
        privateTiers: [{ upTo: 4, amount: 350000 }],
      };
      expect(priced(priceBooking(tiered, whole)).lines[0]?.label).toBe(
        'Whole vehicle, up to 4 guests',
      );
      expect(
        priced(
          priceBooking(tiered, { ...whole, adults: 6 }, { amount: 500000, reason: 'Big group' }),
        ).lines[0]?.label,
      ).toBe('Whole vehicle, 6 guests');
      expect(priceBooking(tiered, { ...whole, adults: 6 })).toMatchObject({
        refusal: 'PRIVATE_GROUP_TOO_LARGE',
        message: 'Whole-vehicle rates go up to 4 guests. For a larger group, contact the business.',
      });
      expect(priceBooking({ ...tiered, privateTiers: [] }, whole)).toMatchObject({
        refusal: 'NO_PRIVATE',
        message: 'This transfer cannot be booked as the whole vehicle.',
      });
      expect(
        priceBooking({ ...transfer, joinerEnabled: false }, { ...whole, isPrivate: false }),
      ).toMatchObject({
        refusal: 'NO_SHARED',
        message: 'This transfer is whole vehicle only. Book the whole vehicle.',
      });
    });
  });

  it('refuses totals over the booking maximum', () => {
    const result = priceBooking(
      { ...tour, adultPrice: 100_000_000, fees: [] },
      { adults: 11, children: 0, infants: 0, isPrivate: false },
    );
    expect(result).toMatchObject({ ok: false, refusal: 'TOO_LARGE' });
    const atMax = priceBooking(
      { ...tour, adultPrice: 100_000_000, fees: [] },
      { adults: 10, children: 0, infants: 0, isPrivate: false },
    );
    expect(atMax.ok && atMax.price.totalAmount).toBe(BOOKING_AMOUNT_MAX_MINOR);
  });
});

describe('seatsFor', () => {
  it('counts everyone aboard, infants included, or every seat when private', () => {
    expect(seatsFor({ adults: 2, children: 1, infants: 1, isPrivate: false }, 20)).toBe(4);
    expect(seatsFor({ adults: 2, children: 1, infants: 1, isPrivate: true }, 20)).toBe(20);
  });
});
