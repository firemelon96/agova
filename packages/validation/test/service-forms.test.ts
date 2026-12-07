import { describe, expect, it } from 'vitest';
import {
  EMPTY_SERVICE_FORM,
  feesToFormValues,
  formatMoneyInput,
  parseMoneyInput,
  serviceFeesFormSchema,
  serviceFormSchema,
  serviceToFormValues,
} from '../src/service-forms';
import { createServiceRequestSchema, type Service } from '../src/services';

describe('parseMoneyInput', () => {
  it.each([
    ['1400', 140000],
    ['1,400.50', 140050],
    ['1400.5', 140050],
    [' 0 ', 0],
    ['0.01', 1],
    ['1,000,000', 100000000],
    ['0.10', 10],
  ])('reads %j as %d centavos', (text, minor) => {
    expect(parseMoneyInput(text)).toBe(minor);
  });

  it('reads an empty field as null', () => {
    expect(parseMoneyInput('  ')).toBeNull();
  });

  it.each(['1.234', '-5', '1,40', '₱100', '1e3', '12,34.5', '.5', '1.', 'abc'])(
    'refuses %j',
    (text) => {
      expect(parseMoneyInput(text)).toBeUndefined();
    },
  );

  it('round-trips with formatMoneyInput', () => {
    for (const minor of [0, 1, 10, 99, 100, 140050, 100000000]) {
      expect(parseMoneyInput(formatMoneyInput(minor))).toBe(minor);
    }
    expect(formatMoneyInput(140000)).toBe('1400');
    expect(formatMoneyInput(140005)).toBe('1400.05');
    expect(formatMoneyInput(null)).toBe('');
  });
});

const filled = {
  ...EMPTY_SERVICE_FORM,
  name: ' Tour A ',
  durationHours: '8',
  durationMinutes: '30',
  defaultCapacity: '20',
  adultPrice: '1,400',
  infantPrice: '0',
};

describe('serviceFormSchema', () => {
  it('produces a valid API request in centavos and minutes', () => {
    const output = serviceFormSchema.parse(filled);
    expect(output).toEqual({
      name: 'Tour A',
      description: '',
      durationMinutes: 510,
      defaultCapacity: 20,
      adultPrice: 140000,
      childPrice: null,
      infantPrice: 0,
      privatePrice: null,
      confirmationMode: 'INSTANT',
      depositPercent: null,
    });
    expect(createServiceRequestSchema.parse(output)).toEqual(output);
  });

  it.each([
    ['30', 30],
    [' 30 % ', 30],
    ['1', 1],
    ['100%', 100],
    ['', null],
  ])('reads the deposit %j as %j', (depositPercent, expected) => {
    expect(serviceFormSchema.parse({ ...filled, depositPercent }).depositPercent).toBe(expected);
  });

  it.each([
    [{ adultPrice: '' }, 'adultPrice', 'Enter a price.'],
    [{ childPrice: '12.345' }, 'childPrice', 'such as 1400'],
    [{ privatePrice: '1,000,000.01' }, 'privatePrice', 'too large'],
    [{ durationHours: '0', durationMinutes: '0' }, 'durationHours', 'between 1 minute'],
    [{ durationHours: '169' }, 'durationHours', 'between 1 minute'],
    [{ durationMinutes: '60' }, 'durationMinutes', '0 to 59'],
    [{ durationHours: '1.5' }, 'durationHours', 'whole hours'],
    [{ defaultCapacity: '0' }, 'defaultCapacity', 'at least 1'],
    [{ defaultCapacity: '' }, 'defaultCapacity', 'whole number'],
    [{ depositPercent: '0' }, 'depositPercent', 'at least 1%'],
    [{ depositPercent: '101' }, 'depositPercent', 'at most 100%'],
    [{ depositPercent: '12.5' }, 'depositPercent', 'whole percentage'],
    [{ depositPercent: '-5' }, 'depositPercent', 'whole percentage'],
    [{ depositPercent: '1000' }, 'depositPercent', 'whole percentage'],
  ])('refuses %j', (change, path, message) => {
    const result = serviceFormSchema.safeParse({ ...filled, ...change });
    expect(result.success).toBe(false);
    const issue = result.error?.issues.find((i) => i.path[0] === path);
    expect(issue?.message).toContain(message);
  });

  it('turns a service back into the same form values', () => {
    const service: Service = {
      id: '019a0000-0000-7000-8000-000000000001',
      name: 'Tour A',
      description: 'Lagoons',
      status: 'DRAFT',
      confirmationMode: 'ON_REQUEST',
      durationMinutes: 510,
      defaultCapacity: 20,
      adultPrice: 140050,
      childPrice: null,
      infantPrice: 0,
      privatePrice: 900000,
      depositPercent: 30,
      fees: [
        {
          id: '019a0000-0000-7000-8000-000000000002',
          name: 'Eco fee',
          amount: 40000,
          collection: 'PAY_ON_DAY',
        },
      ],
      createdAt: '2026-12-06T00:00:00.000Z',
      updatedAt: '2026-12-06T00:00:00.000Z',
    };
    const values = serviceToFormValues(service);
    expect(values).toMatchObject({
      durationHours: '8',
      durationMinutes: '30',
      adultPrice: '1400.50',
      childPrice: '',
      depositPercent: '30',
    });
    expect(serviceFormSchema.parse(values)).toMatchObject({
      adultPrice: 140050,
      childPrice: null,
      infantPrice: 0,
      privatePrice: 900000,
      durationMinutes: 510,
      depositPercent: 30,
    });
    expect(serviceFeesFormSchema.parse(feesToFormValues(service))).toEqual({
      fees: [{ name: 'Eco fee', amount: 40000, collection: 'PAY_ON_DAY' }],
    });
  });
});

describe('serviceFeesFormSchema', () => {
  it('requires a name and an amount for each fee', () => {
    const result = serviceFeesFormSchema.safeParse({
      fees: [{ name: '', amount: '', collection: 'INCLUDED' }],
    });
    expect(result.error?.issues.map((i) => i.message)).toEqual([
      'Enter the fee name.',
      'Enter a price.',
    ]);
  });
});
