import { publicDomainResponseSchema, type PublicDomainResponse } from '@agova/validation';
import { publicBase } from './public-paths';

// Businesses' own domains (ADR-0017 decision 8): which business an address belongs to, and what
// it shows there. Used by the proxy, on every request to a host that is not Kumpas's own.

/** Set by the proxy on the request it renders; one sent by the browser is dropped. */
export const OWN_DOMAIN_HEADER = 'x-kumpas-own-domain';

export interface RequestAddress {
  protocol: 'http' | 'https';
  /** Lowercase, without the port. */
  host: string;
  /** ":3200", or empty. */
  port: string;
}

/** The address the visitor asked for: what the reverse proxy says, else the Host header. */
export function requestAddress(request: { headers: Headers; url: string }): RequestAddress {
  const first = (name: string) => request.headers.get(name)?.split(',')[0]?.trim() || null;
  const url = new URL(request.url);
  const asked = (first('x-forwarded-host') ?? first('host') ?? url.host).toLowerCase();
  const [, host = '', port = ''] = /^(\[[0-9a-f:.]+\]|[^:]*)(:\d{1,5})?$/.exec(asked) ?? [];
  const protocol = first('x-forwarded-proto') ?? url.protocol.replace(':', '');
  return { protocol: protocol === 'http' ? 'http' : 'https', host: host.replace(/\.$/, ''), port };
}

/** This machine's own names: the container's health check, and local development. */
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isKumpasHost(host: string, kumpasOrigin: string): boolean {
  return LOCAL_HOSTS.has(host) || host === new URL(kumpasOrigin).hostname;
}

/**
 * How long an answer is kept, so pages do not each ask the API. A change (a new or removed
 * domain, its main address, the plan) shows within this time.
 */
export const DOMAIN_CACHE_MS = 30_000;
/** How long an old answer still serves when the API can't be asked. */
export const DOMAIN_STALE_MS = 10 * 60_000;
/** Made-up host names must not fill the memory. */
export const DOMAIN_CACHE_MAX = 500;
const TIMEOUT_MS = 3000;
const HOST_SHAPE = /^(?=.{4,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/;

const cache = new Map<string, { at: number; found: PublicDomainResponse | null }>();

export function clearDomainCache(): void {
  cache.clear();
}

/** The business whose live domain this is; null when it is nobody's. */
export async function findBusinessDomain(
  apiBaseUrl: string,
  host: string,
  forwardedFor: string | null,
): Promise<PublicDomainResponse | null | 'unavailable'> {
  if (!HOST_SHAPE.test(host)) return null;
  const now = Date.now();
  const kept = cache.get(host);
  if (kept && now - kept.at < DOMAIN_CACHE_MS) return kept.found;
  const found = await askApi(apiBaseUrl, host, forwardedFor);
  if (found === 'unavailable') {
    return kept && now - kept.at < DOMAIN_STALE_MS ? kept.found : 'unavailable';
  }
  // The newest goes last, so the first is the oldest.
  cache.delete(host);
  const oldest = cache.keys().next();
  if (cache.size >= DOMAIN_CACHE_MAX && !oldest.done) cache.delete(oldest.value);
  cache.set(host, { at: now, found });
  return found;
}

async function askApi(
  apiBaseUrl: string,
  host: string,
  forwardedFor: string | null,
): Promise<PublicDomainResponse | null | 'unavailable'> {
  try {
    const response = await fetch(`${apiBaseUrl}/api/v1/public/domains/${host}`, {
      // The API's rate limit counts the visitor, not the web server.
      headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {},
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 404) return null;
    if (!response.ok) return 'unavailable';
    const parsed = publicDomainResponseSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

export type DomainRoute =
  | { kind: 'not-found' }
  | { kind: 'redirect'; url: string }
  /** Passed on to the API as it is. */
  | { kind: 'api' }
  /** A file of the app's, served as it is. */
  | { kind: 'asset' }
  /** The page to draw, under /b/<slug>. */
  | { kind: 'page'; pathname: string };

/** The tab's icon when the business has no logo. */
const ASSETS: ReadonlySet<string> = new Set(['/icon.svg', '/apple-icon.png']);

/**
 * What a business's domain answers. Every page is looked for under that business's /b/<slug>, so
 * no other page of Kumpas (sign-in, the dashboard, another business) can show there.
 */
export function routeOnDomain(
  domain: PublicDomainResponse | null,
  {
    address,
    pathname,
    search,
    kumpasOrigin,
  }: { address: RequestAddress; pathname: string; search: string; kumpasOrigin: string },
): DomainRoute {
  if (!domain) return { kind: 'not-found' };
  const base = publicBase(domain.slug, 'page');
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    // Only what this business's guest pages call: never sign-in, the dashboard or another business.
    const own = `/api/v1/public/organizations/${domain.slug}`;
    // Photos kept in memory (local development only; on the server they come from the bucket).
    const photo = pathname.startsWith('/api/media/');
    return domain.onPlan && (photo || pathname === own || pathname.startsWith(`${own}/`))
      ? { kind: 'api' }
      : { kind: 'not-found' };
  }
  if (ASSETS.has(pathname)) return { kind: 'asset' };
  // A link copied from Kumpas's address keeps working, at its clean address.
  const underBase = pathname === base || pathname.startsWith(`${base}/`);
  const clean = underBase ? pathname.slice(base.length) || '/' : pathname;
  const page = clean === '/' ? '' : clean;
  if (!domain.onPlan) return { kind: 'redirect', url: `${kumpasOrigin}${base}${page}${search}` };
  if (underBase || address.host !== domain.mainHost) {
    const { protocol, port } = address;
    return { kind: 'redirect', url: `${protocol}://${domain.mainHost}${port}${clean}${search}` };
  }
  return { kind: 'page', pathname: `${base}${page}` };
}
