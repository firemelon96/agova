import type { PrismaClient } from '@agova/db';
import { overviewReportQuerySchema, type OverviewReport } from '@agova/validation';
import { Router } from 'express';
import { sendError } from '../errors';
import { handle } from '../http';
import { getMembership, requirePermission } from '../organizations/membership';
import { can } from '../organizations/permissions';
import { overviewReport } from './overview';

/**
 * Report routes (ADR-0016), mounted at /api/v1/organizations/:organizationId/reports after the
 * session and membership checks. Revenue figures are left out for roles without `revenue:view`.
 */
export function reportsRouter({ db }: { db: PrismaClient }): Router {
  const router = Router({ mergeParams: true });
  router.use(requirePermission('bookings:manage'));

  router.get(
    '/overview',
    handle(async (req, res) => {
      const query = overviewReportQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendError(res, 400, 'BAD_REQUEST', query.error.issues[0]?.message ?? 'Invalid query');
        return;
      }
      const membership = getMembership(res);
      const { id, timezone, currency } = membership.organization;
      const body: OverviewReport = await overviewReport(
        db,
        { id, timezone, currency },
        query.data.period,
        { withRevenue: can(membership.role, 'revenue:view') },
      );
      res.json(body);
    }),
  );

  return router;
}
