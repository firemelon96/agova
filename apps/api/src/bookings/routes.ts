import type { PrismaClient } from '@agova/db';
import {
  bookingIdSchema,
  cancelBookingRequestSchema,
  createBookingRequestSchema,
  listBookingsQuerySchema,
  setBookingStatusRequestSchema,
  type BookingResponse,
  type BookingsResponse,
} from '@agova/validation';
import { Router, type Request, type Response } from 'express';
import { getSession } from '../auth/session';
import { sendError } from '../errors';
import { handle, parseBody, pathId } from '../http';
import { getMembership, requirePermission } from '../organizations/membership';
import {
  cancelBooking,
  createBooking,
  getBooking,
  listBookings,
  setBookingStatus,
  type BookingOrganization,
} from './bookings';

/**
 * Booking routes (ADR-0004), mounted at /api/v1/organizations/:organizationId/bookings after the
 * session and membership checks. Bookings hold guests' contact details, so every route needs
 * `bookings:manage`. Logs carry ids only, never guest details.
 */
export function bookingsRouter({ db }: { db: PrismaClient }): Router {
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
      const { booking, replayed } = await createBooking(db, org(res), actor(res), input);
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
          departureId: booking.departure.id,
          seatsHeld: booking.seatsHeld,
          isPrivate: booking.isPrivate,
          overridden: booking.price.overrideReason !== null,
        },
        'Booking created',
      );
      res.status(201).json(body);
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

  return router;
}
