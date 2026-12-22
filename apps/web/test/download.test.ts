import { describe, expect, it } from 'vitest';
import { bookingsExportPath, guestListPath } from '../src/lib/bookings';
import { attachmentName } from '../src/lib/download';

const ORG = '01a28846-46ce-75d2-ac01-3366bb358c05';

describe('CSV download paths', () => {
  it('sends the list’s filters with the bookings export, and no page', () => {
    expect(
      bookingsExportPath(ORG, {
        from: '2030-06-01',
        to: '2030-06-30',
        serviceId: 'svc',
        status: ['CONFIRMED', 'PENDING'],
        q: 'Peña & co',
      }),
    ).toBe(
      `/api/v1/organizations/${ORG}/bookings/export?from=2030-06-01&to=2030-06-30&serviceId=svc&status=CONFIRMED%2CPENDING&q=Pe%C3%B1a+%26+co`,
    );
    expect(
      bookingsExportPath(ORG, { from: '2030-06-01', to: '2030-06-30', kind: 'TRANSFER' }),
    ).toBe(
      `/api/v1/organizations/${ORG}/bookings/export?from=2030-06-01&to=2030-06-30&kind=TRANSFER`,
    );
    expect(bookingsExportPath(ORG, { from: '2030-06-01', to: '2030-06-01' })).toBe(
      `/api/v1/organizations/${ORG}/bookings/export?from=2030-06-01&to=2030-06-01`,
    );
  });

  it('names one departure’s guest list', () => {
    expect(guestListPath(ORG, 'dep-1')).toBe(
      `/api/v1/organizations/${ORG}/departures/dep-1/guests`,
    );
  });
});

describe('attachmentName', () => {
  it('takes the API’s file name, never a path', () => {
    expect(attachmentName('attachment; filename="guests-2030-06-16-0800.csv"', 'x.csv')).toBe(
      'guests-2030-06-16-0800.csv',
    );
    expect(attachmentName('attachment; filename="../evil.csv"', 'x.csv')).toBe('x.csv');
    expect(attachmentName(null, 'x.csv')).toBe('x.csv');
  });
});
