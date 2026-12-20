import type { PrismaClient } from '@agova/db';
import {
  BOOKINGS_LIST_MAX,
  createDeparturesRequestSchema,
  departureIdSchema,
  listDeparturesQuerySchema,
  setStartCapacityRequestSchema,
  updateDepartureRequestSchema,
  type CreateDeparturesResponse,
  type DepartureResponse,
  type DeparturesResponse,
} from '@agova/validation';
import { Router, type Request, type Response } from 'express';
import { guestListCsv, GUEST_LIST_STATUSES, sendCsv } from '../bookings/export';
import { listBookings } from '../bookings/bookings';
import { getSession } from '../auth/session';
import { toLocal } from './local-time';
import { sendError } from '../errors';
import { DomainError, handle, parseBody, pathId } from '../http';
import { getMembership, requirePermission } from '../organizations/membership';
import {
  cancelDeparture,
  createDepartures,
  deleteDeparture,
  listDepartures,
  setStartCapacity,
  updateDepartureCapacity,
  type OrganizationContext,
} from './departures';

/**
 * Departure routes (ADR-0004), mounted at /api/v1/organizations/:organizationId/departures after
 * the session and membership checks. Every member may list; changes need `services:manage`.
 */
export function departuresRouter({ db }: { db: PrismaClient }): Router {
  const router = Router({ mergeParams: true });

  const org = (res: Response): OrganizationContext => {
    const { id, timezone } = getMembership(res).organization;
    return { id, timezone };
  };
  const departureIdOf = (req: Request, res: Response) =>
    pathId(departureIdSchema, 'departureId', 'Departure not found', req, res);

  router.get(
    '/',
    requirePermission('organization:view'),
    handle(async (req, res) => {
      const query = listDeparturesQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendError(res, 400, 'BAD_REQUEST', query.error.issues[0]?.message ?? 'Invalid query');
        return;
      }
      const body: DeparturesResponse = await listDepartures(db, org(res), query.data);
      res.json(body);
    }),
  );

  router.post(
    '/',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const input = parseBody(createDeparturesRequestSchema, req, res);
      if (!input) return;
      const body: CreateDeparturesResponse = await createDepartures(db, org(res), input);
      req.log.info(
        {
          event: 'departures.created',
          organizationId: org(res).id,
          serviceId: input.serviceId,
          created: body.departures.length,
          skippedExisting: body.skippedExisting,
          skippedPast: body.skippedPast,
        },
        'Departures created',
      );
      res.status(201).json(body);
    }),
  );

  // One departure's guest list as CSV, for checking guests in (owner decision, 2026-12-20).
  router.get(
    '/:departureId/guests',
    requirePermission('bookings:export'),
    handle(async (req, res) => {
      const departureId = departureIdOf(req, res);
      if (!departureId) return;
      const { id, timezone, currency } = getMembership(res).organization;
      const departure = await db.departure.findFirst({
        where: { id: departureId, organizationId: id },
        select: { startsAt: true },
      });
      if (!departure) throw new DomainError('NOT_FOUND', 'Departure not found');
      const { date, time } = toLocal(departure.startsAt, timezone);
      const { bookings, truncated } = await listBookings(
        db,
        { id, timezone, currency },
        { from: date, to: date, departureId, status: GUEST_LIST_STATUSES },
      );
      // Refused rather than cut short, as the bookings export is (no departure has that many
      // bookings today: seats stop at CAPACITY_MAX).
      if (truncated) {
        sendError(
          res,
          400,
          'BAD_REQUEST',
          `This departure has more than ${BOOKINGS_LIST_MAX} bookings, too many for one file.`,
        );
        return;
      }
      req.log.info(
        {
          event: 'departure.guests_exported',
          organizationId: id,
          departureId,
          userId: getSession(res).user.id,
          bookings: bookings.length,
        },
        'Guest list exported',
      );
      sendCsv(res, `guests-${date}-${time.replace(':', '')}.csv`, guestListCsv(bookings));
    }),
  );

  router.patch(
    '/:departureId',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const departureId = departureIdOf(req, res);
      if (!departureId) return;
      const input = parseBody(updateDepartureRequestSchema, req, res);
      if (!input) return;
      const departure = await updateDepartureCapacity(db, org(res), departureId, input.capacity);
      req.log.info(
        {
          event: 'departure.capacity_changed',
          organizationId: org(res).id,
          departureId,
          capacity: input.capacity,
        },
        'Departure capacity changed',
      );
      const body: DepartureResponse = { departure };
      res.json(body);
    }),
  );

  router.put(
    '/by-start',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const input = parseBody(setStartCapacityRequestSchema, req, res);
      if (!input) return;
      const { departure, created } = await setStartCapacity(db, org(res), input);
      req.log.info(
        {
          event: created ? 'departure.created_from_start' : 'departure.capacity_changed',
          organizationId: org(res).id,
          departureId: departure.id,
          capacity: input.capacity,
        },
        created ? 'Departure created from a start' : 'Departure capacity changed',
      );
      const body: DepartureResponse = { departure };
      res.status(created ? 201 : 200).json(body);
    }),
  );

  router.post(
    '/:departureId/cancel',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const departureId = departureIdOf(req, res);
      if (!departureId) return;
      const departure = await cancelDeparture(db, org(res), departureId);
      req.log.info(
        { event: 'departure.cancelled', organizationId: org(res).id, departureId },
        'Departure cancelled',
      );
      const body: DepartureResponse = { departure };
      res.json(body);
    }),
  );

  router.delete(
    '/:departureId',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const departureId = departureIdOf(req, res);
      if (!departureId) return;
      await deleteDeparture(db, org(res), departureId);
      req.log.info(
        { event: 'departure.deleted', organizationId: org(res).id, departureId },
        'Departure deleted',
      );
      res.status(204).end();
    }),
  );

  return router;
}
