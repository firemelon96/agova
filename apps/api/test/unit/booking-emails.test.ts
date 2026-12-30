import type { BookingDetail } from '@agova/validation';
import type { PrismaClient } from '@agova/db';
import { createMemorySender, type EmailSender } from '@agova/notifications';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import {
  emailMoney,
  guestConfirmationEmail,
  guestRequestApprovedEmail,
  guestRequestDeclinedEmail,
  guestRequestExpiredEmail,
  guestRequestReceivedEmail,
  newOnlineBookingEmail,
} from '../../src/bookings/emails';
import { bookingLinkKey, bookingToken } from '../../src/public/bookings';
import {
  notifyBookingConfirmed,
  notifyGuestConfirmation,
  GUEST_CONFIRMATIONS_PER_DAY,
  inboxKey,
  notifyNewOnlineBooking,
  notifyRequestAnswered,
  notifyRequestExpired,
  notifyRequestReceived,
  type BookingNotifier,
} from '../../src/public/notify';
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
      periodName: null,
      serviceKind: 'TOUR',
      routeFrom: null,
      routeTo: null,
    },
    rental: null,
    stay: null,
    adults: 2,
    children: 1,
    infants: 0,
    isPrivate: false,
    seatsHeld: 3,
    source: 'ONLINE',
    sourceNote: '',
    guest: { name: 'Ana Reyes', phone: '0917 123 4567', email: 'ana@example.test' },
    notes: '',
    pickupPlace: null,
    dropoffPlace: null,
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
    request: null,
    createdAt: '2026-12-07T01:00:00.000Z',
    createdBy: null,
    history: [],
    payments: [],
    ...overrides,
  };
}

const url = 'https://app.example.test/o/org-1/bookings/booking-1';

const linkKey = bookingLinkKey('unit-test-link-secret-unit-test-link-secret');

/** The guest-email parts of a notifier, with generous limits unless given. */
function guestLimits(perOrganization = 30, perAddress = 3, perDay = 50) {
  return {
    linkKey,
    guestLimiter: new FixedWindowLimiter({ max: perOrganization, windowMs: 3_600_000 }),
    guestAddressLimiter: new FixedWindowLimiter({ max: perAddress, windowMs: 3_600_000 }),
    guestDailyLimiter: new FixedWindowLimiter({ max: perDay, windowMs: 24 * 3_600_000 }),
  };
}

describe('newOnlineBookingEmail', () => {
  it('has the shared layout: details as rows, a button to the booking, guest text escaped', () => {
    const { html } = newOnlineBookingEmail('owner@example.test', {
      organizationName: 'El Nido Tours',
      booking: booking({
        guest: { name: 'Ana <script>x</script>', phone: '0917 123 4567', email: null },
      }),
      url,
    });
    expect(html).toContain('>Kumpas<');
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
      ...guestLimits(),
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
      ...guestLimits(),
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

describe('guestConfirmationEmail (owner decisions, 2026-12-08)', () => {
  const guestUrl = 'https://app.example.test/b/el-nido/bookings/ABCD2345?t=token123';
  const email = (b: BookingDetail = booking()) =>
    guestConfirmationEmail('ana@example.test', {
      organizationName: 'El Nido Tours',
      timezone: 'Asia/Manila',
      booking: b,
      url: guestUrl,
    });

  it('confirms the trip, the time with its timezone, the party, what is left to pay, and links to the booking', () => {
    const message = email();
    expect(message.to).toBe('ana@example.test');
    expect(message.subject).toBe(
      'Booking confirmed: Island Hopping Tour A, 8 Dec 2026, 08:00 (ABCD2345)',
    );
    expect(message.text.startsWith('Hello,\n')).toBe(true);
    expect(message.text).not.toContain('Ana Reyes');
    expect(message.text).toContain('Your booking with El Nido Tours is confirmed.');
    expect(message.text).toContain('Reference: ABCD2345');
    expect(message.text).toContain('When: 8 Dec 2026, 08:00 (Asia/Manila time)');
    expect(message.text).toContain('Party: 2 adults, 1 child');
    expect(message.text).toContain('To pay on the day: PHP 4,400.00');
    expect(message.text).not.toContain('Paid:');
    expect(message.text.split('\n')).toContain(guestUrl);
    expect(message.text).toContain('Keep this link private');
    expect(message.text).toContain('To change or cancel, contact El Nido Tours.');
    expect(message.text).toContain('If you did not make this booking, you can ignore this email.');
    expect(message.html).toContain('View your booking');
    expect(message.html).toContain(
      'href="https://app.example.test/b/el-nido/bookings/ABCD2345?t=token123"',
    );
  });

  it('shows the deposit paid, less refunds, when there is one', () => {
    const message = email(
      booking({
        payment: {
          amountDue: 440000,
          paidAmount: 110000,
          refundedAmount: 10000,
          balanceAmount: 340000,
          status: 'PARTIAL',
        },
      }),
    );
    expect(message.text).toContain('Paid: PHP 1,000.00');
    expect(message.text).toContain('To pay on the day: PHP 3,400.00');
  });

  it("gives the business's contact phone and email when set, marked as theirs", () => {
    const message = guestConfirmationEmail('ana@example.test', {
      organizationName: 'El Nido Tours',
      timezone: 'Asia/Manila',
      booking: booking(),
      url: guestUrl,
      contact: { phone: '+63 917 123 4567', email: 'hello@elnido.example' },
    });
    const lines = message.text.split('\n');
    expect(lines).toContain(
      'To change or cancel, contact El Nido Tours. The contact details they gave:',
    );
    expect(lines).toContain('Phone: +63 917 123 4567');
    expect(lines).toContain('Email: hello@elnido.example');
    expect(message.html).toContain('hello@elnido.example');
    const phoneOnly = guestConfirmationEmail('ana@example.test', {
      organizationName: 'El Nido Tours',
      timezone: 'Asia/Manila',
      booking: booking(),
      url: guestUrl,
      contact: { phone: '0917 123 4567', email: null },
    });
    expect(phoneOnly.text).toContain('Phone: 0917 123 4567');
    expect(phoneOnly.text).not.toContain('Email: ');
  });

  it('says only to contact the business when it has no contact details', () => {
    const lines = email().text.split('\n');
    expect(lines).toContain('To change or cancel, contact El Nido Tours.');
    expect(email().text).not.toContain('The contact details they gave');
  });

  it('never carries what the booker wrote: no name, phone or notes', () => {
    const message = email(
      booking({
        guest: { name: 'Win a prize at evil.example', phone: '0917 123 4567', email: 'a@b.test' },
        notes: 'secret notes',
      }),
    );
    expect(message.text).not.toContain('prize');
    expect(message.text).not.toContain('evil.example');
    expect(message.html).not.toContain('evil.example');
    expect(message.text).not.toContain('0917');
    expect(message.text).not.toContain('secret notes');
  });
});

describe('notifyGuestConfirmation (owner decisions, 2026-12-08)', () => {
  const organization = { id: 'org-1', name: 'El Nido Tours' };

  function deps(
    sender: EmailSender,
    {
      slug = 'el-nido',
      perOrganization = 30,
      perAddress = 3,
      members = [],
    }: {
      slug?: string | null;
      perOrganization?: number;
      perAddress?: number;
      members?: { user: { email: string } }[];
    } = {},
  ): BookingNotifier {
    return {
      db: {
        organization: {
          findUniqueOrThrow: () =>
            Promise.resolve({
              name: 'El Nido Tours',
              slug,
              timezone: 'Asia/Manila',
              profile: { contactPhone: '0917 123 4567', contactEmail: null },
            }),
        },
        membership: { findMany: () => Promise.resolve(members) },
      } as unknown as PrismaClient,
      sender,
      webOrigin: 'https://app.example.test',
      limiter: new FixedWindowLimiter({ max: 30, windowMs: 3_600_000 }),
      ...guestLimits(perOrganization, perAddress),
    };
  }

  function logger() {
    const lines: string[] = [];
    const log = pino({ level: 'info' }, { write: (line: string) => void lines.push(line) });
    return { log, logs: () => lines.join('') };
  }

  it("emails the guest their own signed booking link on the organization's public page", async () => {
    const sender = createMemorySender();
    const { log, logs } = logger();
    await notifyGuestConfirmation(deps(sender), organization, booking(), log);
    expect(sender.sent).toHaveLength(1);
    const token = bookingToken(linkKey, 'org-1', booking().id);
    expect(sender.sent[0]!.to).toBe('ana@example.test');
    expect(sender.sent[0]!.text.split('\n')).toContain(
      `https://app.example.test/b/el-nido/bookings/ABCD2345?t=${encodeURIComponent(token)}`,
    );
    expect(sender.sent[0]!.text).toContain('Phone: 0917 123 4567');
    expect(logs()).toContain('"booking.guest_emailed"');
    expect(logs()).not.toContain('ana@example.test');
    expect(logs()).not.toContain(token);
  });

  it('sends nothing without an address, for staff or unconfirmed bookings, or without a public page', async () => {
    const sender = createMemorySender();
    const { log } = logger();
    const guest = booking().guest;
    await notifyGuestConfirmation(
      deps(sender),
      organization,
      booking({ guest: { ...guest, email: null } }),
      log,
    );
    await notifyGuestConfirmation(deps(sender), organization, booking({ source: 'WALK_IN' }), log);
    await notifyGuestConfirmation(deps(sender), organization, booking({ status: 'PENDING' }), log);
    await notifyGuestConfirmation(deps(sender, { slug: null }), organization, booking(), log);
    expect(sender.sent).toHaveLength(0);
  });

  it('limits emails per organization and per inbox (case, +tags, Gmail dots), and logs no address', async () => {
    const sender = createMemorySender();
    const { log, logs } = logger();
    const n = deps(sender, { perOrganization: 30, perAddress: 2 });
    const to = (email: string) => booking({ guest: { ...booking().guest, email } });
    await notifyGuestConfirmation(n, organization, to('ana@gmail.com'), log);
    await notifyGuestConfirmation(n, organization, to('a.n.a+1@gmail.com'), log);
    await notifyGuestConfirmation(n, organization, to('ANA+x@googlemail.com'), log);
    expect(sender.sent).toHaveLength(2);
    // Refused for that inbox: the organization's allowance was not used by the refusal.
    expect(logs()).toContain('"reason":"address limit"');
    expect(logs()).not.toMatch(/ana@|a\.n\.a/i);
    // Per organization: another address, past the organization's allowance.
    const tight = deps(sender, { perOrganization: 1 });
    await notifyGuestConfirmation(tight, organization, to('ben@example.test'), log);
    await notifyGuestConfirmation(tight, organization, to('cy@example.test'), log);
    expect(sender.sent).toHaveLength(3);
    expect(logs()).toContain('"reason":"organization limit"');
  });

  it('never throws when sending fails, and logs no address', async () => {
    const { log, logs } = logger();
    const sender: EmailSender = {
      send: () => Promise.reject(new Error('provider down for ana@example.test')),
    };
    await expect(
      notifyGuestConfirmation(deps(sender), organization, booking(), log),
    ).resolves.toBeUndefined();
    expect(logs()).toContain('"booking.guest_email_failed"');
    expect(logs()).not.toContain('ana@example.test');
  });

  it('notifyBookingConfirmed sends the business email and the guest email', async () => {
    const sender = createMemorySender();
    const { log } = logger();
    const n = deps(sender, { members: [{ user: { email: 'owner@example.test' } }] });
    await notifyBookingConfirmed(n, organization, booking(), log);
    expect(sender.sent.map((m) => m.to).sort()).toEqual(['ana@example.test', 'owner@example.test']);
  });
});

describe('inboxKey', () => {
  it('maps the spellings of one inbox to one key, and keeps different inboxes apart', () => {
    expect(inboxKey('Ana@Example.test')).toBe('ana@example.test');
    expect(inboxKey('ana+trip@example.test')).toBe('ana@example.test');
    expect(inboxKey('a.n.a+1@GMail.com')).toBe('ana@gmail.com');
    expect(inboxKey('ana@googlemail.com')).toBe('ana@gmail.com');
    // Dots matter outside Gmail; a leading "+" is not a tag.
    expect(inboxKey('a.na@example.test')).toBe('a.na@example.test');
    expect(inboxKey('+ana@example.test')).toBe('+ana@example.test');
  });

  it("does not let refusals for one inbox use up the organization's allowance", async () => {
    // Covered above through notifyGuestConfirmation; here the order of the two limits directly.
    const sender = createMemorySender();
    const lines: string[] = [];
    const log = pino({ level: 'info' }, { write: (l: string) => void lines.push(l) });
    const n: BookingNotifier = {
      db: {
        organization: {
          findUniqueOrThrow: () =>
            Promise.resolve({ name: 'El Nido Tours', slug: 'el-nido', timezone: 'Asia/Manila' }),
        },
      } as unknown as PrismaClient,
      sender,
      webOrigin: 'https://app.example.test',
      limiter: new FixedWindowLimiter({ max: 30, windowMs: 3_600_000 }),
      ...guestLimits(2, 1),
    };
    const to = (email: string) => booking({ guest: { ...booking().guest, email } });
    const org = { id: 'org-1', name: 'El Nido Tours' };
    for (let i = 0; i < 5; i++)
      await notifyGuestConfirmation(n, org, to(`spam+${i}@gmail.com`), log);
    await notifyGuestConfirmation(n, org, to('real-guest@example.test'), log);
    expect(sender.sent.map((m) => m.to)).toEqual(['spam+0@gmail.com', 'real-guest@example.test']);
  });
});

describe('the daily cap on guest emails (owner decision, 2026-12-08)', () => {
  it('is 50 a day across all organizations', () => {
    expect(GUEST_CONFIRMATIONS_PER_DAY).toBe(50);
  });

  it('stops guest emails from every organization once reached, logged as an error', async () => {
    const sender = createMemorySender();
    const lines: string[] = [];
    const log = pino({ level: 'info' }, { write: (l: string) => void lines.push(l) });
    const n: BookingNotifier = {
      db: {
        organization: {
          findUniqueOrThrow: () =>
            Promise.resolve({ name: 'Tours', slug: 'tours', timezone: 'Asia/Manila' }),
        },
      } as unknown as PrismaClient,
      sender,
      webOrigin: 'https://app.example.test',
      limiter: new FixedWindowLimiter({ max: 30, windowMs: 3_600_000 }),
      ...guestLimits(30, 3, 2),
    };
    const to = (email: string) => booking({ guest: { ...booking().guest, email } });
    await notifyGuestConfirmation(n, { id: 'org-1' }, to('a@example.test'), log);
    await notifyGuestConfirmation(n, { id: 'org-2' }, to('b@example.test'), log);
    await notifyGuestConfirmation(n, { id: 'org-3' }, to('c@example.test'), log);
    expect(sender.sent.map((m) => m.to)).toEqual(['a@example.test', 'b@example.test']);
    expect(lines.join('')).toMatch(/"level":50[^\n]*"reason":"daily limit"/);
  });

  it('the business email is not limited by it', async () => {
    const sender = createMemorySender();
    const log = pino({ level: 'silent' });
    const n: BookingNotifier = {
      db: {
        organization: {
          findUniqueOrThrow: () =>
            Promise.resolve({ name: 'Tours', slug: 'tours', timezone: 'Asia/Manila' }),
        },
        membership: {
          findMany: () => Promise.resolve([{ user: { email: 'owner@example.test' } }]),
        },
      } as unknown as PrismaClient,
      sender,
      webOrigin: 'https://app.example.test',
      limiter: new FixedWindowLimiter({ max: 30, windowMs: 3_600_000 }),
      ...guestLimits(30, 3, 1),
    };
    // The day's one guest email is used by another organization's guest.
    await notifyGuestConfirmation(n, { id: 'org-2' }, booking(), log);
    sender.clear();
    await notifyBookingConfirmed(n, { id: 'org-1', name: 'A' }, booking(), log);
    expect(sender.sent.map((m) => m.to)).toEqual(['owner@example.test']);
  });
});

// On-request bookings (ADR-0004 decision 3, part 3).

/** A guest's request, waiting until 9 Dec 2026, 09:00 Manila time. */
function request(overrides: Partial<BookingDetail> = {}): BookingDetail {
  return booking({
    status: 'PENDING',
    holdExpiresAt: '2026-12-09T01:00:00.000Z',
    request: { approvedAt: null, approvedBy: null },
    ...overrides,
  });
}

const guestUrl = 'https://app.example.test/b/el-nido/bookings/ABCD2345?t=token123';
const requestContext = {
  organizationName: 'El Nido Tours',
  timezone: 'Asia/Manila',
  url: guestUrl,
};
/** What a booker could write, which must never reach a guest email. */
const written = {
  guest: { name: 'Win a prize at evil.example', phone: '0917 123 4567', email: 'a@b.test' },
  notes: 'secret notes',
};

describe('emails about a request', () => {
  it('tell the business a request waits, until when, and the deposit it would take', () => {
    const message = newOnlineBookingEmail('owner@example.test', {
      organizationName: 'El Nido Tours',
      booking: request({ depositAmount: 114000 }),
      url,
      replyBy: '9 Dec 2026, 09:00',
    });
    expect(message.subject).toBe(
      'New booking request: Island Hopping Tour A, 8 Dec 2026, 08:00 (ABCD2345)',
    );
    expect(message.text).toContain('Approve or decline the request by 9 Dec 2026, 09:00');
    expect(message.text).toContain('Deposit: PHP 1,140.00, paid online once you approve');
    expect(message.text).toContain(url);
  });

  it('tell the business when an approved request is confirmed by its payment', () => {
    const message = newOnlineBookingEmail('owner@example.test', {
      organizationName: 'El Nido Tours',
      booking: booking({ request: { approvedAt: '2026-12-07T02:00:00.000Z', approvedBy: null } }),
      url,
    });
    expect(message.subject).toMatch(/^Booking request confirmed: /);
  });

  it('tell the guest the request was sent, when to expect the answer, and that nothing is paid', () => {
    const message = guestRequestReceivedEmail('ana@example.test', {
      ...requestContext,
      booking: request({ depositAmount: 114000 }),
      replyBy: '9 Dec 2026, 09:00',
    });
    expect(message.subject).toBe(
      'Booking request sent: Island Hopping Tour A, 8 Dec 2026, 08:00 (ABCD2345)',
    );
    expect(message.text).toContain(
      'They reply by 9 Dec 2026, 09:00 (Asia/Manila time), and your seats are held until then. You pay nothing now.',
    );
    expect(message.text).toContain('you pay a deposit of PHP 1,140.00 online to confirm');
    expect(message.text).toContain(guestUrl);
  });

  it('tell the guest an approved request needs its deposit paid, by when, on their booking page', () => {
    const message = guestRequestApprovedEmail('ana@example.test', {
      ...requestContext,
      booking: request({ depositAmount: 114000 }),
      payBy: '10 Dec 2026, 09:00',
    });
    expect(message.subject).toMatch(/^Request approved, pay the deposit: /);
    expect(message.text).toContain(
      'Pay the deposit of PHP 1,140.00 by 10 Dec 2026, 09:00 (Asia/Manila time)',
    );
    expect(message.text).toContain(guestUrl);
    // Never straight to the payment page.
    expect(message.text).not.toContain('paymongo');
  });

  it('tell the guest a request was declined or expired, with the business’s contact details', () => {
    const contact = { phone: '0917 555 0000', email: 'hello@elnido.example' };
    const declined = guestRequestDeclinedEmail('ana@example.test', {
      ...requestContext,
      booking: request({ status: 'CANCELLED' }),
      contact,
    });
    expect(declined.subject).toMatch(/^Booking request declined: /);
    expect(declined.text).toContain('could not accept your booking request. Nothing was charged');
    expect(declined.text).toContain('Phone: 0917 555 0000');
    const expired = guestRequestExpiredEmail('ana@example.test', {
      ...requestContext,
      booking: request({ status: 'EXPIRED' }),
    });
    expect(expired.subject).toMatch(/^Booking request expired: /);
    expect(expired.text).toContain('did not answer your booking request in time');
    expect(expired.text).toContain('To book, contact El Nido Tours.');
  });

  it('to the guest never carry what the booker wrote, nor the business’s note', () => {
    const b = request({ ...written, depositAmount: 114000 });
    const messages = [
      guestRequestReceivedEmail('a@b.test', { ...requestContext, booking: b, replyBy: 'x' }),
      guestRequestApprovedEmail('a@b.test', { ...requestContext, booking: b, payBy: 'x' }),
      guestRequestDeclinedEmail('a@b.test', {
        ...requestContext,
        booking: request({
          ...written,
          status: 'CANCELLED',
          history: [
            {
              fromStatus: 'PENDING',
              toStatus: 'CANCELLED',
              reason: 'Request declined. Rude guest',
              changedBy: null,
              at: '2026-12-07T03:00:00.000Z',
            },
          ],
        }),
      }),
      guestRequestExpiredEmail('a@b.test', { ...requestContext, booking: b }),
    ];
    for (const message of messages) {
      for (const text of [message.text, message.html ?? '']) {
        expect(text, message.subject).not.toContain('prize');
        expect(text, message.subject).not.toContain('evil.example');
        expect(text, message.subject).not.toContain('0917');
        expect(text, message.subject).not.toContain('secret notes');
        expect(text, message.subject).not.toContain('Rude');
      }
    }
  });
});

describe('notifying about a request', () => {
  const organization = { id: 'org-1', name: 'El Nido Tours', timezone: 'Asia/Manila' };
  function deps(sender: EmailSender, perDay = 50): BookingNotifier {
    return {
      db: {
        organization: {
          findUniqueOrThrow: () =>
            Promise.resolve({
              name: 'El Nido Tours',
              slug: 'el-nido',
              timezone: 'Asia/Manila',
              profile: null,
            }),
        },
        membership: {
          findMany: () => Promise.resolve([{ user: { email: 'owner@example.test' } }]),
        },
      } as unknown as PrismaClient,
      sender,
      webOrigin: 'https://app.example.test',
      limiter: new FixedWindowLimiter({ max: 30, windowMs: 3_600_000 }),
      ...guestLimits(30, 3, perDay),
    };
  }
  const log = pino({ level: 'silent' });
  const subjects = (sender: ReturnType<typeof createMemorySender>) =>
    sender.sent.map((m) => [m.to, m.subject.split(':')[0]]);

  it('asks the owner to answer a new request, by the local reply time, and tells the guest', async () => {
    const sender = createMemorySender();
    await notifyRequestReceived(deps(sender), organization, request(), log);
    expect(subjects(sender).sort()).toEqual([
      ['ana@example.test', 'Booking request sent'],
      ['owner@example.test', 'New booking request'],
    ]);
    for (const m of sender.sent) expect(m.text).toContain('9 Dec 2026, 09:00');
  });

  it('tells the guest the answer: confirmed, approved with a deposit to pay, or declined', async () => {
    const approved = { approvedAt: '2026-12-07T02:00:00.000Z', approvedBy: null };
    const cases: [BookingDetail, string][] = [
      [
        request({ status: 'CONFIRMED', holdExpiresAt: null, request: approved }),
        'Booking confirmed',
      ],
      [
        request({
          depositAmount: 114000,
          holdExpiresAt: '2026-12-10T01:00:00.000Z',
          request: approved,
        }),
        'Request approved, pay the deposit',
      ],
      [request({ status: 'CANCELLED', holdExpiresAt: null }), 'Booking request declined'],
    ];
    for (const [b, subject] of cases) {
      const sender = createMemorySender();
      await notifyRequestAnswered(deps(sender), organization, b, log);
      expect(subjects(sender)).toEqual([['ana@example.test', subject]]);
    }
    const paying = createMemorySender();
    await notifyRequestAnswered(
      deps(paying),
      organization,
      request({
        depositAmount: 114000,
        holdExpiresAt: '2026-12-10T01:00:00.000Z',
        request: approved,
      }),
      log,
    );
    expect(paying.sent[0]!.text).toContain('by 10 Dec 2026, 09:00');
  });

  it('tells the guest a request expired unanswered; nothing for other bookings', async () => {
    const sender = createMemorySender();
    await notifyRequestExpired(deps(sender), organization, request({ status: 'EXPIRED' }), log);
    await notifyRequestExpired(deps(sender), organization, booking({ status: 'EXPIRED' }), log);
    await notifyRequestAnswered(deps(sender), organization, booking(), log);
    await notifyRequestReceived(deps(sender), organization, booking({ status: 'PENDING' }), log);
    expect(subjects(sender)).toEqual([['ana@example.test', 'Booking request expired']]);
  });
});

describe('answers to a request and the guest email limits (owner decision, 2026-12-08)', () => {
  const organization = { id: 'org-1', name: 'El Nido Tours', timezone: 'Asia/Manila' };
  const approved = { approvedAt: '2026-12-07T02:00:00.000Z', approvedBy: null };
  it('are sent when the limits are used up; the request-sent email is not', async () => {
    const sender = createMemorySender();
    const notifier: BookingNotifier = {
      db: {
        organization: {
          findUniqueOrThrow: () =>
            Promise.resolve({
              name: 'El Nido Tours',
              slug: 'el-nido',
              timezone: 'Asia/Manila',
              profile: null,
            }),
        },
        membership: { findMany: () => Promise.resolve([]) },
      } as unknown as PrismaClient,
      sender,
      webOrigin: 'https://app.example.test',
      limiter: new FixedWindowLimiter({ max: 30, windowMs: 3_600_000 }),
      // One email an hour per inbox and organization, one a day: the first uses them all up.
      ...guestLimits(1, 1, 1),
    };
    const log = pino({ level: 'silent' });
    await notifyGuestConfirmation(notifier, organization, booking(), log);
    await notifyRequestReceived(notifier, organization, request(), log);
    await notifyRequestAnswered(
      notifier,
      organization,
      request({
        depositAmount: 114000,
        holdExpiresAt: '2026-12-10T01:00:00.000Z',
        request: approved,
      }),
      log,
    );
    await notifyRequestAnswered(notifier, organization, request({ status: 'CANCELLED' }), log);
    await notifyGuestConfirmation(
      notifier,
      organization,
      request({ status: 'CONFIRMED', holdExpiresAt: null, request: approved }),
      log,
    );
    // A booking that is not a request stays limited.
    await notifyGuestConfirmation(notifier, organization, booking(), log);
    expect(sender.sent.map((m) => m.subject.split(':')[0])).toEqual([
      'Booking confirmed',
      'Request approved, pay the deposit',
      'Booking request declined',
      'Booking confirmed',
    ]);
  });
});

describe('the departure period and private trips in booking emails (ADR-0014)', () => {
  const morningPrivate = (overrides: Partial<BookingDetail> = {}) => {
    const base = booking();
    return booking({
      departure: { ...base.departure!, periodName: 'Morning' },
      isPrivate: true,
      ...overrides,
    });
  };

  it('tell the business the period and that the group has the departure to itself', () => {
    const message = newOnlineBookingEmail('owner@example.test', {
      organizationName: 'El Nido Tours',
      booking: morningPrivate(),
      url,
    });
    expect(message.subject).toBe(
      'New online booking: Island Hopping Tour A (private trip), 8 Dec 2026, Morning · 08:00 (ABCD2345)',
    );
    expect(message.text).toContain('Trip: Island Hopping Tour A (private trip)');
    expect(message.text).toContain('When: 8 Dec 2026, Morning · 08:00');
  });

  it('tell the guest the same, on the confirmation and on every request email', () => {
    const confirmed = guestConfirmationEmail('ana@example.test', {
      ...requestContext,
      booking: morningPrivate(),
    });
    expect(confirmed.subject).toBe(
      'Booking confirmed: Island Hopping Tour A (private trip), 8 Dec 2026, Morning · 08:00 (ABCD2345)',
    );
    expect(confirmed.text).toContain('Trip: Island Hopping Tour A (private trip)');
    expect(confirmed.text).toContain('When: 8 Dec 2026, Morning · 08:00 (Asia/Manila time)');

    const asked = request({
      departure: { ...booking().departure!, periodName: 'Sunset' },
      isPrivate: true,
    });
    for (const message of [
      guestRequestReceivedEmail('ana@example.test', {
        ...requestContext,
        booking: asked,
        replyBy: '9 Dec 2026, 09:00',
      }),
      guestRequestDeclinedEmail('ana@example.test', { ...requestContext, booking: asked }),
      guestRequestExpiredEmail('ana@example.test', { ...requestContext, booking: asked }),
    ]) {
      expect(message.subject).toContain(
        'Island Hopping Tour A (private trip), 8 Dec 2026, Sunset · 08:00',
      );
    }
  });

  it('show a shared trip without a period as before, and keep a period name on one line', () => {
    expect(
      guestConfirmationEmail('ana@example.test', { ...requestContext, booking: booking() }).subject,
    ).toBe('Booking confirmed: Island Hopping Tour A, 8 Dec 2026, 08:00 (ABCD2345)');
    const odd = booking({ departure: { ...booking().departure!, periodName: 'Early\nbird' } });
    const message = guestConfirmationEmail('ana@example.test', { ...requestContext, booking: odd });
    expect(message.subject).not.toContain('\n');
    expect(message.text).toContain('When: 8 Dec 2026, Early bird · 08:00');
  });
});

describe('transfer bookings (ADR-0020)', () => {
  const transfer = () => {
    const b = booking({ pickupPlace: 'Hotel Centro, Rizal Ave', dropoffPlace: 'Corong-Corong' });
    return {
      ...b,
      departure: { ...b.departure!, routeFrom: 'Puerto Princesa', routeTo: 'El Nido' },
    };
  };

  it('names the whole vehicle, not a private trip', () => {
    const message = guestConfirmationEmail('ana@example.test', {
      organizationName: 'El Nido Tours',
      timezone: 'Asia/Manila',
      booking: { ...transfer(), isPrivate: true },
      url: guestUrl,
    });
    expect(message.subject).toContain('(whole vehicle)');
    expect(message.text).toContain('(whole vehicle)');
    expect(`${message.subject} ${message.text}`).not.toContain('private trip');
  });

  it('shows the route to the guest, never the places they typed', () => {
    const message = guestConfirmationEmail('ana@example.test', {
      organizationName: 'El Nido Tours',
      timezone: 'Asia/Manila',
      booking: transfer(),
      url: guestUrl,
    });
    expect(message.text).toContain('Route: Puerto Princesa to El Nido');
    expect(message.text).toContain('The pick-up place you gave is on your booking page.');
    expect(message.text).not.toContain('Hotel Centro');
    expect(message.text).not.toContain('Corong-Corong');
  });

  it('tells the business to open the booking for the pick-up place', () => {
    const message = newOnlineBookingEmail('owner@example.test', {
      organizationName: 'El Nido Tours',
      booking: transfer(),
      url,
    });
    expect(message.text).toContain('Route: Puerto Princesa to El Nido');
    expect(message.text).toContain('Open the booking to see where to pick the guest up.');
    expect(message.text).not.toContain('Hotel Centro');
  });

  it('adds nothing for a tour', () => {
    const message = guestConfirmationEmail('ana@example.test', {
      organizationName: 'El Nido Tours',
      timezone: 'Asia/Manila',
      booking: booking(),
      url: guestUrl,
    });
    expect(message.text).not.toContain('Route:');
    expect(message.text).not.toContain('pick-up');
  });
});

describe('emails about a rental (ADR-0021)', () => {
  const period = {
    serviceId: '0190a000-0000-7000-8000-000000000004',
    serviceName: 'Scooter',
    startsAt: '2026-12-17T01:00:00.000Z',
    endsAt: '2026-12-19T01:00:00.000Z',
    localDate: '2026-12-17',
    localTime: '09:00',
    returnDate: '2026-12-19',
    returnTime: '09:00',
    unit: 'DAY' as const,
    length: 2,
    count: 2,
    place: 'Front desk, Rizal Street',
    heldAtPickup: 'A valid ID per scooter',
  };
  const rental = (extra: Partial<typeof period> = {}, overrides: Partial<BookingDetail> = {}) =>
    booking({
      departure: null,
      rental: { ...period, ...extra },
      adults: 3,
      children: 0,
      seatsHeld: 3,
      ...overrides,
    });
  const guest = {
    organizationName: 'El Nido Rentals',
    timezone: 'Asia/Manila',
    url: 'https://app.example.test/b/el-nido/bookings/ABCD2345?t=x',
  };

  it('confirms the items, pick-up, return, place, guests and what is held', () => {
    const { subject, text } = guestConfirmationEmail('ana@example.test', {
      ...guest,
      booking: rental(),
    });
    expect(subject).toBe('Booking confirmed: Scooter × 2, 17 Dec 2026, 09:00 (ABCD2345)');
    expect(text).toContain('Rental: Scooter × 2');
    expect(text).toContain('Pick-up: 17 Dec 2026, 09:00 (Asia/Manila time)');
    expect(text).toContain('Return: 19 Dec 2026, 09:00 (Asia/Manila time)');
    expect(text).toContain('For: 2 days');
    expect(text).toContain('Where: Front desk, Rizal Street');
    expect(text).toContain('Guests: 3');
    expect(text).toContain('Held at pick-up: A valid ID per scooter');
    expect(text).not.toMatch(/Trip:|Party:|seats|adult/);
  });

  it('leaves out what is held when the business holds nothing', () => {
    const { text } = guestConfirmationEmail('ana@example.test', {
      ...guest,
      booking: rental({ heldAtPickup: null } as never),
    });
    expect(text).not.toContain('Held at pick-up');
  });

  it('keeps a setting that reads like a link out of the guest’s inbox', () => {
    const { text } = guestConfirmationEmail('ana@example.test', {
      ...guest,
      booking: rental({ place: 'See evil.com/map', heldAtPickup: 'Pay at www.evil.com' }),
    });
    expect(text).not.toContain('evil.com');
    expect(text).toContain('Where: (see your booking page)');
    expect(text).toContain('Held at pick-up: (see your booking page)');
  });

  it('says items, not seats, in every request email', () => {
    const request = { ...guest, booking: rental({}, { depositAmount: 30000 }) };
    const received = guestRequestReceivedEmail('a@example.test', { ...request, replyBy: 'noon' });
    expect(received.text).toContain('your items are held until then');
    const approved = guestRequestApprovedEmail('a@example.test', { ...request, payBy: 'noon' });
    expect(approved.text).toContain('otherwise your items are released');
    const declined = guestRequestDeclinedEmail('a@example.test', request);
    expect(declined.text).toContain('the items were released');
    expect(declined.text).toContain('For another date or item, contact');
    const expired = guestRequestExpiredEmail('a@example.test', request);
    expect(expired.text).toContain('the items were released');
    for (const { text } of [received, approved, declined, expired]) {
      expect(text).not.toMatch(/seat|trip/i);
    }
  });

  it('tells the business about one item', () => {
    const { subject, text } = newOnlineBookingEmail('owner@example.test', {
      organizationName: 'El Nido Rentals',
      booking: rental({ count: 1 }),
      url,
      replyBy: '16 Dec 2026, 09:00',
    });
    expect(subject).toContain('Scooter × 1, 17 Dec 2026, 09:00');
    expect(text).toContain('otherwise it expires and its item goes back');
    expect(text).toContain('Pick-up: 17 Dec 2026, 09:00');
    expect(text).not.toMatch(/seat|trip/i);
  });
});

describe('emails about a stay (ADR-0022)', () => {
  const place = 'Corong-Corong, El Nido';
  const stay = (extra: Partial<NonNullable<BookingDetail['stay']>> = {}) =>
    booking({
      departure: null,
      stay: {
        serviceId: '0190a000-0000-7000-8000-000000000003',
        serviceName: 'Garden\nroom',
        checkIn: '2026-12-18',
        checkOut: '2026-12-21',
        nights: 3,
        rooms: 2,
        checkInMinute: 14 * 60,
        checkOutMinute: 11 * 60,
        refundDays: 7,
        place,
        ...extra,
      },
    });
  const guest = {
    organizationName: 'Garden Stays',
    timezone: 'Asia/Manila',
    url: 'https://app.example.test/b/garden/bookings/ABCD2345?t=x',
  };

  it('confirm the rooms, check-in, check-out, nights, address and guests', () => {
    const { subject, text } = guestConfirmationEmail('ana@example.test', {
      ...guest,
      booking: stay(),
    });
    expect(subject).toBe('Booking confirmed: Garden room × 2, 18 Dec 2026, 14:00 (ABCD2345)');
    expect(text).toContain('Accommodation: Garden room × 2');
    expect(text).toContain('Check-in: 18 Dec 2026, from 14:00 (Asia/Manila time)');
    expect(text).toContain('Check-out: 21 Dec 2026, by 11:00 (Asia/Manila time)');
    expect(text).toContain('For: 3 nights');
    expect(text).toContain(`Address: ${place}`);
    expect(text).toContain('Guests: 2 adults, 1 child');
    expect(text).not.toMatch(/Trip:|Party:|Pick-up|seats|item/);
  });

  it('say rooms, not seats, about a request, and keep a link out of the guest’s inbox', () => {
    const { text } = guestRequestReceivedEmail('ana@example.test', {
      ...guest,
      booking: stay({ rooms: 1, nights: 1, place: 'https://evil.example' }),
      replyBy: '14 Dec 2026, 08:00',
    });
    expect(text).toContain('your room is held until then');
    expect(text).toContain('For: 1 night');
    expect(text).not.toContain('evil.example');
  });
});
