import type { PrismaClient } from '@agova/db';
import {
  createServiceRequestSchema,
  replaceServiceFeesRequestSchema,
  serviceIdSchema,
  updateServiceRequestSchema,
  type Service,
  type ServiceResponse,
  type ServicesResponse,
} from '@agova/validation';
import { Router, type Request, type Response } from 'express';
import { handle, parseBody, pathId } from '../http';
import { getMembership, requirePermission } from '../organizations/membership';
import {
  createService,
  getService,
  listServices,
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
  const send = (res: Response, service: Service, status = 200) => {
    const body: ServiceResponse = { service };
    res.status(status).json(body);
  };

  router.get(
    '/',
    requirePermission('organization:view'),
    handle(async (_req, res) => {
      const body: ServicesResponse = { services: await listServices(db, orgId(res)) };
      res.json(body);
    }),
  );

  router.post(
    '/',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const input = parseBody(createServiceRequestSchema, req, res);
      if (!input) return;
      const service = await createService(db, orgId(res), input);
      req.log.info(
        { event: 'service.created', organizationId: orgId(res), serviceId: service.id },
        'Service created',
      );
      send(res, service, 201);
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
      const service = await updateService(db, orgId(res), serviceId, input);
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

  return router;
}
