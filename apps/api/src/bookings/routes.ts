import type { PrismaClient } from '@agova/db';
import type { PaymentGatewayClient } from '@agova/payments';
import {
  approveRequestSchema,
  BOOKINGS_LIST_MAX,
  bookingIdSchema,
  cancelBookingRequestSchema,
  createBookingRequestSchema,
  createRentalBookingRequestSchema,
  createStayBookingRequestSchema,
  rentalDaysQuerySchema,
  declineRequestSchema,
  listBookingsQuerySchema,
  paymentIdSchema,
  recordPaymentRequestSchema,
  setBookingStatusRequestSchema,
  updateBookingRequestSchema,
  voidPaymentRequestSchema,
  type PaymentKind,
  type BookingResponse,
  type BookingsResponse,
  type RentalDaysResponse,
  type StayNightsResponse,
} from '@agova/validation';
import { Router, type Request, type Response } from 'express';
import { getSession } from '../auth/session';
import { sendError } from '../errors';
import { handle, parseBody, pathId } from '../http';
import { getMembership, requirePermission } from '../organizations/membership';
import { guestCheckout } from '../payments/checkout';
import {
  cancelBooking,
  createBooking,
  getBooking,
  listBookings,
  listRequests,
  setBookingStatus,
  updateBooking,
  type BookingOrganization,
} from './bookings';
import { bookingsCsv, sendCsv } from './export';
import { recordPayment, voidPayment } from './payments';
import { createRentalBooking, rentalDays } from './rentals';
import { createStayBooking, stayNightsOf } from './stays';
import { notifyRequestAnswered, type BookingNotifier } from '../public/notify';
import { approveRequest, declineRequest } from './requests';

export interface BookingsRouterDeps {
  db: PrismaClient;
  /** Online deposits (ADR-0005), for approving a request that takes one. */
  payments: { client: PaymentGatewayClient; keysKey: Buffer | null; liveKeysOnly: boolean };
  /** The web app's origin and the booking-link key: the guest returns from checkout to it. */
  webOrigin: string;
  linkKey: Buffer;
  /** Tells the guest the answer to their request (shared limits with the public page). */
  notifier: BookingNotifier;
}

/**
 * Booking routes (ADR-0004), mounted at /api/v1/organizations/:organizationId/bookings after the
 * session and membership checks. Bookings hold guests' contact details, so every route needs
 * `bookings:manage`; voiding payments and recording refunds also need `payments:adjust`. Logs
 * carry ids and amounts only, never guest details.
 */
export function bookingsRouter({
  db,
  payments,
  webOrigin,
  linkKey,
  notifier,
}: BookingsRouterDeps): Router {
  const router = Router({ mergeParams: true });
  router.use(requirePermission('bookings:manage'));

  const org = (res: Response): BookingOrganization => {
    const { id, timezone, currency } = getMembership(res).organization;
    return { id, timezone, currency };
  };
  const actor = (res: Response) => getSession(res).user.id;
  const bookingIdOf = (req: Request, res: Response) =>
    pathId(bookingIdSchema, 'bookingId', 'Booking not found', req, res);

  router.get(
    '/',
    handle(async (req, res) => {
      const query = listBookingsQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendError(res, 400, 'BAD_REQUEST', query.error.issues[0]?.message ?? 'Invalid query');
        return;
      }
      const body: BookingsResponse = await listBookings(db, org(res), query.data);
      res.json(body);
    }),
  );

  router.post(
    '/',
    handle(async (req, res) => {
      const input = parseBody(createBookingRequestSchema, req, res);
      if (!input) return;
      const { booking, replayed } = await createBooking(
        db,
        org(res),
        { kind: 'STAFF', actorId: actor(res) },
        input,
      );
      const body: BookingResponse = { booking };
      if (replayed) {
        // The same request again: the booking it already made, and no new seats.
        res.status(200).json(body);
        return;
      }
      req.log.info(
        {
          event: 'booking.created',
          organizationId: org(res).id,
          bookingId: booking.id,
          departureId: booking.departure?.id ?? null,
          seatsHeld: booking.seatsHeld,
          isPrivate: booking.isPrivate,
          overridden: booking.price.overrideReason !== null,
        },
        'Booking created',
      );
      res.status(201).json(body);
    }),
  );

  // A staff booking of a rental's items for a period (ADR-0021): confirmed, no deposit.
  // Each rental's items day by day, for Week and Month (ADR-0021 task 8).
  router.get(
    '/rental-days',
    handle(async (req, res) => {
      const query = rentalDaysQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendError(res, 400, 'BAD_REQUEST', query.error.issues[0]?.message ?? 'Invalid query');
        return;
      }
      const body: RentalDaysResponse = { rentals: await rentalDays(db, org(res), query.data) };
      res.json(body);
    }),
  );

  router.post(
    '/rentals',
    handle(async (req, res) => {
      const input = parseBody(createRentalBookingRequestSchema, req, res);
      if (!input) return;
      const { booking, replayed } = await createRentalBooking(
        db,
        org(res),
        { kind: 'STAFF', actorId: actor(res) },
        input,
      );
      const body: BookingResponse = { booking };
      if (replayed) {
        res.status(200).json(body);
        return;
      }
      req.log.info(
        {
          event: 'booking.created',
          organizationId: org(res).id,
          bookingId: booking.id,
          rentalServiceId: booking.rental?.serviceId ?? null,
          items: booking.rental?.count ?? null,
          overridden: booking.price.overrideReason !== null,
        },
        'Rental booking created',
      );
      res.status(201).json(body);
    }),
  );

  // Each accommodation's nights, for Week and Month (ADR-0022); the query is rental-days'.
  router.get(
    '/stay-nights',
    handle(async (req, res) => {
      const query = rentalDaysQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendError(res, 400, 'BAD_REQUEST', query.error.issues[0]?.message ?? 'Invalid query');
        return;
      }
      const body: StayNightsResponse = {
        accommodation: await stayNightsOf(db, org(res), query.data),
      };
      res.json(body);
    }),
  );

  // A staff booking of an accommodation's rooms for some nights (ADR-0022): confirmed, no deposit.
  router.post(
    '/stays',
    handle(async (req, res) => {
      const input = parseBody(createStayBookingRequestSchema, req, res);
      if (!input) return;
      const { booking, replayed } = await createStayBooking(
        db,
        org(res),
        { kind: 'STAFF', actorId: actor(res) },
        input,
      );
      const body: BookingResponse = { booking };
      if (replayed) {
        res.status(200).json(body);
        return;
      }
      req.log.info(
        {
          event: 'booking.created',
          organizationId: org(res).id,
          bookingId: booking.id,
          stayServiceId: input.serviceId,
          rooms: input.rooms,
          nights: booking.stay?.nights ?? null,
          overridden: booking.price.overrideReason !== null,
        },
        'Stay booking created',
      );
      res.status(201).json(body);
    }),
  );

  // The list's bookings as CSV, with the same filters (owner decision, 2026-12-20). Every
  // booking that matches, never a partial file: past BOOKINGS_LIST_MAX the range is too wide.
  router.get(
    '/export',
    requirePermission('bookings:export'),
    handle(async (req, res) => {
      const query = listBookingsQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendError(res, 400, 'BAD_REQUEST', query.error.issues[0]?.message ?? 'Invalid query');
        return;
      }
      const { page: _page, pageSize: _size, ...filters } = query.data;
      const { bookings, truncated } = await listBookings(db, org(res), filters);
      if (truncated) {
        sendError(
          res,
          400,
          'BAD_REQUEST',
          `More than ${BOOKINGS_LIST_MAX} bookings match. Choose fewer dates and download again.`,
        );
        return;
      }
      req.log.info(
        {
          event: 'bookings.exported',
          organizationId: org(res).id,
          userId: actor(res),
          bookings: bookings.length,
        },
        'Bookings exported',
      );
      sendCsv(
        res,
        `bookings-${filters.from}-to-${filters.to}.csv`,
        bookingsCsv(bookings, org(res).timezone),
      );
    }),
  );

  // Guests' requests waiting for an answer (ADR-0004 decision 3), soonest to expire first.
  router.get(
    '/requests',
    handle(async (_req, res) => {
      const body: BookingsResponse = await listRequests(db, org(res));
      res.json(body);
    }),
  );

  router.get(
    '/:bookingId',
    handle(async (req, res) => {
      const bookingId = bookingIdOf(req, res);
      if (!bookingId) return;
      const body: BookingResponse = { booking: await getBooking(db, org(res), bookingId) };
      res.json(body);
    }),
  );

  // Guest details and notes only (owner decision, 2026-12-09); seats, price and status do not move.
  router.patch(
    '/:bookingId',
    handle(async (req, res) => {
      const bookingId = bookingIdOf(req, res);
      if (!bookingId) return;
      const input = parseBody(updateBookingRequestSchema, req, res);
      if (!input) return;
      const { booking, changed } = await updateBooking(db, org(res), bookingId, input);
      if (changed) {
        req.log.info(
          { event: 'booking.updated', organizationId: org(res).id, bookingId },
          'Booking updated',
        );
      }
      const body: BookingResponse = { booking };
      res.json(body);
    }),
  );

  router.post(
    '/:bookingId/cancel',
    handle(async (req, res) => {
      const bookingId = bookingIdOf(req, res);
      if (!bookingId) return;
      const input = parseBody(cancelBookingRequestSchema, req, res);
      if (!input) return;
      const { booking, changed } = await cancelBooking(
        db,
        org(res),
        actor(res),
        bookingId,
        input.reason,
      );
      if (changed) {
        req.log.info(
          { event: 'booking.cancelled', organizationId: org(res).id, bookingId },
          'Booking cancelled',
        );
      }
      const body: BookingResponse = { booking };
      res.json(body);
    }),
  );

  router.post(
    '/:bookingId/approve',
    handle(async (req, res) => {
      const bookingId = bookingIdOf(req, res);
      if (!bookingId) return;
      if (!parseBody(approveRequestSchema, req, res)) return;
      const { organization } = getMembership(res);
      const { slug } = organization;
      const openCheckout = () =>
        slug
          ? guestCheckout(
              { db, ...payments },
              { ...organization, slug },
              { webOrigin, linkKey },
              req.log,
            )
          : Promise.resolve(undefined);
      const { booking, changed } = await approveRequest(
        db,
        organization,
        actor(res),
        bookingId,
        openCheckout,
      );
      if (changed) {
        req.log.info(
          {
            event: 'booking.request_approved',
            organizationId: organization.id,
            bookingId,
            status: booking.status,
            depositAmount: booking.depositAmount,
          },
          'Booking request approved',
        );
      }
      const body: BookingResponse = { booking };
      res.json(body);
      // After the answer, once: a repeated approval sends nothing.
      if (changed) {
        notifyRequestAnswered(notifier, organization, booking, req.log).catch(() => undefined);
      }
    }),
  );

  router.post(
    '/:bookingId/decline',
    handle(async (req, res) => {
      const bookingId = bookingIdOf(req, res);
      if (!bookingId) return;
      const input = parseBody(declineRequestSchema, req, res);
      if (!input) return;
      const { booking, changed } = await declineRequest(
        db,
        org(res),
        actor(res),
        bookingId,
        input.note,
      );
      if (changed) {
        // The note may name the guest: never logged.
        req.log.info(
          { event: 'booking.request_declined', organizationId: org(res).id, bookingId },
          'Booking request declined',
        );
      }
      const body: BookingResponse = { booking };
      res.json(body);
      if (changed) {
        notifyRequestAnswered(notifier, org(res), booking, req.log).catch(() => undefined);
      }
    }),
  );

  router.post(
    '/:bookingId/status',
    handle(async (req, res) => {
      const bookingId = bookingIdOf(req, res);
      if (!bookingId) return;
      const input = parseBody(setBookingStatusRequestSchema, req, res);
      if (!input) return;
      const { booking, changed } = await setBookingStatus(
        db,
        org(res),
        actor(res),
        bookingId,
        input.status,
      );
      if (changed) {
        req.log.info(
          {
            event: 'booking.status_changed',
            organizationId: org(res).id,
            bookingId,
            status: input.status,
          },
          'Booking status changed',
        );
      }
      const body: BookingResponse = { booking };
      res.json(body);
    }),
  );

  const record = (kind: PaymentKind) =>
    handle(async (req, res) => {
      const bookingId = bookingIdOf(req, res);
      if (!bookingId) return;
      const input = parseBody(recordPaymentRequestSchema, req, res);
      if (!input) return;
      const { booking, replayed } = await recordPayment(
        db,
        org(res),
        actor(res),
        bookingId,
        kind,
        input,
      );
      const body: BookingResponse = { booking };
      if (replayed) {
        res.status(200).json(body);
        return;
      }
      req.log.info(
        {
          event: kind === 'PAYMENT' ? 'payment.recorded' : 'refund.recorded',
          organizationId: org(res).id,
          bookingId,
          amount: input.amount,
          method: input.method,
        },
        kind === 'PAYMENT' ? 'Payment recorded' : 'Refund recorded',
      );
      res.status(201).json(body);
    });

  router.post('/:bookingId/payments', record('PAYMENT'));
  router.post('/:bookingId/refunds', requirePermission('payments:adjust'), record('REFUND'));

  router.post(
    '/:bookingId/payments/:paymentId/void',
    requirePermission('payments:adjust'),
    handle(async (req, res) => {
      const bookingId = bookingIdOf(req, res);
      if (!bookingId) return;
      const paymentId = pathId(paymentIdSchema, 'paymentId', 'Payment not found', req, res);
      if (!paymentId) return;
      const input = parseBody(voidPaymentRequestSchema, req, res);
      if (!input) return;
      const { booking, changed } = await voidPayment(
        db,
        org(res),
        actor(res),
        bookingId,
        paymentId,
        input.reason,
      );
      if (changed) {
        req.log.info(
          { event: 'payment.voided', organizationId: org(res).id, bookingId, paymentId },
          'Payment voided',
        );
      }
      const body: BookingResponse = { booking };
      res.json(body);
    }),
  );

  return router;
}
