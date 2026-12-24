import { describe, expect, it } from 'vitest';
import {
  bookingFormSchema,
  editBookingForm,
  editBookingFormSchema,
  emptyBookingForm,
  emptyGuestBookingForm,
  emptyPaymentForm,
  guestBookingFormSchema,
  guestRequestFormSchema,
  paymentFormSchema,
} from '../src/booking-forms';
import { updateBookingRequestSchema } from '../src/bookings';
import { departureKey } from '../src/departures';

const KEY = '019a0000-0000-7000-8000-0000000000aa';
const DEPARTURE = '019a0000-0000-7000-8000-0000000000bb';

function filled(extra: Record<string, unknown> = {}) {
  return {
    ...emptyBookingForm(KEY, DEPARTURE),
    adults: '2',
    infants: '1',
    source: 'HOTEL',
    sourceNote: 'Hotel Rosario',
    guestName: ' Maria Santos ',
    guestPhone: '0917 123 4567',
    ...extra,
  };
}

function errors(result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) {
  // The first message per field, as the form shows it.
  const first: Record<string, string> = {};
  for (const issue of result.error?.issues ?? []) first[issue.path.join('.')] ??= issue.message;
  return first;
}

describe('bookingFormSchema', () => {
  it('turns the form into the API request', () => {
    expect(bookingFormSchema.parse(filled({ guestEmail: 'Maria@Example.test' }))).toEqual({
      idempotencyKey: KEY,
      departureId: DEPARTURE,
      adults: 2,
      children: 0,
      infants: 1,
      isPrivate: false,
      source: 'HOTEL',
      sourceNote: 'Hotel Rosario',
      guest: { name: 'Maria Santos', phone: '0917 123 4567', email: 'maria@example.test' },
      notes: '',
    });
  });

  it('asks a transfer booking for its pick-up place and sends the places (ADR-0020)', () => {
    expect(
      bookingFormSchema.safeParse(filled({ transfer: true })).error?.issues.map((i) => i.path[0]),
    ).toEqual(['pickupPlace']);
    expect(
      bookingFormSchema.parse(
        filled({ transfer: true, pickupPlace: ' Hotel Centro ', dropoffPlace: '' }),
      ),
    ).toMatchObject({ pickupPlace: 'Hotel Centro' });
    const tour = bookingFormSchema.parse(filled({ pickupPlace: 'Ignored' }));
    expect(tour).not.toHaveProperty('pickupPlace');
  });

  it('leaves out an empty email and adds an override only when switched on', () => {
    const plain = bookingFormSchema.parse(filled({ overrideAmount: '100', overrideReason: 'x' }));
    expect(plain.guest).not.toHaveProperty('email');
    expect(plain).not.toHaveProperty('priceOverride');
    const overridden = bookingFormSchema.parse(
      filled({ override: true, overrideAmount: '4,000.50', overrideReason: ' Agent rate ' }),
    );
    expect(overridden.priceOverride).toEqual({ amount: 400050, reason: 'Agent rate' });
    expect(
      bookingFormSchema.parse(
        filled({ override: true, overrideAmount: '0', overrideReason: 'Free' }),
      ).priceOverride?.amount,
    ).toBe(0);
  });

  it('puts each error on its field', () => {
    const result = bookingFormSchema.safeParse({
      ...emptyBookingForm(KEY),
      adults: '0',
      children: 'two',
      guestEmail: 'nope',
      override: true,
    });
    expect(errors(result)).toMatchObject({
      departure: 'Pick a departure.',
      adults: 'Add at least one adult.',
      children: 'Enter a whole number.',
      source: 'Pick where the booking came from.',
      guestName: "Enter the guest's name.",
      guestPhone: 'Enter a phone number.',
      guestEmail: 'Enter a valid email address.',
      overrideAmount: 'Enter the price to charge.',
      overrideReason: 'Give a reason for the price.',
    });
  });

  it('refuses a malformed override amount', () => {
    const result = bookingFormSchema.safeParse(
      filled({ override: true, overrideAmount: '1.234', overrideReason: 'x' }),
    );
    expect(errors(result)['overrideAmount']).toBe('Enter an amount such as 1400 or 1,400.50.');
  });
});

describe('paymentFormSchema', () => {
  it('turns pesos into centavos', () => {
    expect(
      paymentFormSchema.parse({
        ...emptyPaymentForm(KEY),
        amount: '1,500.25',
        method: 'GCASH',
        reference: ' 1012 345 ',
      }),
    ).toEqual({
      idempotencyKey: KEY,
      amount: 150025,
      method: 'GCASH',
      reference: '1012 345',
      note: '',
    });
  });

  it('refuses empty, zero and malformed amounts and a missing method', () => {
    expect(errors(paymentFormSchema.safeParse(emptyPaymentForm(KEY)))).toMatchObject({
      amount: 'Enter the amount.',
      method: 'Pick how it was paid.',
    });
    expect(
      errors(
        paymentFormSchema.safeParse({ ...emptyPaymentForm(KEY), amount: '0', method: 'CASH' }),
      )['amount'],
    ).toBe('Enter an amount above zero.');
    expect(
      errors(
        paymentFormSchema.safeParse({ ...emptyPaymentForm(KEY), amount: 'abc', method: 'CASH' }),
      )['amount'],
    ).toBe('Enter an amount such as 1400 or 1,400.50.');
  });
});

describe('guestBookingFormSchema', () => {
  const guest = (extra: Record<string, unknown> = {}) => ({
    ...emptyGuestBookingForm(KEY, DEPARTURE),
    adults: '2',
    children: '1',
    guestName: ' Juan Dela Cruz ',
    guestPhone: '0917 123 4567',
    ...extra,
  });

  it('turns the form into the public booking request, with no source or price', () => {
    expect(guestBookingFormSchema.parse(guest({ guestEmail: 'Juan@Example.test' }))).toEqual({
      idempotencyKey: KEY,
      departureId: DEPARTURE,
      adults: 2,
      children: 1,
      infants: 0,
      isPrivate: false,
      guest: { name: 'Juan Dela Cruz', phone: '0917 123 4567', email: 'juan@example.test' },
      notes: '',
      // The hosted page by default; the widget's form asks for its own page (ADR-0006).
      returnTo: 'page',
    });
    expect(guestBookingFormSchema.parse(guest()).guest).not.toHaveProperty('email');
  });

  it('sends an open date by its start (ADR-0015), and refuses a key that names neither', () => {
    const start = {
      serviceId: '0190a000-0000-7000-8000-000000000003',
      startsAt: '2027-03-01T00:00:00.000Z',
    };
    const request = guestBookingFormSchema.parse(
      guest({ departure: departureKey({ id: null, ...start }) }),
    );
    expect(request).toMatchObject({ start });
    expect(request).not.toHaveProperty('departureId');
    for (const departure of ['nope', `${start.serviceId}@tomorrow`, `x@${start.startsAt}`]) {
      expect(errors(guestBookingFormSchema.safeParse(guest({ departure })))).toEqual({
        departure: 'Pick a departure.',
      });
    }
  });

  it('sends a private trip when the guest chooses one (ADR-0014 decision 6)', () => {
    expect(emptyGuestBookingForm(KEY, DEPARTURE, true).isPrivate).toBe(true);
    expect(guestBookingFormSchema.parse(guest({ isPrivate: true })).isPrivate).toBe(true);
  });

  it("sends a transfer's pick-up and drop-off, and asks for the pick-up (ADR-0020)", () => {
    const transfer = (extra: Record<string, unknown> = {}) => guest({ transfer: true, ...extra });
    expect(emptyGuestBookingForm(KEY, DEPARTURE, false, true).transfer).toBe(true);
    expect(
      guestBookingFormSchema.parse(
        transfer({ pickupPlace: ' Hotel Covelandia ', dropoffPlace: ' Lio Beach ' }),
      ),
    ).toMatchObject({ pickupPlace: 'Hotel Covelandia', dropoffPlace: 'Lio Beach' });
    // An empty drop-off is left out.
    expect(
      guestBookingFormSchema.parse(transfer({ pickupPlace: 'Hotel Covelandia' })),
    ).not.toHaveProperty('dropoffPlace');
    expect(errors(guestBookingFormSchema.safeParse(transfer({ pickupPlace: '  ' })))).toEqual({
      pickupPlace: 'Enter where to pick you up.',
    });
    expect(
      errors(guestRequestFormSchema.safeParse(transfer({ guestEmail: 'juan@example.test' }))),
    ).toEqual({ pickupPlace: 'Enter where to pick you up.' });
    expect(
      errors(
        guestBookingFormSchema.safeParse(
          transfer({ pickupPlace: 'x'.repeat(201), dropoffPlace: 'y'.repeat(201) }),
        ),
      ),
    ).toHaveProperty('dropoffPlace');
  });

  it('sends no places for a tour, whatever the fields hold', () => {
    const request = guestBookingFormSchema.parse(
      guest({ pickupPlace: 'Hotel', dropoffPlace: 'X' }),
    );
    expect(request).not.toHaveProperty('pickupPlace');
    expect(request).not.toHaveProperty('dropoffPlace');
  });

  it('puts each error on its field, in words for the guest', () => {
    const result = guestBookingFormSchema.safeParse(
      guest({ adults: '0', guestName: ' ', guestPhone: 'call me', guestEmail: 'nope' }),
    );
    expect(errors(result)).toEqual({
      adults: 'Add at least one adult.',
      guestName: 'Enter your name.',
      guestPhone: 'Use digits, spaces, +, ( ) and - only.',
      guestEmail: 'Enter a valid email address.',
    });
  });
});

describe('guestRequestFormSchema (ADR-0004 decision 3)', () => {
  const base = {
    idempotencyKey: '0190a000-0000-7000-8000-000000000009',
    departure: '0190a000-0000-7000-8000-000000000002',
    adults: '2',
    children: '0',
    infants: '0',
    isPrivate: false,
    guestName: 'Juan',
    guestPhone: '0917 123 4567',
    guestEmail: '',
    notes: '',
    transfer: false,
    pickupPlace: '',
    dropoffPlace: '',
  };
  it('needs an email, since the business answers by email', () => {
    const result = guestRequestFormSchema.safeParse(base);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      'Enter your email: the business answers your request by email.',
    );
    expect(guestRequestFormSchema.safeParse({ ...base, guestEmail: 'nope' }).success).toBe(false);
    expect(
      guestRequestFormSchema.parse({ ...base, guestEmail: 'Juan@Example.test' }).guest.email,
    ).toBe('juan@example.test');
  });
});

describe('editBookingFormSchema', () => {
  const booking = {
    guest: { name: 'Juan Dela Cruz', phone: '0917 123 4567', email: null },
    sourceNote: 'Hotel Sol',
    notes: '',
    pickupPlace: null,
    dropoffPlace: null,
    departure: { routeFrom: null },
  };

  it('fills in from the booking and turns the form into the PATCH body', () => {
    const values = {
      ...editBookingForm(booking),
      guestEmail: ' Juan@Example.TEST ',
      notes: 'Vegan\nLate',
    };
    expect(editBookingFormSchema.parse(values)).toEqual({
      guest: { name: 'Juan Dela Cruz', phone: '0917 123 4567', email: 'juan@example.test' },
      sourceNote: 'Hotel Sol',
      notes: 'Vegan\nLate',
    });
  });

  it('sends a null email when it is emptied', () => {
    const values = {
      ...editBookingForm({ ...booking, guest: { ...booking.guest, email: 'a@b.test' } }),
      guestEmail: '',
    };
    expect(editBookingFormSchema.parse(values).guest.email).toBeNull();
  });

  it('puts each error on its field', () => {
    const result = editBookingFormSchema.safeParse({
      ...editBookingForm(booking),
      guestName: ' ',
      guestPhone: '12',
      guestEmail: 'not-an-email',
    });
    expect(result.success).toBe(false);
    const paths = result.error?.issues.map((i) => i.path.join('.'));
    expect(paths).toEqual(expect.arrayContaining(['guestName', 'guestPhone', 'guestEmail']));
  });

  it('sends no places for a rental booking, which has no departure (ADR-0021)', () => {
    const values = editBookingForm({ ...booking, departure: null });
    expect(editBookingFormSchema.parse(values)).toEqual({
      guest: expect.objectContaining({ name: booking.guest.name }) as object,
      sourceNote: booking.sourceNote,
      notes: booking.notes,
    });
  });

  describe('a transfer booking (ADR-0020)', () => {
    const transfer = {
      ...booking,
      pickupPlace: 'Hotel Centro',
      dropoffPlace: 'Port',
      departure: { routeFrom: 'Puerto Princesa' },
    };

    it('sends the places, and removes an emptied drop-off', () => {
      const values = { ...editBookingForm(transfer), pickupPlace: ' Airport ', dropoffPlace: '' };
      expect(editBookingFormSchema.parse(values)).toMatchObject({
        pickupPlace: 'Airport',
        dropoffPlace: null,
      });
    });

    it('keeps the pick-up place', () => {
      const result = editBookingFormSchema.safeParse({
        ...editBookingForm(transfer),
        pickupPlace: ' ',
      });
      expect(result.error?.issues.map((i) => [i.path.join('.'), i.message])).toEqual([
        ['pickupPlace', 'Enter where to pick the guest up.'],
      ]);
    });

    it('sends no places for a tour booking', () => {
      const output = editBookingFormSchema.parse(editBookingForm(booking));
      expect(output).not.toHaveProperty('pickupPlace');
      expect(output).not.toHaveProperty('dropoffPlace');
    });
  });
});

describe('updateBookingRequestSchema', () => {
  const body = {
    guest: { name: 'Juan', phone: '0917 123 4567', email: null },
    sourceNote: '',
    notes: '',
  };

  it('accepts the guest and notes', () => {
    expect(updateBookingRequestSchema.parse(body)).toEqual(body);
  });

  it('refuses fields that move seats, money or status, and missing fields', () => {
    for (const extra of [
      { adults: 3 },
      { status: 'CANCELLED' },
      { source: 'ONLINE' },
      { departureId: 'x' },
    ]) {
      expect(updateBookingRequestSchema.safeParse({ ...body, ...extra }).success).toBe(false);
    }
    expect(
      updateBookingRequestSchema.safeParse({ ...body, guest: { ...body.guest, extra: 1 } }).success,
    ).toBe(false);
    expect(updateBookingRequestSchema.safeParse({ guest: body.guest }).success).toBe(false);
  });
});
