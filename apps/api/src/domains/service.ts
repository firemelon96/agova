import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@agova/db';
import {
  domainNameSchema,
  domainPrefix,
  domainRecordPurposeSchema,
  domainRecordStatusSchema,
  type DomainRecord,
  type DomainResponse,
  type DomainStatus,
  type PublicDomainResponse,
  type OrganizationPlan,
} from '@agova/validation';
import { z } from 'zod';
import { DomainError } from '../http';
import { NEEDS_ADDRESS, NEEDS_WEBSITE_PLAN } from '../website/service';
import { queueDomainEmails } from './notify';
import { checkRecords, VERIFY_PREFIX, type DomainLookup, type RecordCheck } from './dns';

// A business's own domain (ADR-0017 decision 8). Adding one proves nothing: it is the business's
// only once the TXT record is found. Then the Kumpas team adds its certificate and it goes live.

export const DOMAINS_OFF = 'Your own domain is not available yet. Ask the Kumpas team.';
export const ONE_DOMAIN = 'Your business already has a domain. Remove it before adding another.';
export const NO_DOMAIN = 'Your business has no domain yet.';
export const KUMPAS_DOMAIN = 'This domain belongs to Kumpas. Enter your own.';
export const DOMAIN_TAKEN =
  'This domain is connected to another business on Kumpas. Ask the Kumpas team for help.';
export const WWW_NOT_READY =
  'The www address does not point to Kumpas yet. Check its CNAME record at your domain provider, then try again.';
export const NO_WWW = 'This domain has no www address.';

/** The server's settings for domains. */
export interface DomainSettings {
  lookup: DomainLookup;
  /** The server's public IPv4 address (DOMAIN_TARGET_IP); null when domains are off. */
  targetIp: string | null;
  /** The Kumpas team's address (CONTACT_EMAIL), told when a domain waits for its certificate. */
  teamEmail?: string | null;
}

export interface DomainDeps extends DomainSettings {
  db: PrismaClient;
  /** The web app's own origin: its domain, and names around it, can't be added. */
  webOrigin: string;
}

interface DomainRow {
  id: string;
  organizationId: string;
  hostname: string;
  withWww: boolean;
  useWww: boolean;
  token: string;
  status: DomainStatus;
  checks: unknown;
  lastCheckedAt: Date | null;
  offAt: Date | null;
}

const checksSchema = z.array(
  z.object({
    purpose: domainRecordPurposeSchema,
    status: domainRecordStatusSchema,
    found: z.array(z.string()),
  }),
);

function recordsOf(row: DomainRow, targetIp: string | null): DomainRecord[] {
  const parsed = checksSchema.safeParse(row.checks);
  const checks = parsed.success ? parsed.data : [];
  const prefix = domainPrefix(row.hostname);
  const record = (
    purpose: DomainRecord['purpose'],
    type: DomainRecord['type'],
    front: string,
    value: string,
  ): DomainRecord => {
    const check = checks.find((candidate) => candidate.purpose === purpose);
    return {
      purpose,
      type,
      name: [front, prefix].filter(Boolean).join('.') || '@',
      fullName: [front, row.hostname].filter(Boolean).join('.'),
      value,
      status: check?.status ?? 'UNCHECKED',
      found: check?.found ?? [],
    };
  };
  return [
    record('OWNERSHIP', 'TXT', '_kumpas', `${VERIFY_PREFIX}${row.token}`),
    ...(targetIp === null ? [] : [record('ADDRESS', 'A', '', targetIp)]),
    ...(row.withWww ? [record('WWW', 'CNAME', 'www', row.hostname)] : []),
  ];
}

const mainHostOf = (row: { hostname: string; useWww: boolean }): string =>
  row.useWww ? `www.${row.hostname}` : row.hostname;

function toResponse(row: DomainRow | null, targetIp: string | null): DomainResponse {
  return {
    available: targetIp !== null,
    domain: row && {
      hostname: row.hostname,
      mainHost: mainHostOf(row),
      withWww: row.withWww,
      useWww: row.useWww,
      status: row.status,
      records: recordsOf(row, targetIp),
      lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
      offAt: row.status === 'OFF' ? (row.offAt?.toISOString() ?? null) : null,
    },
  };
}

const findDomain = (db: PrismaClient, organizationId: string): Promise<DomainRow | null> =>
  db.organizationDomain.findUnique({ where: { organizationId } });

export async function getDomain(
  { db, targetIp }: DomainDeps,
  organizationId: string,
): Promise<DomainResponse> {
  return toResponse(await findDomain(db, organizationId), targetIp);
}

/**
 * The business whose pages an address shows: a live domain, or www in front of one that has it.
 * Null for any other name. Public, so it tells only what opening the address would.
 */
export async function findLiveDomain(
  db: PrismaClient,
  host: string,
): Promise<PublicDomainResponse | null> {
  const parsed = domainNameSchema.safeParse(host);
  if (!parsed.success) return null;
  const hostname = parsed.data;
  const row = await db.organizationDomain.findFirst({
    where: { hostname, claimed: true, status: 'LIVE' },
    select: {
      hostname: true,
      withWww: true,
      useWww: true,
      organization: { select: { slug: true, plan: true } },
    },
  });
  if (!row || row.organization.slug === null) return null;
  // Only the two names it has, exactly: domainNameSchema also reads an address typed by a person.
  if (host !== hostname && !(row.withWww && host === `www.${hostname}`)) return null;
  return {
    slug: row.organization.slug,
    mainHost: mainHostOf(row),
    onPlan: row.organization.plan === 'WEBSITE',
  };
}

/** The guest writes: booking, and finding a booking. */
const GUEST_WRITE = /^\/public\/organizations\/([a-z0-9-]{3,40})\/bookings(?:\/lookup)?$/;

/**
 * Whether a write under /api/v1 is a guest's, made on that same business's own live domain. Any
 * other route, business or address is refused, as is http where Kumpas itself is on https.
 */
export async function isGuestWriteOnOwnDomain(
  db: PrismaClient,
  webOrigin: string,
  path: string,
  origin: string,
  /** Asked last, before the database: false refuses, for a client that asks too often. */
  mayLookUp: () => boolean = () => true,
): Promise<boolean> {
  const slug = GUEST_WRITE.exec(path)?.[1];
  const from = URL.parse(origin);
  const kumpas = new URL(webOrigin);
  if (!slug || !from || from.origin !== origin) return false;
  if (from.protocol !== kumpas.protocol || from.port !== kumpas.port) return false;
  if (!mayLookUp()) return false;
  const domain = await findLiveDomain(db, from.hostname);
  return domain !== null && domain.onPlan && domain.slug === slug;
}

/** The main address of the business's live domain, while it is on the Website plan; else null. */
export async function liveAddress(
  db: PrismaClient,
  organization: { id: string; plan: OrganizationPlan },
): Promise<string | null> {
  if (organization.plan !== 'WEBSITE') return null;
  const row = await findDomain(db, organization.id);
  return row?.status === 'LIVE' ? mainHostOf(row) : null;
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2002';
}

/** Kumpas's own domain, a name under it, or one it is under. */
function isKumpasDomain(hostname: string, webOrigin: string): boolean {
  const own = new URL(webOrigin).hostname.replace(/^www\./, '');
  return hostname === own || hostname.endsWith(`.${own}`) || own.endsWith(`.${hostname}`);
}

export async function addDomain(
  { db, targetIp, webOrigin }: DomainDeps,
  organizationId: string,
  hostname: string,
): Promise<DomainResponse> {
  if (targetIp === null) throw new DomainError('UNAVAILABLE', DOMAINS_OFF);
  if (isKumpasDomain(hostname, webOrigin)) throw new DomainError('BAD_REQUEST', KUMPAS_DOMAIN);
  const row = await db.$transaction(async (tx) => {
    // The share lock keeps a plan change from slipping in between the check and the insert.
    const [organization] = await tx.$queryRaw<{ plan: OrganizationPlan; slug: string | null }[]>`
      SELECT plan::text AS plan, slug FROM organization
      WHERE id = ${organizationId}::uuid FOR SHARE`;
    if (organization?.plan !== 'WEBSITE') throw new DomainError('FORBIDDEN', NEEDS_WEBSITE_PLAN);
    if (organization.slug === null) throw new DomainError('CONFLICT', NEEDS_ADDRESS);
    try {
      return await tx.organizationDomain.create({
        data: {
          organizationId,
          hostname,
          withWww: domainPrefix(hostname) === '',
          token: randomBytes(16).toString('hex'),
        },
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new DomainError('CONFLICT', ONE_DOMAIN);
      throw err;
    }
  });
  return toResponse(row, targetIp);
}

export async function removeDomain(
  { db, targetIp }: DomainDeps,
  organizationId: string,
): Promise<DomainResponse> {
  const { count } = await db.organizationDomain.deleteMany({ where: { organizationId } });
  if (count === 0) throw new DomainError('NOT_FOUND', NO_DOMAIN);
  return toResponse(null, targetIp);
}

/**
 * Sets the main address. On a live domain every guest is sent there at once, so www must point to
 * Kumpas now; the other address is one a live domain always has.
 */
export async function setMainAddress(
  { db, lookup, targetIp }: DomainDeps,
  organizationId: string,
  useWww: boolean,
): Promise<DomainResponse> {
  const before = await findDomain(db, organizationId);
  if (before?.status === 'LIVE' && before.withWww && useWww && !before.useWww) {
    if (targetIp === null) throw new DomainError('UNAVAILABLE', DOMAINS_OFF);
    const checks = await checkRecords(lookup, before, targetIp);
    if (checks.find((check) => check.purpose === 'WWW')?.status !== 'OK') {
      throw new DomainError('CONFLICT', WWW_NOT_READY);
    }
  }
  const { count } = await db.organizationDomain.updateMany({
    where: { organizationId, ...(useWww ? { withWww: true } : {}) },
    data: { useWww },
  });
  const row = await findDomain(db, organizationId);
  if (!row) throw new DomainError('NOT_FOUND', NO_DOMAIN);
  if (count === 0) throw new DomainError('CONFLICT', NO_WWW);
  return toResponse(row, targetIp);
}

/**
 * The status after a check. A record DNS could not answer for changes nothing. A live domain
 * goes off when it is no longer proven to be the business's, or its main address no longer
 * points here; a broken www that is not the main address is only shown.
 */
export function nextStatus(
  domain: { status: DomainStatus; useWww: boolean },
  checks: readonly RecordCheck[],
): DomainStatus {
  const needed =
    domain.status === 'LIVE'
      ? checks.filter((check) => check.purpose !== 'WWW' || domain.useWww)
      : checks;
  const wrong = needed.some((check) => check.status !== 'OK' && check.status !== 'UNKNOWN');
  const right = needed.every((check) => check.status === 'OK');
  switch (domain.status) {
    case 'PENDING':
      return right ? 'VERIFIED' : 'PENDING';
    case 'VERIFIED':
      return wrong ? 'PENDING' : 'VERIFIED';
    case 'LIVE':
      return wrong ? 'OFF' : 'LIVE';
    case 'OFF':
      return right ? 'LIVE' : 'OFF';
  }
}

export interface CheckOutcome {
  organizationId: string;
  hostname: string;
  from: DomainStatus;
  to: DomainStatus;
}

/**
 * Looks a domain's records up and saves what was found. Throws CONFLICT when the domain is proven
 * but another business holds it. Returns what happened to this domain, and to a former holder's.
 */
export async function checkDomain(
  deps: Omit<DomainDeps, 'targetIp'>,
  targetIp: string,
  row: DomainRow,
): Promise<CheckOutcome[]> {
  const { db, lookup } = deps;
  const checks = await checkRecords(lookup, row, targetIp);
  const status = nextStatus(row, checks);
  const now = new Date();
  const save = (to: DomainStatus) =>
    db.$transaction(async (tx) => {
      const saved = await tx.organizationDomain.updateMany({
        // Only the row that was read: not one removed, added again or changed by another check.
        where: { id: row.id, status: row.status, useWww: row.useWww },
        data: {
          status: to,
          claimed: to === 'VERIFIED' || to === 'LIVE',
          checks: checks.map((check) => ({ ...check })),
          lastCheckedAt: now,
          ...(to === 'OFF' && row.status !== 'OFF' ? { offAt: now } : {}),
          ...(to === 'LIVE' ? { offAt: null } : {}),
        },
      });
      if (saved.count > 0) await queueDomainEmails(tx, deps, { ...row, to });
      return saved;
    });
  const released: CheckOutcome[] = [];
  let count: number;
  try {
    ({ count } = await save(status));
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // The domain may have changed hands: the holder keeps it only while its own record is there.
    const holder = await db.organizationDomain.findFirst({
      where: { hostname: row.hostname, claimed: true },
    });
    if (holder && holder.id !== row.id) {
      const [ownership] = await checkRecords(lookup, holder, targetIp);
      if (ownership?.status === 'MISSING' || ownership?.status === 'WRONG') {
        released.push(...(await checkDomain(deps, targetIp, holder)));
      }
    }
    try {
      ({ count } = await save(status));
    } catch (again) {
      if (!isUniqueViolation(again)) throw again;
      await save(row.status);
      throw new DomainError('CONFLICT', DOMAIN_TAKEN);
    }
  }
  return [
    {
      organizationId: row.organizationId,
      hostname: row.hostname,
      from: row.status,
      to: count === 0 ? row.status : status,
    },
    ...released,
  ];
}

/**
 * Marks a domain live, once its certificate is in place (the operator's `domain` command). Null
 * when no business on the Website plan has verified it; a domain already live stays so.
 */
export async function goLive(
  deps: Pick<DomainDeps, 'db' | 'webOrigin' | 'teamEmail'>,
  hostname: string,
): Promise<{ changed: boolean } | null> {
  return deps.db.$transaction(async (tx) => {
    const row = await tx.organizationDomain.findFirst({
      where: { hostname, claimed: true, organization: { plan: 'WEBSITE' } },
    });
    if (!row) return null;
    const { count } = await tx.organizationDomain.updateMany({
      where: { id: row.id, status: 'VERIFIED' },
      data: { status: 'LIVE', liveAt: new Date(), offAt: null },
    });
    if (count > 0) await queueDomainEmails(tx, deps, { ...row, to: 'LIVE' });
    return { changed: count > 0 };
  });
}

/** "Check now". Off the Website plan nothing is checked: the domain has nothing to show. */
export async function checkOrganizationDomain(
  deps: DomainDeps,
  organization: { id: string; plan: OrganizationPlan },
): Promise<{ response: DomainResponse; outcomes: CheckOutcome[] }> {
  if (deps.targetIp === null) throw new DomainError('UNAVAILABLE', DOMAINS_OFF);
  if (organization.plan !== 'WEBSITE') throw new DomainError('FORBIDDEN', NEEDS_WEBSITE_PLAN);
  const row = await findDomain(deps.db, organization.id);
  if (!row) throw new DomainError('NOT_FOUND', NO_DOMAIN);
  const outcomes = await checkDomain(deps, deps.targetIp, row);
  return { response: await getDomain(deps, organization.id), outcomes };
}
