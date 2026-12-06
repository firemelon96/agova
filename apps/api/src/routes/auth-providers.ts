import { enabledProviders, type Auth } from '@agova/auth';
import type { AuthProvidersResponse } from '@agova/validation';
import { Router } from 'express';

/** Tells the web app which sign-in buttons to show. Reveals only on/off flags (ADR-0011). */
export function authProvidersRouter(auth: Auth): Router {
  const router = Router();
  router.get('/', (_req, res) => {
    const body: AuthProvidersResponse = enabledProviders(auth);
    res.json(body);
  });
  return router;
}
