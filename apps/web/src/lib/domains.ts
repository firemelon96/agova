import {
  domainNameSchema,
  domainPrefix,
  domainResponseSchema,
  type DomainRecord,
  type DomainResponse,
  type DomainStatus,
} from '@agova/validation';
import { getJson } from './organizations';

// A business's own domain in the web app (ADR-0017 decision 8). The API checks and decides; this
// reads its answer and puts it in plain words.

export type DomainResult =
  ({ state: 'ok' } & DomainResponse) | { state: 'not-found' | 'signed-out' | 'unavailable' };

/** The organization's domain and its records, for any member. */
export async function getDomain(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DomainResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(
    `${apiBaseUrl}/api/v1/organizations/${encodeURIComponent(organizationId)}/domain`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = domainResponseSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', ...parsed.data } : { state: 'unavailable' };
}

/**
 * Whether the Website page has a "Domain" tab: on the Website plan where domains are switched on,
 * and wherever a domain was added, so it can always be seen and removed.
 */
export function showsDomainTab(domain: DomainResult, onPlan: boolean): boolean {
  if (domain.state !== 'ok') return false;
  return domain.domain !== null || (onPlan && domain.available);
}

type BadgeVariant = 'success' | 'warning' | 'info' | 'danger' | 'secondary';

export const DOMAIN_STATUS: Record<DomainStatus, { label: string; variant: BadgeVariant }> = {
  PENDING: { label: 'Waiting for your records', variant: 'warning' },
  VERIFIED: { label: 'Verified, being set up', variant: 'info' },
  LIVE: { label: 'Live', variant: 'success' },
  OFF: { label: 'Needs attention', variant: 'danger' },
};

export const RECORD_STATUS: Record<
  DomainRecord['status'],
  { label: string; variant: BadgeVariant }
> = {
  UNCHECKED: { label: 'Not checked yet', variant: 'secondary' },
  OK: { label: 'Found', variant: 'success' },
  MISSING: { label: 'Not found yet', variant: 'secondary' },
  WRONG: { label: 'Wrong value', variant: 'danger' },
  EXTRA_IPV6: { label: 'One record too many', variant: 'danger' },
  UNKNOWN: { label: 'Could not check', variant: 'secondary' },
};

export const RECORD_PURPOSE: Record<DomainRecord['purpose'], string> = {
  OWNERSHIP: 'Proves the domain is yours',
  ADDRESS: 'Sends guests to Kumpas',
  WWW: 'Makes www work too',
};

/**
 * Cloudflare's own IPv4 ranges (cloudflare.com/ips-v4, read 2027-01-01; they rarely change). With
 * its proxy on, DNS gives these in place of the address the owner typed. Only the help text uses
 * them: a range missing here brings back the plain "wrong value" text.
 */
const CLOUDFLARE_RANGES = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
].map((range) => {
  const [base = '', bits] = range.split('/');
  const size = 2 ** (32 - Number(bits));
  const start = ipv4Number(base) ?? 0;
  return { start, end: start + size };
});

function ipv4Number(address: string): number | null {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address)) return null;
  return address.split('.').reduce((total, part) => total * 256 + Number(part), 0);
}

function isCloudflare(address: string): boolean {
  const number = ipv4Number(address);
  return (
    number !== null && CLOUDFLARE_RANGES.some(({ start, end }) => number >= start && number < end)
  );
}

/** What to do about a record, or null when there is nothing to say. */
export function recordHelp(record: DomainRecord): string | null {
  const found = record.found.join(', ');
  switch (record.status) {
    case 'WRONG':
      if (record.found.length > 0 && record.found.every(isCloudflare)) {
        return `Now: ${found}. These are Cloudflare’s addresses. In Cloudflare, edit this record: check its value, then turn the orange cloud off (DNS only).`;
      }
      return `Now: ${found}. Change it to the value shown.`;
    case 'EXTRA_IPV6':
      return `Remove the AAAA record (${found}): it sends some guests elsewhere.`;
    case 'UNKNOWN':
      return 'The domain did not answer. Try again in a few minutes.';
    default:
      return null;
  }
}

/** "1 of 3 found. 1 needs a change." */
export function recordsSummary(records: readonly DomainRecord[]): string {
  const found = records.filter((record) => record.status === 'OK').length;
  const wrong = records.filter(
    (record) => record.status === 'WRONG' || record.status === 'EXTRA_IPV6',
  ).length;
  const change = wrong === 0 ? '' : ` ${wrong} ${wrong === 1 ? 'needs' : 'need'} a change.`;
  return `${found} of ${records.length} found.${change}`;
}

/**
 * The domain typed, read as the API will: null while it is not one. `book` is the part of it to
 * use when the owner keeps a website there; null when a part was typed already.
 */
export function readDomain(
  typed: string | undefined,
): { name: string; book: string | null } | null {
  const parsed = domainNameSchema.safeParse(typed);
  if (!parsed.success) return null;
  return {
    name: parsed.data,
    book: domainPrefix(parsed.data) === '' ? `book.${parsed.data}` : null,
  };
}
