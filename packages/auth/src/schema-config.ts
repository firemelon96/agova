// Used only by `pnpm --filter @agova/auth auth:generate` so the Better Auth CLI can read the
// configuration and write the auth models into packages/db/prisma/schema.prisma.
// The values below are placeholders: this instance never serves requests.
import { createDbClient } from '@agova/db';
import { createMemorySender } from '@agova/notifications';
import { createAuth } from './index';

export const auth = createAuth({
  db: createDbClient('postgresql://schema-generation-only@localhost:5432/unused'),
  secret: 'schema-generation-only-not-a-real-secret',
  baseURL: 'http://localhost:3000',
  trustedOrigins: ['http://localhost:3000'],
  emailSender: createMemorySender(),
  onEmailError: () => undefined,
});
