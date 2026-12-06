import { describe, expect, it } from 'vitest';
import { departureSchema } from '../src/departures';
import { departureCapacityFormSchema, departureScheduleFormSchema } from '../src/departure-forms';

const SERVICE_ID = '019a0000-0000-7000-8000-000000000001';
const schema = departureScheduleFormSchema(SERVICE_ID);
const filled = {
  startDate: '2027-03-01',
  endDate: '',
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  times: [{ value: '13:30' }, { value: '08:00' }],
  capacity: '',
};

describe('departureScheduleFormSchema', () => {
  it('produces the API request, leaving out empty optional fields', () => {
    expect(schema.parse(filled)).toEqual({
      serviceId: SERVICE_ID,
      startDate: '2027-03-01',
      endDate: '2027-03-01',
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      times: ['08:00', '13:30'],
    });
    expect(
      schema.parse({ ...filled, endDate: '2027-03-31', weekdays: [6, 7], capacity: '12' }),
    ).toMatchObject({
      endDate: '2027-03-31',
      weekdays: [6, 7],
      capacity: 12,
    });
  });

  it.each([
    [{ startDate: '' }, 'Pick the first date.'],
    [{ endDate: '2027-02-01' }, 'on or after'],
    [{ endDate: '2027-12-31' }, 'at most 92 days'],
    [{ weekdays: [] }, 'at least one day'],
    [{ times: [] }, 'at least one start time'],
    [{ times: [{ value: '' }] }, 'Enter a time.'],
    [{ capacity: '0' }, 'at least 1 seat'],
    [{ capacity: 'ten' }, 'whole number'],
  ])('refuses %j', (change, message) => {
    const result = schema.safeParse({ ...filled, ...change });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.message).join(' | ')).toContain(message);
  });
});

describe('departureCapacityFormSchema', () => {
  it('reads a seat count', () => {
    expect(departureCapacityFormSchema.parse({ capacity: ' 25 ' })).toEqual({ capacity: 25 });
    expect(departureCapacityFormSchema.safeParse({ capacity: '501' }).success).toBe(false);
  });
});

describe('departureSchema', () => {
  const departure = {
    id: '019a0000-0000-7000-8000-000000000002',
    serviceId: SERVICE_ID,
    serviceName: 'Tour A',
    startsAt: '2027-03-01T00:00:00.000Z',
    localDate: '2027-03-01',
    localTime: '08:00',
    capacity: 20,
    seatsTaken: 0,
    seatsLeft: 20,
    isPrivate: false,
    status: 'SCHEDULED',
  };

  it('accepts what the API sends', () => {
    expect(departureSchema.safeParse(departure).success).toBe(true);
  });

  it.each([
    ['startsAt', '2027-03-01T08:00:00+08:00'],
    ['localDate', 'not a date'],
    ['localDate', '2027-02-30'],
    ['localTime', '25:00'],
  ])('refuses a malformed %s', (field, value) => {
    expect(departureSchema.safeParse({ ...departure, [field]: value }).success).toBe(false);
  });
});
