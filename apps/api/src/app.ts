import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { Env } from './env';
import { errorHandler, notFoundHandler } from './errors';
import { healthRouter, type DatabaseCheck } from './routes/health';

export interface AppDependencies {
  env: Pick<Env, 'CORS_ALLOWED_ORIGINS'>;
  logger: Logger;
  checkDatabase: DatabaseCheck;
}

// Accept a caller-supplied request ID only if it is short and safe to echo and log.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;

export function createApp({ env, logger, checkDatabase }: AppDependencies): Express {
  const app = express();
  const allowedOrigins = new Set(env.CORS_ALLOWED_ORIGINS);

  app.disable('x-powered-by');

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
    }),
  );
  app.use(helmet());
  app.use(
    cors({
      // Explicit allowlist only; never a wildcard with credentials (security rules).
      origin: (origin, callback) => {
        callback(null, origin !== undefined && allowedOrigins.has(origin));
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/v1/health', healthRouter(checkDatabase));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
