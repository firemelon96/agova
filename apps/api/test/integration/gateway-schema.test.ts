import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { createBookingRequestSchema } from '@agova/validation';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBooking } from '../../src/bookings/bookings';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp } from '../helpers';
import { integrationDb } from './db';

// Booking slice 3, part 1 (ADR-0005): what the database itself refuses for deposits, gateway
// payment attempts, gateway accounts and webhook events, against real PostgreSQL. Each case
// checks the constraint's name, so a refusal for another reason does not pass by accident.
const db = integrationDb();
const { auth } = buildTestApp({ db });
const tag = randomUUID();
const userEmails: string[] = [];
const orgIds: string[] = [];
let orgA: string;
let orgB: string;
let ownerId: string;
let serviceId: string;
let bookingId: string;
let otherBookingId: string;

async function booking(org: string, service: string): Promise<string> {
  const departure = await db.departure.create({
    data: {
      organizationId: org,
      serviceId: service,
      startsAt: new Date(Date.now() + 7 * 86400000),
      capacity: 10,
    },
  });
  const input = createBookingRequestSchema.parse({
    idempotencyKey: randomUUID(),
    departureId: departure.id,
    adults: 2,
    source: 'WALK_IN',
    guest: { name: 'Ana', phone: '0917 123 4567' },
  });
  const { booking } = await createBooking(
    db,
    { id: org, timezone: 'Asia/Manila', currency: 'PHP' },
    { kind: 'STAFF', actorId: ownerId },
    input,
  );
  return booking.id;
}

async function service(org: string): Promise<string> {
  return (
    await db.service.create({
      data: {
        organizationId: org,
        name: `Tour ${randomUUID().slice(0, 8)}`,
        status: 'PUBLISHED',
        durationMinutes: 60,
        defaultCapacity: 10,
        adultPrice: 100000,
      },
    })
  ).id;
}

beforeAll(async () => {
  const email = `gateway-schema-${tag}@example.test`;
  userEmails.push(email);
  ownerId = (
    await createCredentialUser(auth, {
      email,
      password: `Pw-${tag}`,
      name: 'Owner',
      emailVerified: true,
    })
  ).id;
  orgA = (
    await createOrganization(db, {
      name: `GA ${tag}`,
      timezone: 'Asia/Manila',
      ownerUserId: ownerId,
    })
  ).id;
  orgB = (
    await createOrganization(db, {
      name: `GB ${tag}`,
      timezone: 'Asia/Manila',
      ownerUserId: ownerId,
    })
  ).id;
  orgIds.push(orgA, orgB);
  serviceId = await service(orgA);
  bookingId = await booking(orgA, serviceId);
  otherBookingId = await booking(orgB, await service(orgB));
});

afterAll(async () => {
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

describe('deposits', () => {
  it('a service deposit is 1-100 percent, or none', async () => {
    const set = (depositPercent: number | null) =>
      db.service.update({ where: { id: serviceId }, data: { depositPercent } });
    await expect(set(0)).rejects.toThrow(/service_deposit_check/);
    await expect(set(101)).rejects.toThrow(/service_deposit_check/);
    await set(1);
    await set(100);
    await set(null);
  });

  it("a booking's online amount is at least a centavo and at most its price", async () => {
    const { priceAmount } = await db.booking.findUniqueOrThrow({
      where: { id: bookingId },
      select: { priceAmount: true },
    });
    const set = (depositAmount: number | null) =>
      db.booking.update({ where: { id: bookingId }, data: { depositAmount } });
    await expect(set(0)).rejects.toThrow(/booking_deposit_check/);
    await expect(set(priceAmount + 1)).rejects.toThrow(/booking_deposit_check/);
    await set(1);
    await set(priceAmount);
    await set(null);
  });
});

describe('gateway payment attempts', () => {
  const attempt = (extra: object = {}) =>
    db.payment.create({
      data: {
        organizationId: orgA,
        bookingId,
        idempotencyKey: randomUUID(),
        kind: 'PAYMENT',
        status: 'PENDING',
        provider: 'PAYMONGO',
        providerReference: `cs_${randomUUID()}`,
        amount: 50000,
        currency: 'PHP',
        checkoutUrl: 'https://checkout.example.test/cs',
        expiresAt: new Date(Date.now() + 15 * 60000),
        ...extra,
      },
    });

  it('a pending attempt has no method or received time yet, and saves', async () => {
    const row = await attempt();
    expect(row.method).toBeNull();
    expect(row.receivedAt).toBeNull();
  });

  it('money that arrived has a method and a time', async () => {
    await expect(attempt({ status: 'SUCCEEDED' })).rejects.toThrow(/payment_paid_check/);
    await expect(attempt({ status: 'SUCCEEDED', method: 'GCASH' })).rejects.toThrow(
      /payment_paid_check/,
    );
    await attempt({ status: 'SUCCEEDED', method: 'GCASH', receivedAt: new Date() });
  });

  it('gateway rows are payments, never refunds', async () => {
    await expect(attempt({ kind: 'REFUND' })).rejects.toThrow(/payment_gateway_check/);
  });

  it('only gateway rows have a checkout or an end time', async () => {
    const manual = (extra: object) =>
      db.payment.create({
        data: {
          organizationId: orgA,
          bookingId,
          idempotencyKey: randomUUID(),
          kind: 'PAYMENT',
          status: 'SUCCEEDED',
          method: 'CASH',
          amount: 100,
          currency: 'PHP',
          receivedAt: new Date(),
          ...extra,
        },
      });
    await expect(manual({ checkoutUrl: 'https://x.test' })).rejects.toThrow(
      /payment_gateway_check/,
    );
    await expect(manual({ expiresAt: new Date() })).rejects.toThrow(/payment_gateway_check/);
    // Recorded payments still need a method and a time.
    await expect(manual({ method: null })).rejects.toThrow(/payment_paid_check/);
    await expect(manual({ receivedAt: null })).rejects.toThrow(/payment_paid_check/);
    await manual({});
  });

  it("a gateway's payment id is used once", async () => {
    const providerReference = `cs_${randomUUID()}`;
    await attempt({ providerReference });
    await expect(attempt({ providerReference })).rejects.toThrow(/providerReference|Unique/);
    // Also for another organization's booking: one gateway id is one payment.
    await expect(
      attempt({ providerReference, organizationId: orgB, bookingId: otherBookingId }),
    ).rejects.toThrow(/providerReference|Unique/);
  });
});

describe('gateway accounts', () => {
  const account = (organizationId: string, extra: object = {}) =>
    db.organizationGateway.create({
      data: {
        organizationId,
        provider: 'PAYMONGO',
        mode: 'TEST',
        publicKey: 'pk_test_abc',
        secretKeyCiphertext: 'v1.iv.tag.data',
        secretKeyLast4: 'wxyz',
        webhookId: 'hook_abc',
        webhookSecretCiphertext: 'v1.iv.tag.data',
        connectedById: ownerId,
        ...extra,
      },
    });

  it('refuses a manual provider and a malformed last-4', async () => {
    await expect(account(orgB, { provider: 'MANUAL' })).rejects.toThrow(
      /organization_gateway_text_check/,
    );
    await expect(account(orgB, { secretKeyLast4: 'abcde' })).rejects.toThrow(
      /organization_gateway_text_check/,
    );
  });

  it('keeps at most one per organization', async () => {
    await account(orgA);
    await expect(account(orgA)).rejects.toThrow(/organizationId|Unique/);
  });
});

describe('webhook events', () => {
  const event = (eventId: string, extra: object = {}) =>
    db.webhookEvent.create({
      data: {
        provider: 'PAYMONGO',
        eventId,
        organizationId: orgA,
        type: 'checkout_session.payment.paid',
        ...extra,
      },
    });

  it('stores each event once per organization', async () => {
    const id = `evt_${randomUUID()}`;
    await event(id);
    await expect(event(id)).rejects.toThrow(/eventId|Unique/);
    // Two organizations on one PayMongo account each receive the same event (ADR-0005 part 5).
    await expect(event(id, { organizationId: orgB })).resolves.toBeDefined();
  });

  it('refuses a manual provider and an empty id', async () => {
    await expect(event(`evt_${randomUUID()}`, { provider: 'MANUAL' })).rejects.toThrow(
      /webhook_event_text_check/,
    );
    await expect(event('')).rejects.toThrow(/webhook_event_text_check/);
  });
});
