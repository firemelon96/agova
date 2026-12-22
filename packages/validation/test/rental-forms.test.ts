import { describe, expect, it } from 'vitest';
import {
  EMPTY_RENTAL_FORM,
  minuteToTimeInput,
  rentalFormSchema,
  rentalToFormValues,
  type RentalFormValues,
} from '../src/service-forms';
import type { Service } from '../src/services';

// The rental form (ADR-0021 decision 5; NewRental and RentalService boards).

const scooter: RentalFormValues = {
  ...EMPTY_RENTAL_FORM,
  name: 'Scooter',
  itemCount: '6',
  guestsPerUnit: '2',
  dailyPrice: '500',
  depositPercent: '30',
  place: 'Front desk, Calle Hama, El Nido',
  heldAtPickup: 'Driver’s licence or ₱2,000 cash per scooter',
};

function issues(values: RentalFormValues): Record<string, string> {
  const result = rentalFormSchema.safeParse(values);
  if (result.success) return {};
  return Object.fromEntries(result.error.issues.map((i) => [i.path.join('.'), i.message]));
}

describe('rentalFormSchema', () => {
  it('turns a rental by the day into the create request, in centavos and minutes', () => {
    expect(rentalFormSchema.parse(scooter)).toEqual({
      name: 'Scooter',
      description: '',
      itemCount: 6,
      guestsPerUnit: 2,
      hourlyPrice: null,
      minHours: null,
      dailyPrice: 50000,
      minDays: 1,
      depositPercent: 30,
      place: 'Front desk, Calle Hama, El Nido',
      heldAtPickup: 'Driver’s licence or ₱2,000 cash per scooter',
      opensAtMinute: 420,
      closesAtMinute: 1140,
    });
  });

  it('sends only the hour fields for a rental by the hour, and both for both', () => {
    const byHour = { ...scooter, rentedBy: 'HOUR' as const, hourlyPrice: '200', minHours: '2' };
    expect(rentalFormSchema.parse(byHour)).toMatchObject({
      hourlyPrice: 20000,
      minHours: 2,
      dailyPrice: null,
      minDays: null,
    });
    expect(rentalFormSchema.parse({ ...byHour, rentedBy: 'BOTH' })).toMatchObject({
      hourlyPrice: 20000,
      minHours: 2,
      dailyPrice: 50000,
      minDays: 1,
    });
  });

  it('asks for the price of each way it is rented', () => {
    expect(issues({ ...scooter, rentedBy: 'BOTH', dailyPrice: '' })).toMatchObject({
      hourlyPrice: 'Enter the price per hour.',
      dailyPrice: 'Enter the price per day.',
    });
    expect(issues({ ...scooter, minDays: '' })).toMatchObject({
      minDays: 'Enter the shortest rental.',
    });
  });

  it('closes after it opens, and fits the shortest hour rental in the day', () => {
    expect(issues({ ...scooter, opensAt: '19:00', closesAt: '07:00' })).toEqual({
      closesAt: 'Close after it opens.',
    });
    expect(
      issues({
        ...scooter,
        rentedBy: 'HOUR',
        hourlyPrice: '200',
        minHours: '13',
      }),
    ).toEqual({ minHours: 'The shortest hour rental must fit between opening and closing.' });
  });

  it('reads closing at 00:00 as midnight', () => {
    expect(rentalFormSchema.parse({ ...scooter, closesAt: '00:00' })).toMatchObject({
      closesAtMinute: 1440,
    });
    expect(minuteToTimeInput(1440)).toBe('00:00');
    expect(minuteToTimeInput(450)).toBe('07:30');
  });

  it('keeps the limits of the API', () => {
    expect(issues({ ...scooter, itemCount: '201' })).toEqual({ itemCount: 'Use at most 200.' });
    expect(issues({ ...scooter, guestsPerUnit: '0' })).toEqual({
      guestsPerUnit: 'Use at least 1 guest.',
    });
    expect(issues({ ...scooter, opensAt: '07:15' })).toEqual({
      opensAt: 'Use the hour or the half hour.',
    });
    expect(issues({ ...scooter, place: ' ' })).toEqual({
      place: 'Enter where guests pick up and return.',
    });
  });

  it('turns a saved rental back into the same form values', () => {
    const request = rentalFormSchema.parse({
      ...scooter,
      rentedBy: 'BOTH',
      hourlyPrice: '200.50',
      minHours: '2',
    });
    const service = {
      kind: 'RENTAL',
      name: request.name,
      description: request.description,
      depositPercent: request.depositPercent,
      rental: {
        itemCount: request.itemCount,
        guestsPerUnit: request.guestsPerUnit,
        hourlyPrice: request.hourlyPrice,
        dailyPrice: request.dailyPrice,
        minHours: request.minHours,
        minDays: request.minDays,
        opensAtMinute: request.opensAtMinute,
        closesAtMinute: request.closesAtMinute,
        place: request.place,
        heldAtPickup: request.heldAtPickup,
      },
    } as unknown as Service;
    expect(rentalToFormValues(service)).toEqual({
      ...scooter,
      rentedBy: 'BOTH',
      hourlyPrice: '200.50',
      minHours: '2',
    });
  });
});
