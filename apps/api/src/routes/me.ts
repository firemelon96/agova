import { listSignInMethods, type Auth } from '@agova/auth';
import type { MeResponse } from '@agova/validation';
import { Router } from 'express';
import { getSession, requireSession } from '../auth/session';
import { isOperator } from '../platform/access';

export function meRouter(auth: Auth, operatorEmails: readonly string[]): Router {
  const router = Router();

  router.get('/', requireSession(auth), async (_req, res) => {
    const { user } = getSession(res);
    const body: MeResponse = {
      user: { id: user.id, email: user.email, name: user.name },
      signInMethods: await listSignInMethods(auth, user.id),
      isOperator: isOperator(user, operatorEmails),
    };
    res.json(body);
  });

  return router;
}
