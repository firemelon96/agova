import {
  platformOverviewSchema,
  type OrganizationPlan,
  type PlatformBusiness,
  type PlatformGatewayState,
  type PlatformOverview,
  type PlatformSetup,
  type ReportPeriod,
} from '@agova/validation';
import { getJson } from './organizations';

// The Kumpas dashboard (ADR-0019). The API decides who may see it and works out every figure;
// these read its answer and put it in words.

/** The dashboard's address. */
export const PLATFORM_PATH = '/platform';

/** Dates on the dashboard are shown in the pilot's timezone. */
export const PLATFORM_TIMEZONE = 'Asia/Manila';

export type PlatformOverviewResult =
  | { state: 'ok'; overview: PlatformOverview }
  /** An operator whose sign-in is too old (REAUTH_REQUIRED). */
  | { state: 'reauth' }
  /** Not an operator: the API hides the dashboard as an unknown route. */
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

export async function getPlatformOverview(
  apiBaseUrl: string,
  cookieHeader: string | null,
  period: ReportPeriod,
  fetchImpl: typeof fetch = fetch,
): Promise<PlatformOverviewResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(
    `${apiBaseUrl}/api/v1/platform/overview?period=${period}`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  // The only 403 the dashboard's API sends is REAUTH_REQUIRED, to operators.
  if (result.status === 403) return { state: 'reauth' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = platformOverviewSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', overview: parsed.data } : { state: 'unavailable' };
}

export const PLAN_LABELS: Record<OrganizationPlan, string> = {
  BOOKING_PAGE: 'Booking page and widget',
  WEBSITE: 'Website',
};

export const GATEWAY_LABELS: Record<PlatformGatewayState, string> = {
  NONE: 'Not connected',
  TEST: 'Test mode',
  LIVE: 'Live',
};

/** The setup steps in order (ADR-0019 decision 8), and what to help a business with next. */
export const SETUP_STEPS: { key: keyof PlatformSetup; label: string; next: string }[] = [
  { key: 'ownerJoined', label: 'Owner joined', next: 'Next: owner joins' },
  { key: 'servicePublished', label: 'Tour published', next: 'Next: publish a tour' },
  { key: 'onlineBooking', label: 'First online booking', next: 'Next: first online booking' },
];

/** "2 of 3" and "Next: first online booking", or "All done". */
export function setupProgress(setup: PlatformSetup): { steps: string; next: string } {
  const done = SETUP_STEPS.filter((step) => setup[step.key]).length;
  return {
    steps: `${done} of ${SETUP_STEPS.length}`,
    next: SETUP_STEPS.find((step) => !setup[step.key])?.next ?? 'All done',
  };
}

/** Days after a business is created before a missing step shows under "Worth a look". */
export const OWNER_JOINS_WITHIN_DAYS = 3; // The invitation link expires after 72 hours.
export const TOUR_PUBLISHED_WITHIN_DAYS = 7;
export const FIRST_BOOKING_WITHIN_DAYS = 14;

/**
 * Where a business is stuck in setting up: the first that applies, or null. The last asks for a
 * booking of any kind, so one that only takes staff bookings is not stuck.
 */
function stuckReason(business: PlatformBusiness, now: Date): string | null {
  const days = Math.floor((now.getTime() - new Date(business.createdAt).getTime()) / 86_400_000);
  if (!business.setup.ownerJoined && days >= OWNER_JOINS_WITHIN_DAYS) {
    return `Owner has not joined after ${days} days`;
  }
  if (!business.setup.servicePublished && days >= TOUR_PUBLISHED_WITHIN_DAYS) {
    return `No published tour after ${days} days`;
  }
  if (business.lastBookingAt === null && days >= FIRST_BOOKING_WITHIN_DAYS) {
    return `No booking after ${days} days`;
  }
  return null;
}

/** How long without a booking before a business shows under "Worth a look". */
export const QUIET_DAYS = 14;

export interface Attention {
  business: PlatformBusiness;
  reason: string;
  tag: 'Setup' | 'Quiet' | 'Test mode' | 'At limit';
}

/**
 * Businesses that may need a message from the operator: stuck in setting up, no booking for
 * QUIET_DAYS since their last, PayMongo still in test mode, the service limit reached. One entry
 * per reason, in that order.
 */
export function attentionList(businesses: PlatformBusiness[], now: Date = new Date()): Attention[] {
  const quietSince = now.getTime() - QUIET_DAYS * 86_400_000;
  const setup: Attention[] = [];
  const quiet: Attention[] = [];
  const test: Attention[] = [];
  const full: Attention[] = [];
  for (const business of businesses) {
    const stuck = stuckReason(business, now);
    if (stuck) setup.push({ business, reason: stuck, tag: 'Setup' });
    const last = business.lastBookingAt ? new Date(business.lastBookingAt).getTime() : null;
    if (last !== null && last < quietSince) {
      const days = Math.floor((now.getTime() - last) / 86_400_000);
      quiet.push({ business, reason: `No booking in ${days} days`, tag: 'Quiet' });
    }
    if (business.gateway === 'TEST') {
      test.push({ business, reason: 'PayMongo still in test mode', tag: 'Test mode' });
    }
    if (business.serviceLimit > 0 && business.services >= business.serviceLimit) {
      full.push({
        business,
        reason: `${business.services} of ${business.serviceLimit} services used`,
        tag: 'At limit',
      });
    }
  }
  return [...setup, ...quiet, ...test, ...full];
}

/** "Today, 09:12", "Yesterday", "18 Dec", "None yet", in the dashboard's timezone. */
export function lastBookingLabel(iso: string | null, now: Date = new Date()): string {
  if (!iso) return 'None yet';
  const day = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: PLATFORM_TIMEZONE }).format(d);
  const at = new Date(iso);
  if (day(at) === day(now)) {
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: PLATFORM_TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(at);
    return `Today, ${time}`;
  }
  if (day(at) === day(new Date(now.getTime() - 86_400_000))) return 'Yesterday';
  return shortDate(iso, at.getFullYear() !== now.getFullYear());
}

/** "15 Dec 2026", or "15 Dec" without the year. */
export function shortDate(iso: string, withYear = true): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: PLATFORM_TIMEZONE,
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' as const } : {}),
  }).format(new Date(iso));
}

/**
 * Where the sign-in form sends someone after signing in: back to the dashboard when it sent them
 * (`?next=/platform`), else the usual start. Only the dashboard is accepted, so the parameter
 * can't send anyone to another site or page.
 */
export function afterSignIn(next: string | string[] | undefined): string {
  return next === PLATFORM_PATH ? PLATFORM_PATH : '/start';
}

/**
 * Where Google sends someone back to (ADR-0011), for a `next` from afterSignIn: there once signed
 * in, and to sign-in with the same `next` if it fails, so trying again still returns there.
 */
export function googleSignInReturn(next: string): {
  callbackURL: string;
  errorCallbackURL: string;
} {
  const destination = afterSignIn(next);
  return {
    callbackURL: destination,
    errorCallbackURL:
      destination === '/start' ? '/sign-in' : `/sign-in?next=${encodeURIComponent(destination)}`,
  };
}
