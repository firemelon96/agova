import { serviceFormSchema, type Service } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import { serviceFormValuesFor, serviceRequestFor } from '../src/lib/service-plan';

// The service form on each plan (ADR-0017, amended 2026-12-15).

const itinerary = [
  { day: 1, title: 'Arrival', description: '', activities: [], destinations: ['El Nido'] },
  { day: 2, title: 'Island hopping', description: '', activities: [], destinations: [] },
];
const inclusions = [{ category: 'MEAL' as const, description: 'Daily breakfast' }];

const packageTour: Service = {
  id: '019a0000-0000-7000-8000-000000000002',
  name: 'Coron 2-day package',
  description: 'Lagoons and lunch on the beach.',
  status: 'PUBLISHED',
  confirmationMode: 'INSTANT',
  kind: 'TOUR',
  routeFrom: null,
  routeTo: null,
  tourType: 'PACKAGE',
  durationMinutes: 2880,
  durationDays: 2,
  durationNights: 1,
  joinerEnabled: true,
  defaultCapacity: 20,
  adultPrice: 1400000,
  childPrice: null,
  infantPrice: 0,
  privatePrice: null,
  privateTiers: [],
  depositPercent: null,
  departurePeriods: [{ name: 'Morning', startTime: '08:00' }],
  itinerary,
  inclusions,
  operatingWeekdays: [1, 2, 3, 4, 5, 6, 7],
  fees: [],
  rental: null,
  accommodation: null,
  createdAt: '2026-12-06T00:00:00.000Z',
  updatedAt: '2026-12-06T00:00:00.000Z',
};

/** What the form sends for these values, as the form's own schema makes it. */
const output = (values: ReturnType<typeof serviceFormValuesFor>) => serviceFormSchema.parse(values);

describe('the service form on the Website plan', () => {
  it('shows and sends everything', () => {
    const values = serviceFormValuesFor(packageTour, true);
    expect(values.description).toBe(packageTour.description);
    expect(values.itinerary).toHaveLength(2);
    const body = serviceRequestFor(output(values), true);
    expect(body).toMatchObject({ description: packageTour.description, itinerary, inclusions });
  });
});

describe('the service form on the Booking page plan', () => {
  it('starts the hidden fields empty, so its checks never stop on them', () => {
    const values = serviceFormValuesFor(packageTour, false);
    expect(values).toMatchObject({ description: '', itinerary: [], inclusions: [] });
    expect(values.name).toBe(packageTour.name);
    // A package one day shorter than its saved itinerary still passes the form's checks.
    expect(serviceFormSchema.safeParse({ ...values, durationDays: '2' }).success).toBe(true);
  });

  it("never sends a description, nor a package's itinerary and inclusions, so the saved stay", () => {
    const body = serviceRequestFor(output(serviceFormValuesFor(packageTour, false)), false);
    expect(body).not.toHaveProperty('description');
    expect(body).not.toHaveProperty('itinerary');
    expect(body).not.toHaveProperty('inclusions');
    expect(body).toMatchObject({ name: packageTour.name, tourType: 'PACKAGE', durationDays: 2 });
  });

  it('sends a day tour with them empty, as a day tour must be', () => {
    const values = {
      ...serviceFormValuesFor(packageTour, false),
      tourType: 'DAY' as const,
      durationHours: '8',
    };
    const body = serviceRequestFor(output(values), false);
    expect(body).not.toHaveProperty('description');
    expect(body).toMatchObject({ tourType: 'DAY', itinerary: [], inclusions: [] });
  });

  it('creates a trip without a description', () => {
    const values = { ...serviceFormValuesFor(undefined, false), name: 'Tour A' };
    expect(values.description).toBe('');
    expect(
      serviceRequestFor(
        serviceFormSchema.parse({
          ...values,
          durationHours: '8',
          defaultCapacity: '20',
          adultPrice: '1400',
        }),
        false,
      ),
    ).not.toHaveProperty('description');
  });
});
