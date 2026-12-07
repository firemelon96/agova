import { createAuth } from '@agova/auth';
import { createDbClient } from '@agova/db';
import { createPayMongoClient, paymentKeysKey } from '@agova/payments';
import { createApp } from './app';
import { createEmailSender } from './email';
import { EnvError, parseEnv, type Env } from './env';
import { createLogger } from './logger';

let env: Env;
try {
  env = parseEnv(process.env);
} catch (err) {
  // The logger is not configured yet; EnvError messages never contain values.
  console.error(err instanceof EnvError ? err.message : 'Failed to load API environment');
  process.exit(1);
}

const logger = createLogger(env);
const db = createDbClient(env.DATABASE_URL);
const emailSender = createEmailSender(env);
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
  { onlinePayments: env.PAYMENT_KEYS_SECRET !== undefined },
  'Online payments configured',
);

const app = createApp({
  env,
  logger,
  auth,
  db,
  emailSender,
  payments: {
    client: createPayMongoClient(
      env.PAYMONGO_API_URL === undefined ? {} : { baseUrl: env.PAYMONGO_API_URL },
    ),
    keysKey: env.PAYMENT_KEYS_SECRET === undefined ? null : paymentKeysKey(env.PAYMENT_KEYS_SECRET),
  },
  checkDatabase: async () => {
    await db.$queryRaw`SELECT 1`;
  },
});

const server = app.listen(env.API_PORT, env.API_HOST, () => {
  logger.info({ host: env.API_HOST, port: env.API_PORT }, 'API listening');
});

function shutdown(signal: string): void {
  logger.info({ signal }, 'Shutting down');
  server.close(() => {
    db.$disconnect()
      .catch((err: unknown) => logger.error({ err }, 'Error disconnecting database'))
      .finally(() => process.exit(0));
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
