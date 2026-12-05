import type { HealthResponse, ReadinessResponse } from '@agova/validation';
import { Router } from 'express';

export type DatabaseCheck = () => Promise<void>;

const READINESS_TIMEOUT_MS = 2000;

function withTimeout(promise: Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function healthRouter(checkDatabase: DatabaseCheck): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const body: HealthResponse = { status: 'ok' };
    res.json(body);
  });

  router.get('/ready', async (req, res) => {
    let database: ReadinessResponse['checks']['database'] = 'ok';
    try {
      await withTimeout(checkDatabase(), READINESS_TIMEOUT_MS);
    } catch (err) {
      req.log.warn({ err }, 'Readiness check failed: database unavailable');
      database = 'unavailable';
    }
    const body: ReadinessResponse = {
      status: database === 'ok' ? 'ok' : 'unavailable',
      checks: { database },
    };
    res.status(body.status === 'ok' ? 200 : 503).json(body);
  });

  return router;
}
