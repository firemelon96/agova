import type { PrismaClient } from '@agova/db';
import {
  addHouseRoomRequestSchema,
  closeDateRequestSchema,
  createAccommodationRequestSchema,
  createRentalOutageRequestSchema,
  createRentalRequestSchema,
  createServiceRequestSchema,
  listClosedDatesQuerySchema,
  localDateSchema,
  rentalAvailabilityQuerySchema,
  rentalOutageIdSchema,
  replaceServiceFeesRequestSchema,
  seasonIdSchema,
  seasonRequestSchema,
  serviceIdSchema,
  stayAvailabilityQuerySchema,
  updateAccommodationRequestSchema,
  updateRentalRequestSchema,
  updateServiceRequestSchema,
  type ClosedDateResponse,
  type ClosedDatesResponse,
  type RentalAvailabilityResponse,
  type RentalOutageClashResponse,
  type RentalOutageResponse,
  type RentalOutagesResponse,
  type Service,
  type ServiceResponse,
  type ServicesResponse,
  type StayAvailabilityResponse,
} from '@agova/validation';
import { Router, type Request, type Response } from 'express';
import { errorBody, sendError } from '../errors';
import { handle, parseBody, pathId } from '../http';
import { getMembership, requirePermission } from '../organizations/membership';
import { rentalAvailability } from '../bookings/rentals';
import { stayAvailability } from '../bookings/stays';
import {
  createRentalOutage,
  endRentalOutage,
  listRentalOutages,
  OUTAGE_NOT_FOUND,
  RENTAL_OUTAGE_CLASH_MESSAGE,
} from '../bookings/rental-outages';
import {
  addSeason,
  createAccommodation,
  removeSeason,
  SEASON_NOT_FOUND,
  updateAccommodation,
  updateSeason,
} from './accommodation';
import { addHouseRoom, removeHouseRoom, ROOM_NOT_IN_HOUSE } from './house-rooms';
import { closeDate, listClosedDates, reopenDate } from './closed-dates';
import { createRental, updateRental } from './rentals';
import {
  createService,
  requireWebsitePlanForDetails,
  getService,
  listServices,
  transferTripsThrough,
  serviceLimitOf,
  replaceServiceFees,
  setServiceStatus,
  updateService,
} from './services';

/**
 * Service catalog routes (ADR-0004), mounted at /api/v1/organizations/:organizationId/services
 * after the session and membership checks. Every member may read; changes need
 * `services:manage` (owners and admins, ADR-0012).
 */
export function servicesRouter({ db }: { db: PrismaClient }): Router {
  const router = Router({ mergeParams: true });

  const orgId = (res: Response) => getMembership(res).organization.id;
  const serviceIdOf = (req: Request, res: Response) =>
    pathId(serviceIdSchema, 'serviceId', 'Service not found', req, res);
  const dateOf = (req: Request, res: Response) => {
    const parsed = localDateSchema.safeParse(req.params['date']);
    if (!parsed.success) {
      sendError(res, 400, 'BAD_REQUEST', parsed.error.issues[0]?.message ?? 'Invalid date');
      return null;
    }
    return parsed.data;
  };
  const send = (res: Response, service: Service, status = 200) => {
    const body: ServiceResponse = { service };
    res.status(status).json(body);
  };

  router.get(
    '/',
    requirePermission('organization:view'),
    handle(async (_req, res) => {
      const { id, timezone } = getMembership(res).organization;
      const [services, serviceLimit, tripsThrough] = await Promise.all([
        listServices(db, orgId(res)),
        serviceLimitOf(db, orgId(res)),
        transferTripsThrough(db, { id, timezone }),
      ]);
      const body: ServicesResponse = { services, serviceLimit, tripsThrough };
      res.json(body);
    }),
  );

  router.post(
    '/',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const input = parseBody(createServiceRequestSchema, req, res);
      if (!input) return;
      requireWebsitePlanForDetails(getMembership(res).organization.plan, input);
      const service = await createService(db, orgId(res), input);
      req.log.info(
        { event: 'service.created', organizationId: orgId(res), serviceId: service.id },
        'Service created',
      );
      send(res, service, 201);
    }),
  );

  // Rentals (ADR-0021) have their own settings; they are read, published and archived as any
  // service.
  router.post(
    '/rentals',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const input = parseBody(createRentalRequestSchema, req, res);
      if (!input) return;
      requireWebsitePlanForDetails(getMembership(res).organization.plan, input);
      const service = await createRental(db, orgId(res), input);
      req.log.info(
        { event: 'service.created', organizationId: orgId(res), serviceId: service.id },
        'Rental created',
      );
      send(res, service, 201);
    }),
  );

  // Accommodation (ADR-0022): a room type or an entire house by the night, with its own settings
  // and season prices.
  router.post(
    '/accommodation',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const input = parseBody(createAccommodationRequestSchema, req, res);
      if (!input) return;
      requireWebsitePlanForDetails(getMembership(res).organization.plan, input);
      const service = await createAccommodation(db, orgId(res), input);
      req.log.info(
        { event: 'service.created', organizationId: orgId(res), serviceId: service.id },
        'Accommodation created',
      );
      send(res, service, 201);
    }),
  );

  router.patch(
    '/:serviceId/accommodation',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const input = parseBody(updateAccommodationRequestSchema, req, res);
      if (!input) return;
      const { plan } = getMembership(res).organization;
      requireWebsitePlanForDetails(plan, input);
      const service = await updateAccommodation(db, orgId(res), serviceId, input);
      req.log.info(
        {
          event: 'service.updated',
          organizationId: orgId(res),
          serviceId,
          fields: Object.keys(input),
        },
        'Accommodation updated',
      );
      send(res, service);
    }),
  );

  // Season prices answer with the whole service, its seasons in order.
  const seasonLog = (req: Request, res: Response, serviceId: string, change: string) =>
    req.log.info(
      { event: `service.season_${change}`, organizationId: orgId(res), serviceId },
      `Season ${change}`,
    );
  const seasonOf = (req: Request, res: Response) =>
    pathId(seasonIdSchema, 'seasonId', SEASON_NOT_FOUND, req, res);

  router.post(
    '/:serviceId/seasons',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const input = parseBody(seasonRequestSchema, req, res);
      if (!input) return;
      const service = await addSeason(db, orgId(res), serviceId, input);
      seasonLog(req, res, serviceId, 'added');
      send(res, service, 201);
    }),
  );

  router.put(
    '/:serviceId/seasons/:seasonId',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const seasonId = seasonOf(req, res);
      if (!seasonId) return;
      const input = parseBody(seasonRequestSchema, req, res);
      if (!input) return;
      const service = await updateSeason(db, orgId(res), serviceId, seasonId, input);
      seasonLog(req, res, serviceId, 'updated');
      send(res, service);
    }),
  );

  router.delete(
    '/:serviceId/seasons/:seasonId',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const seasonId = seasonOf(req, res);
      if (!seasonId) return;
      const service = await removeSeason(db, orgId(res), serviceId, seasonId);
      seasonLog(req, res, serviceId, 'removed');
      send(res, service);
    }),
  );

  // The rooms an entire house is made of (ADR-0022 decision 14); each answers with the house.
  router.post(
    '/:serviceId/house-rooms',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const input = parseBody(addHouseRoomRequestSchema, req, res);
      if (!input) return;
      const service = await addHouseRoom(db, orgId(res), serviceId, input.roomServiceId);
      req.log.info(
        {
          event: 'service.house_room_added',
          organizationId: orgId(res),
          serviceId,
          roomServiceId: input.roomServiceId,
        },
        'Room added to house',
      );
      send(res, service);
    }),
  );

  router.delete(
    '/:serviceId/house-rooms/:roomServiceId',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const roomServiceId = pathId(serviceIdSchema, 'roomServiceId', ROOM_NOT_IN_HOUSE, req, res);
      if (!roomServiceId) return;
      const service = await removeHouseRoom(db, orgId(res), serviceId, roomServiceId);
      req.log.info(
        {
          event: 'service.house_room_removed',
          organizationId: orgId(res),
          serviceId,
          roomServiceId,
        },
        'Room taken out of house',
      );
      send(res, service);
    }),
  );

  // How many of a rental's items are free for a period, for staff booking it (ADR-0021).
  router.get(
    '/:serviceId/rental-availability',
    requirePermission('bookings:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const query = rentalAvailabilityQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendError(res, 400, 'BAD_REQUEST', query.error.issues[0]?.message ?? 'Invalid query');
        return;
      }
      const { id, timezone, currency } = getMembership(res).organization;
      const body: RentalAvailabilityResponse = {
        availability: await rentalAvailability(
          db,
          { id, timezone, currency },
          serviceId,
          query.data,
        ),
      };
      res.json(body);
    }),
  );

  // How many of an accommodation's rooms are free for a stay, for staff booking it (ADR-0022).
  router.get(
    '/:serviceId/stay-availability',
    requirePermission('bookings:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const query = stayAvailabilityQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendError(res, 400, 'BAD_REQUEST', query.error.issues[0]?.message ?? 'Invalid query');
        return;
      }
      const { id, timezone, currency } = getMembership(res).organization;
      const body: StayAvailabilityResponse = {
        availability: await stayAvailability(db, { id, timezone, currency }, serviceId, query.data),
      };
      res.json(body);
    }),
  );

  router.patch(
    '/:serviceId/rental',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const input = parseBody(updateRentalRequestSchema, req, res);
      if (!input) return;
      const service = await updateRental(
        db,
        orgId(res),
        serviceId,
        input,
        getMembership(res).organization.plan,
      );
      req.log.info(
        {
          event: 'service.updated',
          organizationId: orgId(res),
          serviceId,
          fields: Object.keys(input),
        },
        'Rental updated',
      );
      send(res, service);
    }),
  );

  router.get(
    '/:serviceId',
    requirePermission('organization:view'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      send(res, await getService(db, orgId(res), serviceId));
    }),
  );

  router.patch(
    '/:serviceId',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const input = parseBody(updateServiceRequestSchema, req, res);
      if (!input) return;
      const { plan } = getMembership(res).organization;
      requireWebsitePlanForDetails(plan, input);
      const service = await updateService(db, orgId(res), serviceId, input, plan);
      req.log.info(
        {
          event: 'service.updated',
          organizationId: orgId(res),
          serviceId,
          fields: Object.keys(input),
        },
        'Service updated',
      );
      send(res, service);
    }),
  );

  for (const [action, status] of [
    ['publish', 'PUBLISHED'],
    ['archive', 'ARCHIVED'],
  ] as const) {
    router.post(
      `/:serviceId/${action}`,
      requirePermission('services:manage'),
      handle(async (req, res) => {
        const serviceId = serviceIdOf(req, res);
        if (!serviceId) return;
        const service = await setServiceStatus(db, orgId(res), serviceId, status);
        req.log.info(
          { event: `service.${action}ed`, organizationId: orgId(res), serviceId },
          `Service ${action}ed`,
        );
        send(res, service);
      }),
    );
  }

  router.put(
    '/:serviceId/fees',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const input = parseBody(replaceServiceFeesRequestSchema, req, res);
      if (!input) return;
      const service = await replaceServiceFees(db, orgId(res), serviceId, input);
      req.log.info(
        {
          event: 'service.fees_replaced',
          organizationId: orgId(res),
          serviceId,
          count: input.fees.length,
        },
        'Service fees replaced',
      );
      send(res, service);
    }),
  );

  // Closed dates (ADR-0015): every member sees them; owners and admins close and reopen.
  router.get(
    '/:serviceId/closed-dates',
    requirePermission('organization:view'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const query = listClosedDatesQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendError(res, 400, 'BAD_REQUEST', query.error.issues[0]?.message ?? 'Invalid query');
        return;
      }
      const body: ClosedDatesResponse = {
        closedDates: await listClosedDates(db, orgId(res), serviceId, query.data),
      };
      res.json(body);
    }),
  );

  router.put(
    '/:serviceId/closed-dates/:date',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const date = dateOf(req, res);
      if (!date) return;
      const input = parseBody(closeDateRequestSchema, req, res);
      if (!input) return;
      const { id, timezone } = getMembership(res).organization;
      const closedDate = await closeDate(db, { id, timezone }, serviceId, date, input);
      req.log.info(
        {
          event: 'service.date_closed',
          organizationId: id,
          serviceId,
          date,
          ...(input.through !== undefined && { through: input.through }),
        },
        'Service date closed',
      );
      const body: ClosedDateResponse = { closedDate };
      res.json(body);
    }),
  );

  router.delete(
    '/:serviceId/closed-dates/:date',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const date = dateOf(req, res);
      if (!date) return;
      await reopenDate(db, orgId(res), serviceId, date);
      req.log.info(
        { event: 'service.date_reopened', organizationId: orgId(res), serviceId, date },
        'Service date reopened',
      );
      res.status(204).end();
    }),
  );

  // Items out of use (ADR-0021 decisions 13-19): everyone on the team, staff too, takes them out
  // and puts them back. Notes are for the team, so never logged or shown to guests.
  router.get(
    '/:serviceId/outages',
    requirePermission('bookings:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const { id, timezone } = getMembership(res).organization;
      const body: RentalOutagesResponse = {
        outages: await listRentalOutages(db, { id, timezone }, serviceId),
      };
      res.json(body);
    }),
  );

  router.post(
    '/:serviceId/outages',
    requirePermission('bookings:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const input = parseBody(createRentalOutageRequestSchema, req, res);
      if (!input) return;
      const { id, timezone } = getMembership(res).organization;
      const result = await createRentalOutage(db, { id, timezone }, serviceId, input);
      if ('clash' in result) {
        const body: RentalOutageClashResponse = {
          ...errorBody(res, 'CONFLICT', RENTAL_OUTAGE_CLASH_MESSAGE),
          clash: result.clash,
        };
        res.status(409).json(body);
        return;
      }
      const { outage, replayed } = result;
      if (!replayed) {
        req.log.info(
          {
            event: 'rental.items_out',
            organizationId: id,
            serviceId,
            outageId: outage.id,
            count: outage.count,
          },
          'Rental items taken out of use',
        );
      }
      const body: RentalOutageResponse = { outage };
      res.status(replayed ? 200 : 201).json(body);
    }),
  );

  // "Back in use" for items out now, "Remove" for planned ones.
  router.delete(
    '/:serviceId/outages/:outageId',
    requirePermission('bookings:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const outageId = pathId(rentalOutageIdSchema, 'outageId', OUTAGE_NOT_FOUND, req, res);
      if (!outageId) return;
      const { id, timezone } = getMembership(res).organization;
      const changed = await endRentalOutage(db, { id, timezone }, serviceId, outageId);
      if (changed) {
        req.log.info(
          { event: 'rental.items_back', organizationId: id, serviceId, outageId },
          'Rental items back in use',
        );
      }
      res.status(204).end();
    }),
  );

  return router;
}
