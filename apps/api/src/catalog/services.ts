import type { PrismaClient } from '@agova/db';
import {
  SERVICES_PER_ORGANIZATION_MAX,
  type Service,
  type ServiceStatus,
  type createServiceRequestSchema,
  type replaceServiceFeesRequestSchema,
  type updateServiceRequestSchema,
} from '@agova/validation';
import type { z } from 'zod';
import { DomainError } from '../http';

// Service catalog (ADR-0004, booking slice 1). Every query is scoped by the organization id of
// the caller's membership, never by an id from the request (SAD §10.2, ADR-0012).

const SELECT = {
  id: true,
  name: true,
  description: true,
  status: true,
  confirmationMode: true,
  durationMinutes: true,
  defaultCapacity: true,
  adultPrice: true,
  childPrice: true,
  infantPrice: true,
  privatePrice: true,
  depositPercent: true,
  createdAt: true,
  updatedAt: true,
  fees: {
    select: { id: true, name: true, amount: true, collection: true },
    orderBy: { position: 'asc' },
  },
} as const;

type ServiceRow = Omit<Service, 'createdAt' | 'updatedAt'> & { createdAt: Date; updatedAt: Date };

function toService(row: ServiceRow): Service {
  return { ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

const NOT_FOUND = 'Service not found';

/** Every service of the organization, archived ones included, by name. */
export async function listServices(db: PrismaClient, organizationId: string): Promise<Service[]> {
  const rows = await db.service.findMany({
    where: { organizationId },
    select: SELECT,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toService);
}

export async function getService(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
): Promise<Service> {
  const row = await db.service.findFirst({
    where: { id: serviceId, organizationId },
    select: SELECT,
  });
  if (!row) throw new DomainError('NOT_FOUND', NOT_FOUND);
  return toService(row);
}

/**
 * New services start as drafts. An organization has at most SERVICES_PER_ORGANIZATION_MAX; the
 * count and the insert run under a per-organization lock, so simultaneous requests cannot pass it.
 */
export async function createService(
  db: PrismaClient,
  organizationId: string,
  input: z.output<typeof createServiceRequestSchema>,
): Promise<Service> {
  const id = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`service:${organizationId}`}, 0))`;
    const count = await tx.service.count({ where: { organizationId } });
    if (count >= SERVICES_PER_ORGANIZATION_MAX) {
      throw new DomainError(
        'CONFLICT',
        `An organization can have at most ${SERVICES_PER_ORGANIZATION_MAX} services. Archived ones count too.`,
      );
    }
    return (await tx.service.create({ data: { ...input, organizationId }, select: { id: true } }))
      .id;
  });
  return getService(db, organizationId, id);
}

/**
 * Changes only the fields given. Existing bookings keep the prices they were sold at (ADR-0004),
 * so editing a published service is allowed.
 */
export async function updateService(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  input: z.output<typeof updateServiceRequestSchema>,
): Promise<Service> {
  const { count } = await db.service.updateMany({
    where: { id: serviceId, organizationId },
    data: input,
  });
  if (count === 0) throw new DomainError('NOT_FOUND', NOT_FOUND);
  return getService(db, organizationId, serviceId);
}

/**
 * PUBLISHED: offered for booking (on the public page once it exists). ARCHIVED: no new bookings;
 * existing ones stay. Setting the status a service already has changes nothing. An archived
 * service can be published again.
 */
export async function setServiceStatus(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  status: Exclude<ServiceStatus, 'DRAFT'>,
): Promise<Service> {
  const { count } = await db.service.updateMany({
    where: { id: serviceId, organizationId },
    data: { status },
  });
  if (count === 0) throw new DomainError('NOT_FOUND', NOT_FOUND);
  return getService(db, organizationId, serviceId);
}

/** Replaces the service's fees with `fees`, in order, in one transaction. */
export async function replaceServiceFees(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  { fees }: z.output<typeof replaceServiceFeesRequestSchema>,
): Promise<Service> {
  await db.$transaction(async (tx) => {
    // Locks the service row, so two replacements of the same list cannot interleave.
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM service WHERE id = ${serviceId}::uuid AND "organizationId" = ${organizationId}::uuid
      FOR UPDATE`;
    if (locked.length === 0) throw new DomainError('NOT_FOUND', NOT_FOUND);
    await tx.serviceFee.deleteMany({ where: { serviceId, organizationId } });
    if (fees.length > 0) {
      await tx.serviceFee.createMany({
        data: fees.map((fee, position) => ({ ...fee, position, serviceId, organizationId })),
      });
    }
    await tx.service.update({ where: { id: serviceId }, data: { updatedAt: new Date() } });
  });
  return getService(db, organizationId, serviceId);
}
