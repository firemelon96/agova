import type { PrismaClient } from '@agova/db';
import {
  publicDeparturesQuerySchema,
  type PublicCatalogResponse,
  type PublicDeparturesResponse,
} from '@agova/validation';
import { Router, type Request, type Response } from 'express';
import { sendError } from '../errors';
import { handle } from '../http';
import {
  findPublicOrganization,
  getPublicCatalog,
  listPublicDepartures,
  type PublicOrganizationContext,
} from './catalog';
import { FixedWindowLimiter, limitByIp } from './rate-limit';

/** Public reads per client IP (ADR-0004 slice 2). */
export const PUBLIC_READS_PER_MINUTE = 120;

const NOT_FOUND = 'Booking page not found';

/**
 * The public booking page's API (ADR-0004 slice 2), mounted at /api/v1/public. No session: anyone
 * with the link may read. Each router has its own rate-limit state.
 */
export function publicRouter({ db }: { db: PrismaClient }): Router {
  const router = Router();
  const reads = new FixedWindowLimiter({ max: PUBLIC_READS_PER_MINUTE, windowMs: 60_000 });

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
      const body: PublicCatalogResponse = await getPublicCatalog(db, organization);
      res.json(body);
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

  return router;
}
