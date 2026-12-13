import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp } from '../helpers';
import { integrationDb } from './db';

// Images (ADR-0018): what the database itself refuses for stored images and trip photos, against
// real PostgreSQL. Each case checks the constraint's name, so a refusal for another reason does
// not pass by accident.
const db = integrationDb();
const { auth } = buildTestApp({ db });
const tag = randomUUID();
const userEmails: string[] = [];
const orgIds: string[] = [];
let orgA: string;
let orgB: string;
let ownerId: string;
let serviceA: string;
let serviceB: string;

async function service(org: string): Promise<string> {
  return (
    await db.service.create({
      data: {
        organizationId: org,
        name: `Tour ${randomUUID().slice(0, 8)}`,
        durationMinutes: 60,
        defaultCapacity: 10,
        adultPrice: 100000,
      },
    })
  ).id;
}

function image(org: string, extra: { width?: number; height?: number; bytes?: number } = {}) {
  return db.image.create({
    data: {
      organizationId: org,
      key: `test/${randomUUID()}.webp`,
      width: 1600,
      height: 1067,
      bytes: 250_000,
      uploadedById: ownerId,
      ...extra,
    },
  });
}

/** A unique-constraint refusal (P2002) whose fields include `field`. */
const uniqueOn = (field: string) => (err: unknown) =>
  typeof err === 'object' &&
  err !== null &&
  (err as { code?: unknown }).code === 'P2002' &&
  JSON.stringify((err as { meta?: unknown }).meta ?? {}).includes(field);

beforeAll(async () => {
  const email = `image-schema-${tag}@example.test`;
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
      name: `IA ${tag}`,
      timezone: 'Asia/Manila',
      ownerUserId: ownerId,
    })
  ).id;
  orgB = (
    await createOrganization(db, {
      name: `IB ${tag}`,
      timezone: 'Asia/Manila',
      ownerUserId: ownerId,
    })
  ).id;
  orgIds.push(orgA, orgB);
  serviceA = await service(orgA);
  serviceB = await service(orgB);
});

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

describe('images', () => {
  it('are at most 2,000 px a side and 10 MB, and at least a pixel and a byte', async () => {
    await expect(image(orgA, { width: 2001 })).rejects.toThrow(/image_size/);
    await expect(image(orgA, { height: 0 })).rejects.toThrow(/image_size/);
    await expect(image(orgA, { bytes: 0 })).rejects.toThrow(/image_size/);
    await expect(image(orgA, { bytes: 10 * 1024 * 1024 + 1 })).rejects.toThrow(/image_size/);
    await image(orgA, { width: 2000, height: 1, bytes: 10 * 1024 * 1024 });
  });

  it('go with their organization', async () => {
    const org = (
      await createOrganization(db, {
        name: `IC ${tag}`,
        timezone: 'Asia/Manila',
        ownerUserId: ownerId,
      })
    ).id;
    const { id } = await image(org);
    await db.organization.delete({ where: { id: org } });
    expect(await db.image.findUnique({ where: { id } })).toBeNull();
  });
});

describe('trip photos', () => {
  const photo = (serviceId: string, imageId: string, organizationId: string, position: number) =>
    db.servicePhoto.create({ data: { organizationId, serviceId, imageId, position } });

  it('take positions 0 to 9, each once a trip', async () => {
    const first = await image(orgA);
    await photo(serviceA, first.id, orgA, 0);
    await expect(photo(serviceA, (await image(orgA)).id, orgA, 0)).rejects.toSatisfy(
      uniqueOn('position'),
    );
    await expect(photo(serviceA, (await image(orgA)).id, orgA, 10)).rejects.toThrow(
      /service_photo_position/,
    );
    await expect(photo(serviceA, (await image(orgA)).id, orgA, -1)).rejects.toThrow(
      /service_photo_position/,
    );
    await photo(serviceA, (await image(orgA)).id, orgA, 9);
  });

  it("cannot use another organization's image or service", async () => {
    const theirs = await image(orgB);
    // Our service, their image, claimed as ours or as theirs: neither foreign key matches.
    await expect(photo(serviceA, theirs.id, orgA, 1)).rejects.toThrow(
      /service_photo_imageId_organizationId_fkey/,
    );
    await expect(photo(serviceA, theirs.id, orgB, 1)).rejects.toThrow(
      /service_photo_serviceId_organizationId_fkey/,
    );
    await photo(serviceB, theirs.id, orgB, 0);
  });

  it('use an image once', async () => {
    const shared = await image(orgA);
    await photo(serviceA, shared.id, orgA, 2);
    const other = await service(orgA);
    await expect(photo(other, shared.id, orgA, 0)).rejects.toSatisfy(uniqueOn('imageId'));
  });

  it('go when their trip or their image goes', async () => {
    const trip = await service(orgA);
    const kept = await image(orgA);
    const gone = await image(orgA);
    await photo(trip, kept.id, orgA, 0);
    await photo(trip, gone.id, orgA, 1);
    await db.image.delete({ where: { id: gone.id } });
    expect(await db.servicePhoto.count({ where: { serviceId: trip } })).toBe(1);
    await db.service.delete({ where: { id: trip } });
    expect(await db.servicePhoto.count({ where: { serviceId: trip } })).toBe(0);
    // The image stays: deleting its object in storage is the API's job (ADR-0018 decision 6).
    expect(await db.image.findUnique({ where: { id: kept.id } })).not.toBeNull();
  });
});
