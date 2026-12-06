import type { Auth } from '@agova/auth';
import { Router } from 'express';
import { requireSession } from '../auth/session';

/**
 * GET /api/v1/session: 204 when signed in, 401 otherwise, with no body. The web app's proxy
 * calls it on signed-in page requests to pass on a refreshed session cookie (ADR-0009, review
 * L2). Cheaper than /api/v1/me: one session lookup and nothing else.
 */
export function sessionRouter(auth: Auth): Router {
  const router = Router();
  router.get('/', requireSession(auth), (_req, res) => {
    res.status(204).end();
  });
  return router;
}
