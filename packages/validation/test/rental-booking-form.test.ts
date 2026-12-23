import { describe, expect, it } from 'vitest';
import { emptyRentalBookingForm, rentalBookingFormSchema } from '../src/booking-forms';

const KEY = '019a0000-0000-7000-8000-0000000000aa';
const SERVICE = '019a0000-0000-7000-8000-0000000000bb';

function filled(over: Record<string, string> = {}) {
  return {
    ...emptyRentalBookingForm(KEY, SERVICE),
    date: '2027-03-01',
    startTime: '09:00',
    unit: 'DAY' as const,
    length: '2',
    count: '3',
    guests: '5',
    source: 'WALK_IN',
    guestName: 'Ben Ocampo',
    guestPhone: '+63 918 555 0142',
    ...over,
  };
}

// The staff New booking form for a rental (ADR-0021, task 7).
describe('rentalBookingFormSchema', () => {
  it('turns the form into the rental booking request', () => {
    const parsed = rentalBookingFormSchema.parse(filled({ guestEmail: ' Ben@Example.com ' }));
    expect(parsed).toMatchObject({
      idempotencyKey: KEY,
      serviceId: SERVICE,
      date: '2027-03-01',
      startTime: '09:00',
      unit: 'DAY',
      length: 2,
      count: 3,
      guests: 5,
      source: 'WALK_IN',
      sourceNote: '',
      notes: '',
      guest: { name: 'Ben Ocampo', phone: '+63 918 555 0142', email: 'ben@example.com' },
    });
  });

  it('leaves the email out when none is typed', () => {
    const parsed = rentalBookingFormSchema.parse(filled());
    expect(parsed.guest).not.toHaveProperty('email');
  });

  it('puts each error on its field', () => {
    const result = rentalBookingFormSchema.safeParse(
      filled({ startTime: '', count: 'two', guestName: '', source: '' }),
    );
    expect(result.success).toBe(false);
    const paths = result.error!.issues.map((i) => i.path.join('.'));
    expect(paths).toEqual(expect.arrayContaining(['startTime', 'count', 'guestName', 'source']));
  });

  it('refuses more than a day of hours', () => {
    const result = rentalBookingFormSchema.safeParse(filled({ unit: 'HOUR', length: '25' }));
    expect(result.success).toBe(false);
    expect(result.error!.issues[0]).toMatchObject({
      path: ['length'],
      message: 'Use at most 24 hours.',
    });
  });
});
