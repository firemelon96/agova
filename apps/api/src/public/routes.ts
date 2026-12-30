import type { PrismaClient } from '@agova/db';
import type { PaymentGatewayClient } from '@agova/payments';
import {
  type PublicWebsiteResponse,
  bookingLookupRequestSchema,
  bookingReferenceSchema,
  guestBookingRequestSchema,
  guestRentalBookingRequestSchema,
  guestStayBookingRequestSchema,
  publicDeparturesQuerySchema,
  publicStayNightsQuerySchema,
  rentalAvailabilityQuerySchema,
  serviceIdSchema,
  type BookingLookupResponse,
  type GuestBookingResponse,
  type PublicCatalogResponse,
  type PublicDeparturesResponse,
  type PublicRentalAvailabilityResponse,
  type PublicStayNightsResponse,
} from '@agova/validation';
import { Router, type Request, type Response } from 'express';
import type { ImageStorage } from '../media/storage';
import { sendError } from '../errors';
import { createBooking, type BookingChannel } from '../bookings/bookings';
import { createRentalBooking, publicRentalAvailability } from '../bookings/rentals';
import { createStayBooking, publicStayNights } from '../bookings/stays';
import { handle, parseBody } from '../http';
import { getPublicWebsite } from '../website/service';
import { guestCheckout, onlinePaymentsOpen } from '../payments/checkout';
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
import { ConnectionHolds } from './connection-holds';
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
  const connectionHolds = new ConnectionHolds((ids) =>
    db.booking.count({ where: { id: { in: ids }, status: 'PENDING' } }),
  );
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

  /** The booking as the guest sees it; a new one is logged, then announced by email. */
  const answerBooking = async (
    req: Request,
    res: Response,
    organization: PublicOrganizationContext,
    { booking, replayed }: Awaited<ReturnType<typeof createBooking>>,
  ): Promise<void> => {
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
        departureId: booking.departure?.id ?? null,
        rentalServiceId: booking.rental?.serviceId ?? booking.stay?.serviceId ?? null,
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
  };

  const guestChannel = async (
    req: Request,
    organization: PublicOrganizationContext,
    returnTo: 'page' | 'embed',
  ): Promise<BookingChannel> => {
    const checkout = await guestCheckout(
      { db, ...payments },
      organization,
      { webOrigin, linkKey, returnPath: returnTo === 'embed' ? '/embed/b' : '/b' },
      req.log,
    );
    return {
      kind: 'GUEST',
      ...(checkout ? { checkout } : {}),
      reserveHold: () => connectionHolds.reserve(`${organization.id}:${clientKey(req)}`),
    };
  };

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
      const channel = await guestChannel(req, organization, returnTo);
      const made = await createBooking(db, organization, channel, {
        ...input,
        source: 'ONLINE',
        sourceNote: '',
      });
      await answerBooking(req, res, organization, made);
    }),
  );

  // A rental's items for a period (ADR-0021). Counted with the bookings above: one limit.
  router.post(
    '/organizations/:slug/bookings/rentals',
    handle(async (req, res) => {
      if (refuseIfLimited(bookings, clientKey(req), req, res)) return;
      const organization = await organizationOf(req, res);
      if (!organization) return;
      const parsed = parseBody(guestRentalBookingRequestSchema, req, res);
      if (!parsed) return;
      const { returnTo, ...input } = parsed;
      const channel = await guestChannel(req, organization, returnTo);
      const made = await createRentalBooking(db, organization, channel, {
        ...input,
        source: 'ONLINE',
        sourceNote: '',
      });
      await answerBooking(req, res, organization, made);
    }),
  );

  router.get(
    '/organizations/:slug/rentals/:serviceId/availability',
    handle(async (req, res) => {
      const organization = await organizationOf(req, res);
      if (!organization) return;
      const serviceId = serviceIdSchema.safeParse(req.params['serviceId']);
      if (!serviceId.success) return sendError(res, 404, 'NOT_FOUND', 'Rental not found');
      const query = rentalAvailabilityQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendError(res, 400, 'BAD_REQUEST', query.error.issues[0]?.message ?? 'Invalid query');
        return;
      }
      const body: PublicRentalAvailabilityResponse = {
        availability: await publicRentalAvailability(db, organization, serviceId.data, query.data),
      };
      res.json(body);
    }),
  );

  // One room, or an entire house, for some nights (ADR-0022). Counted with the bookings above.
  router.post(
    '/organizations/:slug/bookings/stays',
    handle(async (req, res) => {
      if (refuseIfLimited(bookings, clientKey(req), req, res)) return;
      const organization = await organizationOf(req, res);
      if (!organization) return;
      const parsed = parseBody(guestStayBookingRequestSchema, req, res);
      if (!parsed) return;
      const { returnTo, shown, ...input } = parsed;
      const channel = await guestChannel(req, organization, returnTo);
      const made = await createStayBooking(
        db,
        organization,
        { ...channel, shown },
        {
          ...input,
          rooms: 1,
          source: 'ONLINE',
          sourceNote: '',
        },
      );
      await answerBooking(req, res, organization, made);
    }),
  );

  router.get(
    '/organizations/:slug/accommodation/:serviceId/nights',
    handle(async (req, res) => {
      const organization = await organizationOf(req, res);
      if (!organization) return;
      const serviceId = serviceIdSchema.safeParse(req.params['serviceId']);
      if (!serviceId.success) return sendError(res, 404, 'NOT_FOUND', 'Accommodation not found');
      const query = publicStayNightsQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendError(res, 400, 'BAD_REQUEST', query.error.issues[0]?.message ?? 'Invalid query');
        return;
      }
      const body: PublicStayNightsResponse = {
        nights: await publicStayNights(db, organization, serviceId.data, query.data),
      };
      res.json(body);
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
