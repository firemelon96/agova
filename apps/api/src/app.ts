import { createErrorReporter, type ErrorReporter } from '@agova/error-reporting';
import { randomUUID } from 'node:crypto';
import type { Auth } from '@agova/auth';
import type { PrismaClient } from '@agova/db';
import type { EmailSender } from '@agova/notifications';
import type { PaymentGatewayClient } from '@agova/payments';
import { toNodeHandler } from 'better-auth/node';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import { accessRequestsRouter } from './access-requests/routes';
import { MEMORY_MEDIA_PATH, type Env } from './env';
import { createErrorHandler, notFoundHandler } from './errors';
import { memoryMediaRouter } from './media/memory-media';
import { isMemoryImageStorage, type ImageStorage } from './media/storage';
import { organizationsRouter } from './organizations/routes';
import { requireTrustedOrigin } from './origin-check';
import type { SupportContact } from './organizations/emails';
import { createBookingNotifier, type BookingNotifier } from './public/notify';
import { bookingLinkKey } from './public/bookings';
import { clientKey, FixedWindowLimiter } from './public/rate-limit';
import { publicRouter } from './public/routes';
import { webhooksRouter } from './payments/webhooks';
import { requestLogSerializers } from './redact';
import { authProvidersRouter } from './routes/auth-providers';
import { healthRouter, type DatabaseCheck } from './routes/health';
import { isGuestWriteOnOwnDomain, type DomainSettings } from './domains/service';
import { meRouter } from './routes/me';
import { sessionRouter } from './routes/session';

export interface AppDependencies {
  env: Pick<
    Env,
    'CORS_ALLOWED_ORIGINS' | 'BETTER_AUTH_URL' | 'BETTER_AUTH_SECRET' | 'WEBHOOK_BASE_URL'
  >;
  logger: Logger;
  checkDatabase: DatabaseCheck;
  auth: Auth;
  db: PrismaClient;
  /**
   * Sends organization emails (ADR-0012) and new online booking emails (ADR-0004); account
   * emails go through Better Auth.
   */
  emailSender: EmailSender;
  /** Online payments (ADR-0005). */
  payments: {
    client: PaymentGatewayClient;
    /** paymentKeysKey(PAYMENT_KEYS_SECRET), or null when it is not set. */
    keysKey: Buffer | null;
    /** True in production: live PayMongo keys only (ADR-0005). */
    liveKeysOnly: boolean;
  };
  /**
   * New online booking emails, limited per organization. Passed in when something outside the
   * app also confirms bookings (the hold sweep), so both share one limit; else one is made.
   */
  notifier?: BookingNotifier;
  /** AGOVA's support contact, named in security emails (SUPPORT_CONTACT_*); none when unset. */
  support?: SupportContact;
  /** Where "Request access" on the marketing site goes (CONTACT_EMAIL); refused when unset. */
  contactEmail?: string | undefined;
  /** Where trip photos are kept (ADR-0018); null when uploads are off. */
  imageStorage: ImageStorage | null;
  /** Businesses' own domains (ADR-0017 decision 8); `targetIp` null turns them off. */
  domains: DomainSettings;
  /** Reports unexpected errors to Sentry (PILOT_READINESS D3); off when not given. */
  errorReporter?: ErrorReporter;
}

/**
 * Guest writes from an address that is not Kumpas's, per client: each is looked up in the
 * database. Well above what the limits on booking and finding a booking let through.
 */
export const OWN_DOMAIN_WRITE_RULE = { max: 60, windowMs: 10 * 60_000 };

// Accept a caller-supplied request ID only if it is short and safe to echo and log.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;

export function createApp({
  env,
  logger,
  checkDatabase,
  auth,
  db,
  emailSender,
  payments,
  support,
  contactEmail,
  imageStorage,
  domains,
  errorReporter = createErrorReporter({ dsn: undefined, service: 'api', environment: 'test' }),
  notifier = createBookingNotifier({
    db,
    sender: emailSender,
    webOrigin: env.BETTER_AUTH_URL,
    linkKey: bookingLinkKey(env.BETTER_AUTH_SECRET),
  }),
}: AppDependencies): Express {
  const app = express();
  const allowedOrigins = new Set(env.CORS_ALLOWED_ORIGINS);

  app.disable('x-powered-by');

  app.use(
    pinoHttp({
      logger,
      // Never log token-bearing URL parts: query values, reset-password path segments, and the
      // Referer and Location headers (ADR-0010).
      serializers: requestLogSerializers,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
    }),
  );
  // The browser reaches the API through the web app's origin (ADR-0009), so HTTPS-only (HSTS) is
  // the web app's and the edge's to set: helmet's default would add includeSubDomains, which the
  // owner deferred until AGOVA's own domain is settled (L3 review).
  app.use(helmet({ strictTransportSecurity: false }));
  app.use(
    cors({
      // Explicit allowlist only; never a wildcard with credentials (security rules).
      origin: (origin, callback) => {
        callback(null, origin !== undefined && allowedOrigins.has(origin));
      },
      credentials: true,
    }),
  );

  // Better Auth must be mounted before express.json(): it reads the raw request body itself.
  app.all('/api/auth/*splat', toNodeHandler(auth));

  // CSRF protection for /api/v1 writes (ADR-0009, review M4). Better Auth checks only
  // /api/auth. The trusted origin is the web app, the same one Better Auth trusts.
  const ownDomainWrites = new FixedWindowLimiter(OWN_DOMAIN_WRITE_RULE);
  // Guests on a business's own domain may also book there and find their booking.
  app.use(
    '/api/v1',
    requireTrustedOrigin([env.BETTER_AUTH_URL], (req, origin) =>
      isGuestWriteOnOwnDomain(
        db,
        env.BETTER_AUTH_URL,
        req.path,
        origin,
        () => ownDomainWrites.hit(clientKey(req)) === null,
      ),
    ),
  );

  // Gateway webhooks (ADR-0005 part 5) read their raw body for the signature, so they come
  // before express.json(). PayMongo sends no Origin and no cookie, which the check above allows.
  app.use(
    '/api/v1/webhooks',
    webhooksRouter({
      db,
      keysKey: payments.keysKey,
      client: payments.client,
      liveKeysOnly: payments.liveKeysOnly,
      notifier,
    }),
  );

  app.use(express.json({ limit: '100kb' }));

  app.use('/api/v1/health', healthRouter(checkDatabase));
  app.use('/api/v1/me', meRouter(auth));
  app.use('/api/v1/session', sessionRouter(auth));
  app.use('/api/v1/auth/providers', authProvidersRouter(auth));
  // The marketing site's "Request access" form: no session, rate-limited per client IP.
  app.use('/api/v1/access-requests', accessRequestsRouter({ sender: emailSender, contactEmail }));
  // The public booking page (ADR-0004 slice 2): no session, rate-limited per client IP.
  app.use(
    '/api/v1/public',
    publicRouter({
      db,
      authSecret: env.BETTER_AUTH_SECRET,
      notifier,
      webOrigin: env.BETTER_AUTH_URL,
      payments,
      imageStorage,
    }),
  );
  app.use(
    '/api/v1/organizations',
    organizationsRouter({
      auth,
      db,
      emailSender,
      webOrigin: env.BETTER_AUTH_URL,
      linkKey: bookingLinkKey(env.BETTER_AUTH_SECRET),
      notifier,
      ...(support ? { support } : {}),
      payments: { ...payments, webhookBaseUrl: env.WEBHOOK_BASE_URL },
      imageStorage,
      domains,
    }),
  );

  if (imageStorage && isMemoryImageStorage(imageStorage)) {
    app.use(MEMORY_MEDIA_PATH, memoryMediaRouter(imageStorage));
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(errorReporter));

  return app;
}
