import {
  addDomainRequestSchema,
  setMainAddressRequestSchema,
  type DomainResponse,
} from '@agova/validation';
import { Router, type Response } from 'express';
import { DomainError, handle, parseBody } from '../http';
import { getMembership, requirePermission } from '../organizations/membership';
import { FixedWindowLimiter } from '../public/rate-limit';
import {
  addDomain,
  checkOrganizationDomain,
  getDomain,
  removeDomain,
  setMainAddress,
  type DomainDeps,
} from './service';

/** "Check now" asks DNS each time: per business, enough for someone fixing records. */
export const DOMAIN_CHECK_RULE = { max: 20, windowMs: 10 * 60 * 1000 };

/**
 * A business's own domain (ADR-0017 decision 8), mounted at
 * /api/v1/organizations/:organizationId/domain after the session and membership checks. Every
 * member reads; the owner and admins change it.
 */
export function domainRouter(deps: DomainDeps): Router {
  const router = Router({ mergeParams: true });
  const limiter = new FixedWindowLimiter(DOMAIN_CHECK_RULE);
  /** Both "Check now" and a new main address ask DNS. */
  const countCheck = (organizationId: string, res: Response) => {
    const retryAfter = limiter.hit(organizationId);
    if (retryAfter === null) return;
    res.setHeader('retry-after', String(retryAfter));
    throw new DomainError('RATE_LIMITED', 'Too many checks. Try again in a few minutes.');
  };
  const organizationOf = (res: Response) => getMembership(res).organization;

  router.get(
    '/',
    requirePermission('organization:view'),
    handle(async (_req, res) => {
      const body: DomainResponse = await getDomain(deps, organizationOf(res).id);
      res.json(body);
    }),
  );

  router.post(
    '/',
    requirePermission('settings:manage'),
    handle(async (req, res) => {
      const input = parseBody(addDomainRequestSchema, req, res);
      if (!input) return;
      const { id } = organizationOf(res);
      const body: DomainResponse = await addDomain(deps, id, input.domain);
      req.log.info(
        { event: 'domain.added', organizationId: id, hostname: input.domain },
        'Domain added',
      );
      res.status(201).json(body);
    }),
  );

  router.post(
    '/check',
    requirePermission('settings:manage'),
    handle(async (req, res) => {
      const { id, plan } = organizationOf(res);
      countCheck(id, res);
      const { response, outcomes } = await checkOrganizationDomain(deps, { id, plan });
      for (const outcome of outcomes) {
        if (outcome.from === outcome.to) continue;
        req.log.info({ event: 'domain.status_changed', ...outcome }, 'Domain status changed');
      }
      const body: DomainResponse = response;
      res.json(body);
    }),
  );

  router.put(
    '/main-address',
    requirePermission('settings:manage'),
    handle(async (req, res) => {
      const input = parseBody(setMainAddressRequestSchema, req, res);
      if (!input) return;
      const { id } = organizationOf(res);
      countCheck(id, res);
      const body: DomainResponse = await setMainAddress(deps, id, input.useWww);
      req.log.info(
        { event: 'domain.main_address_set', organizationId: id, useWww: input.useWww },
        'Domain main address set',
      );
      res.json(body);
    }),
  );

  router.delete(
    '/',
    requirePermission('settings:manage'),
    handle(async (req, res) => {
      const { id } = organizationOf(res);
      const body: DomainResponse = await removeDomain(deps, id);
      req.log.info({ event: 'domain.removed', organizationId: id }, 'Domain removed');
      res.json(body);
    }),
  );

  return router;
}
