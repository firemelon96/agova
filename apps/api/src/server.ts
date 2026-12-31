import { createAuth } from '@agova/auth';
import { createDbClient } from '@agova/db';
import { createErrorReporter } from '@agova/error-reporting';
import { createPayMongoClient, paymentKeysKey } from '@agova/payments';
import { createApp } from './app';
import { createDomainLookup } from './domains/dns';
import { startDomainSweeper } from './domains/sweep';
import { createEmailSender } from './email';
import { startImageSweeper } from './media/sweep';
import { createImageStorage } from './media/storage';
import { EnvError, parseEnv, type Env } from './env';
import { createLogger, REPORTED } from './logger';
import { startEmailOutbox } from './outbox/outbox';
import { startHoldSweeper } from './payments/holds';
import { createBookingNotifier } from './public/notify';
import { bookingLinkKey } from './public/bookings';

let env: Env;
try {
  env = parseEnv(process.env);
} catch (err) {
  // The logger is not configured yet; EnvError messages never contain values.
  console.error(err instanceof EnvError ? err.message : 'Failed to load API environment');
  process.exit(1);
}

// Unexpected errors and error-level log lines go to Sentry when SENTRY_DSN is set (D3).
const errorReporter = createErrorReporter({
  dsn: env.SENTRY_DSN,
  service: 'api',
  environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
  release: env.SENTRY_RELEASE,
});
const logger = createLogger(env, undefined, ({ err, event, message }) => {
  if (err) errorReporter.capture(err, { event, log: message });
  else errorReporter.message(message, { event });
});

// A crash is reported before the process ends, as Node would end it without these handlers.
for (const kind of ['uncaughtException', 'unhandledRejection'] as const) {
  process.on(kind, (err: unknown) => {
    logger.fatal({ err, kind, [REPORTED]: true }, 'Process crashed');
    errorReporter.capture(err, { event: kind });
    void errorReporter.flush(2000).finally(() => process.exit(1));
  });
}
const db = createDbClient(env.DATABASE_URL);
const emailSender = createEmailSender(env);
// Trip photos (ADR-0018): R2, memory outside production, or null when uploads are off.
const imageStorage = createImageStorage(env.images);
const auth = createAuth({
  db,
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  trustedOrigins: [env.BETTER_AUTH_URL],
  emailSender,
  // EmailSendError messages carry only the provider status, never the link or recipient.
  onEmailError: (err, kind) => {
    logger.error(
      { kind, error: err instanceof Error ? err.message : 'unknown error' },
      'Account email failed to send',
    );
  },
  google: env.google,
});
logger.info({ google: env.google !== undefined }, 'Sign-in providers configured');

logger.info(
  {
    onlinePayments: env.PAYMENT_KEYS_SECRET !== undefined,
    liveKeysOnly: env.NODE_ENV === 'production',
  },
  'Online payments configured',
);

const payments = {
  client: createPayMongoClient(
    env.PAYMONGO_API_URL === undefined ? {} : { baseUrl: env.PAYMONGO_API_URL },
  ),
  keysKey: env.PAYMENT_KEYS_SECRET === undefined ? null : paymentKeysKey(env.PAYMENT_KEYS_SECRET),
  // Test mode moves no money: a production server takes live keys only (ADR-0005).
  liveKeysOnly: env.NODE_ENV === 'production',
};
const notifier = createBookingNotifier({
  db,
  sender: emailSender,
  webOrigin: env.BETTER_AUTH_URL,
  linkKey: bookingLinkKey(env.BETTER_AUTH_SECRET),
});

// Businesses' own domains (ADR-0017 decision 8): off without this server's address.
const domains = {
  lookup: createDomainLookup(),
  targetIp: env.DOMAIN_TARGET_IP ?? null,
  teamEmail: env.CONTACT_EMAIL ?? null,
};

const app = createApp({
  env,
  logger,
  auth,
  db,
  emailSender,
  payments,
  notifier,
  imageStorage,
  domains,
  errorReporter,
  ...(env.support ? { support: env.support } : {}),
  contactEmail: env.CONTACT_EMAIL,
  checkDatabase: async () => {
    await db.$queryRaw`SELECT 1`;
  },
});

const server = app.listen(env.API_PORT, env.API_HOST, () => {
  logger.info({ host: env.API_HOST, port: env.API_PORT }, 'API listening');
});

// Releases ended deposit holds every minute (ADR-0005 part 6). Safe with several instances.
const holdSweeper = startHoldSweeper({ db, ...payments, notifier, log: logger });
// Retries security warning emails every minute for 24 hours (ADR-0005). Safe with several instances.
const emailOutbox = startEmailOutbox({ db, sender: emailSender, log: logger });
// Deletes images left unattached for a day, hourly (ADR-0018). Safe with several instances.
const imageSweeper = imageStorage
  ? startImageSweeper({ db, storage: imageStorage, log: logger })
  : null;
// Checks businesses' domains: waiting ones hourly, live ones daily. Safe with several instances.
const domainSweeper =
  domains.targetIp === null
    ? null
    : startDomainSweeper({
        db,
        lookup: domains.lookup,
        targetIp: domains.targetIp,
        teamEmail: domains.teamEmail,
        webOrigin: env.BETTER_AUTH_URL,
        log: logger,
      });

function shutdown(signal: string): void {
  logger.info({ signal }, 'Shutting down');
  // At once: no new sweep or outbox run starts, and one in progress stops after its current item.
  const sweeperStopped = Promise.all([
    holdSweeper.stop(),
    emailOutbox.stop(),
    imageSweeper?.stop(),
    domainSweeper?.stop(),
  ]);
  server.close(() => {
    void sweeperStopped
      .then(() => db.$disconnect())
      .catch((err: unknown) => logger.error({ err }, 'Error during shutdown'))
      .then(() => errorReporter.flush(2000))
      .finally(() => process.exit(0));
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
