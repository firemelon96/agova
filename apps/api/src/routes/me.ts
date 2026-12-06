import { listSignInMethods, type Auth } from '@agova/auth';
import type { MeResponse } from '@agova/validation';
import { Router } from 'express';
import { getSession, requireSession } from '../auth/session';

export function meRouter(auth: Auth): Router {
  const router = Router();

  router.get('/', requireSession(auth), async (_req, res) => {
    const { user } = getSession(res);
    const body: MeResponse = {
      user: { id: user.id, email: user.email, name: user.name },
      signInMethods: await listSignInMethods(auth, user.id),
    };
    res.json(body);
  });

  return router;
}
