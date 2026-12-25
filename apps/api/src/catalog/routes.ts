import type { PrismaClient } from '@agova/db';
import {
  closeDateRequestSchema,
  createRentalOutageRequestSchema,
  createRentalRequestSchema,
  createServiceRequestSchema,
  listClosedDatesQuerySchema,
  localDateSchema,
  rentalAvailabilityQuerySchema,
  rentalOutageIdSchema,
  replaceServiceFeesRequestSchema,
  serviceIdSchema,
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
} from '@agova/validation';
import { Router, type Request, type Response } from 'express';
import { errorBody, sendError } from '../errors';
import { handle, parseBody, pathId } from '../http';
import { getMembership, requirePermission } from '../organizations/membership';
import { rentalAvailability } from '../bookings/rentals';
import {
  createRentalOutage,
  endRentalOutage,
  listRentalOutages,
  OUTAGE_NOT_FOUND,
  RENTAL_OUTAGE_CLASH_MESSAGE,
} from '../bookings/rental-outages';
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
        { event: 'service.date_closed', organizationId: id, serviceId, date },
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
      const { id } = getMembership(res).organization;
      const changed = await endRentalOutage(db, id, serviceId, outageId);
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
