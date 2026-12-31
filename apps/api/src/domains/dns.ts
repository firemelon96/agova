import { Resolver } from 'node:dns/promises';
import type { DomainRecordPurpose, DomainRecordStatus } from '@agova/validation';

// Reads a business domain's DNS records (ADR-0017 decision 8). Only DNS is asked: Kumpas never
// connects to an address found there, so a domain cannot point it at a private network.

/** Values for one name and type; [] when DNS says there are none. Throws when it can't say. */
export interface DomainLookup {
  txt(name: string): Promise<string[]>;
  ipv4(name: string): Promise<string[]>;
  ipv6(name: string): Promise<string[]>;
}

/** The answers that mean "no such record"; any other failure means nothing is known. */
const NONE: ReadonlySet<unknown> = new Set(['ENOTFOUND', 'ENODATA']);

async function orNone(query: Promise<string[]>): Promise<string[]> {
  try {
    return await query;
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && NONE.has(err.code)) return [];
    throw err;
  }
}

export function createDomainLookup(): DomainLookup {
  const resolver = new Resolver({ timeout: 3000, tries: 2 });
  return {
    // A TXT value longer than 255 characters comes in pieces.
    txt: (name) =>
      orNone(resolver.resolveTxt(name).then((values) => values.map((v) => v.join('')))),
    // Both follow a CNAME to its address.
    ipv4: (name) => orNone(resolver.resolve4(name)),
    ipv6: (name) => orNone(resolver.resolve6(name)),
  };
}

export const VERIFY_PREFIX = 'kumpas-verify=';

/** At most this much of what DNS says is kept: anyone can put anything there. */
const FOUND_MAX = 4;
const FOUND_LENGTH = 100;

export interface RecordCheck {
  purpose: DomainRecordPurpose;
  status: DomainRecordStatus;
  found: string[];
}

/** Without what PostgreSQL's JSON refuses (NUL, half a character), or a page can't show. */
function cleanValue(value: string): string {
  return [...value.replace(/[\p{Cc}\p{Cs}]/gu, '')].slice(0, FOUND_LENGTH).join('');
}

function result(
  purpose: DomainRecordPurpose,
  status: DomainRecordStatus,
  found: readonly string[] = [],
): RecordCheck {
  return {
    purpose,
    status,
    found: found.slice(0, FOUND_MAX).map(cleanValue),
  };
}

async function checkOwnership(
  lookup: DomainLookup,
  hostname: string,
  token: string,
): Promise<RecordCheck> {
  try {
    const values = (await lookup.txt(`_kumpas.${hostname}`)).map((value) => value.trim());
    if (values.includes(`${VERIFY_PREFIX}${token}`)) return result('OWNERSHIP', 'OK');
    return values.length === 0
      ? result('OWNERSHIP', 'MISSING')
      : result('OWNERSHIP', 'WRONG', values);
  } catch {
    return result('OWNERSHIP', 'UNKNOWN');
  }
}

async function checkAddress(
  lookup: DomainLookup,
  purpose: 'ADDRESS' | 'WWW',
  name: string,
  targetIp: string,
): Promise<RecordCheck> {
  try {
    const [ipv4, ipv6] = await Promise.all([lookup.ipv4(name), lookup.ipv6(name)]);
    if (ipv4.length === 0 && ipv6.length === 0) return result(purpose, 'MISSING');
    // Every address must be Kumpas's: with a second one, some guests would land elsewhere.
    if (ipv4.length === 0 || ipv4.some((address) => address !== targetIp)) {
      return result(purpose, 'WRONG', ipv4.length === 0 ? ipv6 : ipv4);
    }
    return ipv6.length > 0 ? result(purpose, 'EXTRA_IPV6', ipv6) : result(purpose, 'OK');
  } catch {
    return result(purpose, 'UNKNOWN');
  }
}

/** Checks each record a domain needs, in the order the page lists them. */
export function checkRecords(
  lookup: DomainLookup,
  domain: { hostname: string; withWww: boolean; token: string },
  targetIp: string,
): Promise<RecordCheck[]> {
  return Promise.all([
    checkOwnership(lookup, domain.hostname, domain.token),
    checkAddress(lookup, 'ADDRESS', domain.hostname, targetIp),
    ...(domain.withWww ? [checkAddress(lookup, 'WWW', `www.${domain.hostname}`, targetIp)] : []),
  ]);
}
