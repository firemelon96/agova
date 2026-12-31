import type { PrismaClient } from '@agova/db';
import type { PaymentGatewayClient } from '@agova/payments';
import {
  type PublicWebsiteResponse,
  bookingLookupRequestSchema,
  bookingReferenceSchema,
  guestBookingRequestSchema,
  publicDeparturesQuerySchema,
  serviceIdSchema,
  type BookingLookupResponse,
  type GuestBookingResponse,
  type PublicCatalogResponse,
  type PublicDeparturesResponse,
  type PublicDomainResponse,
} from '@agova/validation';
import { Router, type Request, type Response } from 'express';
import type { ImageStorage } from '../media/storage';
import { sendError } from '../errors';
import { createBooking } from '../bookings/bookings';
import { findLiveDomain } from '../domains/service';
import { handle, parseBody } from '../http';
import { getPublicWebsite } from '../website/service';
import { ownDomainOrigin } from '../origin-check';
import { guestCheckout, onlinePaymentsOpen, publicPagesUrl } from '../payments/checkout';
import {
  bookingLinkKey,
  bookingToken,
  findGuestBooking,
  guestView,
  lookUpBooking,
} from './bookings';
import {
  findPublicOrganization,
  getPublicCatalog,
  listPublicDepartures,
  type PublicOrganizationContext,
} from './catalog';
import { findShareImage, shareImageJpeg } from './share-image';
import { notifyBookingConfirmed, notifyRequestReceived, type BookingNotifier } from './notify';
import {
  clientKey,
  FixedWindowLimiter,
  limitByIp,
  RATE_LIMITED_MESSAGE,
  refuseIfLimited,
} from './rate-limit';

/** Public reads per client (ADR-0004 slice 2). */
export const PUBLIC_READS_PER_MINUTE = 120;
/** Guest bookings per client per 10 minutes. */
export const GUEST_BOOKINGS_PER_10_MINUTES = 10;
/** Lookups per client, and per booking reference, per 15 minutes. */
export const LOOKUPS_PER_CLIENT_PER_15_MINUTES = 10;
export const LOOKUPS_PER_REFERENCE_PER_15_MINUTES = 5;
export { BOOKING_NOTICES_PER_ORGANIZATION_PER_HOUR } from './notify';

const NOT_FOUND = 'Booking page not found';
const DOMAIN_NOT_FOUND = 'No business uses this address';
const BOOKING_NOT_FOUND = 'Booking not found';
export const NO_SHARE_IMAGE = 'No picture to share';
export const SHARE_IMAGE_CACHE_CONTROL = 'public, max-age=3600';
export const LOOKUP_NOT_FOUND = 'We could not find a booking with these details.';

/**
 * The public booking page's API (ADR-0004 slice 2), mounted at /api/v1/public. No session: anyone
 * with the link may read. Each router has its own rate-limit state.
 */
export function publicRouter({
  db,
  authSecret,
  notifier,
  webOrigin,
  payments,
  imageStorage,
}: {
  db: PrismaClient;
  /** BETTER_AUTH_SECRET: booking links are signed with a key derived from it. */
  authSecret: string;
  /** Tells the business of new online bookings (shared with the payment webhook). */
  notifier: BookingNotifier;
  /** The web app's origin, for links in those emails and back from checkout. */
  webOrigin: string;
  /** Online deposits (ADR-0005): the gateway client and the key from PAYMENT_KEYS_SECRET. */
  payments: { client: PaymentGatewayClient; keysKey: Buffer | null; liveKeysOnly: boolean };
  /** Where trip photos are served from (ADR-0018); null: photo uploads are off. */
  imageStorage: ImageStorage | null;
}): Router {
  const router = Router();
  const linkKey = bookingLinkKey(authSecret);
  const reads = new FixedWindowLimiter({ max: PUBLIC_READS_PER_MINUTE, windowMs: 60_000 });
  const bookings = new FixedWindowLimiter({
    max: GUEST_BOOKINGS_PER_10_MINUTES,
    windowMs: 10 * 60_000,
  });
  const lookupsByClient = new FixedWindowLimiter({
    max: LOOKUPS_PER_CLIENT_PER_15_MINUTES,
    windowMs: 15 * 60_000,
  });
  const lookupsByReference = new FixedWindowLimiter({
    max: LOOKUPS_PER_REFERENCE_PER_15_MINUTES,
    windowMs: 15 * 60_000,
  });

  router.use((_req, res, next) => {
    // Seats change with every booking: never let a browser or proxy keep an old answer.
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  router.get('/*splat', limitByIp(reads));

  const organizationOf = async (
    req: Request,
    res: Response,
  ): Promise<PublicOrganizationContext | null> => {
    const organization = await findPublicOrganization(db, String(req.params['slug']));
    if (!organization) sendError(res, 404, 'NOT_FOUND', NOT_FOUND);
    return organization;
  };

  // Whose pages a business's own domain shows (ADR-0017 decision 8), for the web app's proxy.
  router.get(
    '/domains/:host',
    handle(async (req, res) => {
      const domain = await findLiveDomain(db, String(req.params['host']));
      if (!domain) return sendError(res, 404, 'NOT_FOUND', DOMAIN_NOT_FOUND);
      const body: PublicDomainResponse = domain;
      res.json(body);
    }),
  );

  router.get(
    '/organizations/:slug',
    handle(async (req, res) => {
      const organization = await organizationOf(req, res);
      if (!organization) return;
      const body: PublicCatalogResponse = await getPublicCatalog(
        db,
        organization,
        await onlinePaymentsOpen({ db, ...payments }, organization),
        imageStorage,
      );
      res.json(body);
    }),
  );

  // The published website, or `{ website: null }` when none shows (ADR-0017): /b/<slug> then
  // shows the trip list.
  router.get(
    '/organizations/:slug/website',
    handle(async (req, res) => {
      const organization = await organizationOf(req, res);
      if (!organization) return;
      const body: PublicWebsiteResponse = await getPublicWebsite(db, imageStorage, organization.id);
      res.json(body);
    }),
  );

  // The picture a shared link shows (ADR-0006 decision 6): `?trip=<serviceId>` for a trip's link.
  router.get(
    '/organizations/:slug/share-image',
    handle(async (req, res) => {
      const organization = await organizationOf(req, res);
      if (!organization) return;
      const trip = req.query['trip'];
      let serviceId: string | null = null;
      if (trip !== undefined) {
        const parsed = serviceIdSchema.safeParse(trip);
        if (!parsed.success) return sendError(res, 404, 'NOT_FOUND', NO_SHARE_IMAGE);
        serviceId = parsed.data;
      }
      const image = imageStorage && (await findShareImage(db, organization.id, serviceId));
      const jpeg = image && imageStorage ? await shareImageJpeg(imageStorage, image) : null;
      if (!jpeg) return sendError(res, 404, 'NOT_FOUND', NO_SHARE_IMAGE);
      // An hour: the address names the business or trip, not the photo, so a changed photo must
      // show soon. Pages add the photo's id (`v`), so a new photo is a new address anyway.
      res.setHeader('Cache-Control', SHARE_IMAGE_CACHE_CONTROL);
      res.type('image/jpeg').send(jpeg);
    }),
  );

  router.get(
    '/organizations/:slug/departures',
    handle(async (req, res) => {
      const organization = await organizationOf(req, res);
      if (!organization) return;
      const query = publicDeparturesQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendError(res, 400, 'BAD_REQUEST', query.error.issues[0]?.message ?? 'Invalid query');
        return;
      }
      const body: PublicDeparturesResponse = await listPublicDepartures(
        db,
        organization,
        query.data,
      );
      res.json(body);
    }),
  );

  router.post(
    '/organizations/:slug/bookings',
    handle(async (req, res) => {
      // Counted before anything else, invalid requests included.
      if (refuseIfLimited(bookings, clientKey(req), req, res)) return;
      const organization = await organizationOf(req, res);
      if (!organization) return;
      const parsed = parseBody(guestBookingRequestSchema, req, res);
      if (!parsed) return;
      const { returnTo, ...input } = parsed;
      // PayMongo sends the guest back to where they booked: the business's own domain (ADR-0017
      // decision 8), else Kumpas's pages, hosted or in the widget.
      const pagesUrl =
        ownDomainOrigin(res) ??
        publicPagesUrl(webOrigin, organization.slug, returnTo === 'embed' ? '/embed/b' : '/b');
      const checkout = await guestCheckout(
        { db, ...payments },
        organization,
        { linkKey, pagesUrl },
        req.log,
      );
      const { booking, replayed } = await createBooking(
        db,
        organization,
        { kind: 'GUEST', ...(checkout ? { checkout } : {}) },
        { ...input, source: 'ONLINE', sourceNote: '' },
      );
      const body: GuestBookingResponse = {
        booking: await guestView(db, booking, organization),
        token: bookingToken(linkKey, organization.id, booking.id),
      };
      if (replayed) {
        res.status(200).json(body);
        return;
      }
      // Ids and counts only, never the guest's details.
      req.log.info(
        {
          event: 'booking.created',
          channel: 'ONLINE',
          organizationId: organization.id,
          bookingId: booking.id,
          departureId: booking.departure.id,
          seatsHeld: booking.seatsHeld,
          isPrivate: booking.isPrivate,
          status: booking.status,
          isRequest: booking.request !== null,
          depositAmount: booking.depositAmount,
        },
        'Guest booking created',
      );
      res.status(201).json(body);
      // After the answer: the guest never waits for email, and a failed one never undoes the
      // booking. A replay (above) sends nothing again. A booking waiting for its deposit is
      // announced once paid (part 5); a request, now, for the business to answer it.
      if (booking.status === 'CONFIRMED') {
        notifyBookingConfirmed(notifier, organization, booking, req.log).catch(() => undefined);
      } else if (booking.request !== null) {
        notifyRequestReceived(notifier, organization, booking, req.log).catch(() => undefined);
      }
    }),
  );

  router.post(
    '/organizations/:slug/bookings/lookup',
    handle(async (req, res) => {
      if (refuseIfLimited(lookupsByClient, clientKey(req), req, res)) return;
      const organization = await organizationOf(req, res);
      if (!organization) return;
      const input = parseBody(bookingLookupRequestSchema, req, res);
      if (!input) return;
      // Per reference, only misses count: guessing a booking's contact is capped, but a stranger
      // cannot lock its guest out by using up the limit (the right contact still gets through
      // until the misses reach it).
      const referenceKey = `${organization.id}:${input.reference}`;
      const blocked = lookupsByReference.blockedFor(referenceKey);
      if (blocked !== null) {
        res.setHeader('Retry-After', String(blocked));
        req.log.warn('Public request rate-limited');
        sendError(res, 429, 'RATE_LIMITED', RATE_LIMITED_MESSAGE);
        return;
      }
      const found = await lookUpBooking(db, linkKey, organization, input.reference, input.contact);
      if (!found) {
        lookupsByReference.hit(referenceKey);
        sendError(res, 404, 'NOT_FOUND', LOOKUP_NOT_FOUND);
        return;
      }
      const body: BookingLookupResponse = found;
      res.json(body);
    }),
  );

  router.get(
    '/organizations/:slug/bookings/:reference',
    handle(async (req, res) => {
      const organization = await organizationOf(req, res);
      if (!organization) return;
      const reference = bookingReferenceSchema.safeParse(req.params['reference']);
      const token = req.query['t'];
      if (!reference.success || typeof token !== 'string') {
        sendError(res, 404, 'NOT_FOUND', BOOKING_NOT_FOUND);
        return;
      }
      const booking = await findGuestBooking(db, linkKey, organization, reference.data, token);
      if (!booking) {
        sendError(res, 404, 'NOT_FOUND', BOOKING_NOT_FOUND);
        return;
      }
      const body: GuestBookingResponse = { booking, token };
      res.json(body);
    }),
  );

  return router;
}
