import type { Auth } from '@agova/auth';
import type { PrismaClient } from '@agova/db';
import { platformOverviewQuerySchema } from '@agova/validation';
import { Router } from 'express';
import { requireSession } from '../auth/session';
import { sendError } from '../errors';
import { handle } from '../http';
import { requireOperator } from './access';
import { platformOverview } from './overview';

/**
 * The Kumpas dashboard's API (ADR-0019), mounted at /api/v1/platform. Every route reads across
 * businesses, so the session and operator checks run before any of them.
 */
export function platformRouter({
  auth,
  db,
  operatorEmails,
}: {
  auth: Auth;
  db: PrismaClient;
  operatorEmails: readonly string[];
}): Router {
  const router = Router();
  router.use(requireSession(auth));
  router.use(requireOperator(operatorEmails));

  router.get(
    '/overview',
    handle(async (req, res) => {
      const query = platformOverviewQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendError(res, 400, 'BAD_REQUEST', query.error.issues[0]?.message ?? 'Invalid query');
        return;
      }
      res.json(await platformOverview(db, query.data.period));
    }),
  );

  return router;
}
