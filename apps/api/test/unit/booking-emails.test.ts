import type { BookingDetail } from '@agova/validation';
import type { PrismaClient } from '@agova/db';
import { createMemorySender, type EmailSender } from '@agova/notifications';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { emailMoney, newOnlineBookingEmail } from '../../src/bookings/emails';
import { notifyNewOnlineBooking, type BookingNotifier } from '../../src/public/notify';
import { FixedWindowLimiter } from '../../src/public/rate-limit';

function booking(overrides: Partial<BookingDetail> = {}): BookingDetail {
  return {
    id: '0190a000-0000-7000-8000-000000000001',
    reference: 'ABCD2345',
    status: 'CONFIRMED',
    holdExpiresAt: null,
    departure: {
      id: '0190a000-0000-7000-8000-000000000002',
      serviceId: '0190a000-0000-7000-8000-000000000003',
      serviceName: 'Island Hopping Tour A',
      startsAt: '2026-12-08T00:00:00.000Z',
      localDate: '2026-12-08',
      localTime: '08:00',
    },
    adults: 2,
    children: 1,
    infants: 0,
    isPrivate: false,
    seatsHeld: 3,
    source: 'ONLINE',
    sourceNote: '',
    guest: { name: 'Ana Reyes', phone: '0917 123 4567', email: 'ana@example.test' },
    notes: '',
    currency: 'PHP',
    price: {
      serviceName: 'Island Hopping Tour A',
      lines: [],
      listPriceAmount: 380000,
      priceAmount: 380000,
      includedFeesAmount: 0,
      payOnDayAmount: 60000,
      totalAmount: 440000,
      overrideReason: null,
    },
    depositAmount: null,
    payment: {
      amountDue: 440000,
      paidAmount: 0,
      refundedAmount: 0,
      balanceAmount: 440000,
      status: 'UNPAID',
    },
    createdAt: '2026-12-07T01:00:00.000Z',
    createdBy: null,
    history: [],
    payments: [],
    ...overrides,
  };
}

const url = 'https://app.example.test/o/org-1/bookings/booking-1';

describe('newOnlineBookingEmail', () => {
  it('has the shared layout: details as rows, a button to the booking, guest text escaped', () => {
    const { html } = newOnlineBookingEmail('owner@example.test', {
      organizationName: 'El Nido Tours',
      booking: booking({
        guest: { name: 'Ana <script>x</script>', phone: '0917 123 4567', email: null },
      }),
      url,
    });
    expect(html).toContain('>AGOVA<');
    expect(html).toContain('>Reference<');
    expect(html).toContain('>ABCD2345<');
    expect(html).toContain(`href="${url}"`);
    expect(html).not.toContain('<script>');
    expect(html).toContain('Ana &lt;script&gt;');
  });

  it('tells the business what was booked, by whom, and links to the booking', () => {
    const message = newOnlineBookingEmail('owner@example.test', {
      organizationName: 'El Nido Tours',
      booking: booking(),
      url,
    });
    expect(message.to).toBe('owner@example.test');
    expect(message.subject).toBe(
      'New online booking: Island Hopping Tour A, 8 Dec 2026, 08:00 (ABCD2345)',
    );
    expect(message.text).toContain('A guest booked online with El Nido Tours.');
    expect(message.text).toContain('Party: 2 adults, 1 child');
    expect(message.text).toContain('Guest: Ana Reyes');
    expect(message.text).toContain('Phone: 0917 123 4567');
    expect(message.text).toContain('Email: ana@example.test');
    expect(message.text).toContain('To pay on the day: PHP 4,400.00');
    expect(message.text.endsWith(`Open the booking:\n${url}`)).toBe(true);
    expect(message.text).not.toContain('notes');
  });

  it('leaves out a missing email and says there are notes without quoting them', () => {
    const message = newOnlineBookingEmail('owner@example.test', {
      organizationName: 'El Nido Tours',
      booking: booking({
        guest: { name: 'Ana', phone: '0917 123 4567', email: null },
        notes: 'Pick us up at https://evil.example.test',
        adults: 1,
        children: 0,
        infants: 2,
      }),
      url,
    });
    expect(message.text).not.toContain('Email:');
    expect(message.text).toContain('Party: 1 adult, 2 infants');
    expect(message.text).toContain('This guest added notes. Open the booking to read them.');
    expect(message.text).not.toContain('evil');
  });

  it('keeps guest-written text on one line and short', () => {
    const message = newOnlineBookingEmail('owner@example.test', {
      organizationName: 'El Nido\nTours',
      booking: booking({
        guest: {
          name: `Ana\r\nBcc: someone\u202E${'x'.repeat(300)}`,
          phone: '0917 123 4567',
          email: null,
        },
      }),
      url,
    });
    const guestLine = message.text.split('\n').find((line) => line.startsWith('Guest: '))!;
    expect(guestLine.startsWith('Guest: Ana Bcc: someone x')).toBe(true);
    expect(guestLine.length).toBeLessThanOrEqual('Guest: '.length + 100);
    expect(message.text).not.toContain('\u202E');
    expect(message.text).not.toMatch(/^Bcc:/m);
    expect(message.subject).not.toMatch(/[\r\n]/);
  });
});

describe('a guest name that looks like a link', () => {
  it.each([
    'Payment failed, verify at evil.example/login',
    'https://evil.example.test',
    'see www.example',
    'Juan juan.example.com',
  ])('is not shown: %j', (name) => {
    const message = newOnlineBookingEmail('owner@example.test', {
      organizationName: 'El Nido Tours',
      booking: booking({ guest: { name, phone: '0917 123 4567', email: null } }),
      url,
    });
    expect(message.text).toContain('Guest: (open the booking to see the name)');
    expect(message.text).not.toContain(name);
  });

  it.each(['Juan Dela Cruz', 'Ma. Teresa Santos', 'J. P. Rizal', "O'Brien-Lim Jr."])(
    'is shown as written: %j',
    (name) => {
      const message = newOnlineBookingEmail('owner@example.test', {
        organizationName: 'El Nido Tours',
        booking: booking({ guest: { name, phone: '0917 123 4567', email: null } }),
        url,
      });
      expect(message.text).toContain(`Guest: ${name}`);
    },
  );
});

describe('emailMoney', () => {
  it.each([
    [0, 'PHP 0.00'],
    [5, 'PHP 0.05'],
    [140050, 'PHP 1,400.50'],
    [123456789, 'PHP 1,234,567.89'],
  ])('%i minor units is %j', (minor, text) => {
    expect(emailMoney(minor, 'PHP')).toBe(text);
  });
});

describe('notifyNewOnlineBooking', () => {
  const organization = { id: 'org-1', name: 'El Nido Tours' };
  const members = [
    { user: { email: 'owner@example.test' } },
    { user: { email: 'admin@example.test' } },
  ];
  const db = {
    membership: { findMany: () => Promise.resolve(members) },
  } as unknown as PrismaClient;

  function logger() {
    const lines: string[] = [];
    const log = pino({ level: 'info' }, { write: (line: string) => void lines.push(line) });
    return { log, lines };
  }

  function notifier(sender: EmailSender, max = 30): BookingNotifier {
    return {
      db,
      sender,
      webOrigin: 'https://app.example.test',
      limiter: new FixedWindowLimiter({ max, windowMs: 3_600_000 }),
    };
  }

  it('never throws, even when the sender throws before returning a promise', async () => {
    const { log, lines } = logger();
    const sender: EmailSender = {
      send: () => {
        throw new Error('boom');
      },
    };
    await expect(
      notifyNewOnlineBooking(notifier(sender), organization, booking(), log),
    ).resolves.toBeUndefined();
    expect(lines.join('')).toContain('"booking.notification_failed"');
    expect(lines.join('')).toContain('"failed":2');
  });

  it('never throws when finding the recipients fails', async () => {
    const { log, lines } = logger();
    const broken = {
      db: {
        membership: { findMany: () => Promise.reject(new Error('db down')) },
      } as unknown as PrismaClient,
      sender: createMemorySender(),
      webOrigin: 'https://app.example.test',
      limiter: new FixedWindowLimiter({ max: 30, windowMs: 3_600_000 }),
    };
    await expect(
      notifyNewOnlineBooking(broken, organization, booking(), log),
    ).resolves.toBeUndefined();
    expect(lines.join('')).toContain('"booking.notification_failed"');
    expect(lines.join('')).not.toContain('db down');
  });

  it('stops emailing an organization past its hourly limit, and says so in the log', async () => {
    const { log, lines } = logger();
    const sender = createMemorySender();
    const n = notifier(sender, 2);
    for (let i = 0; i < 3; i++) await notifyNewOnlineBooking(n, organization, booking(), log);
    expect(sender.sent).toHaveLength(4);
    expect(lines.join('')).toContain('"booking.notification_suppressed"');
    // Another organization has its own allowance.
    await notifyNewOnlineBooking(n, { id: 'org-2', name: 'Coron Tours' }, booking(), log);
    expect(sender.sent).toHaveLength(6);
  });
});
